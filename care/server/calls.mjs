import { createHmac, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { now } from './domain.mjs';

const escapeXml = value => value.replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
})[char]);

const prompts = [
  '안녕하세요, 동행 에이아이 안부 전화입니다. 오늘 식사는 잘 하셨나요?',
  '오늘 몸이 불편한 곳이나 마음이 힘든 일이 있으신가요?',
  '케어매니저의 도움이 필요하면 도움이 필요하다고 말씀해 주세요.',
];
const say = message => '<Say language="ko-KR" voice="Google.ko-KR-Standard-A">' + escapeXml(message) + '</Say>';

export function createCallService({ db, env, addAlert }) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: secret, TWILIO_FROM: from,
    CARE_CALL_TO: to, CARE_PUBLIC_URL: publicUrl } = env;
  const base = publicUrl?.replace(/\/$/, '');
  const enabled = Boolean(sid && secret && from && to && /^https:\/\//.test(base ?? '') && /^\+[1-9]\d{7,14}$/.test(to));
  const url = path => base + path;

  async function update(id, change, allowed) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const [row] = await db.query("SELECT payload FROM records WHERE id = ? AND kind = 'call'", id);
      if (!row) return null;
      const previous = JSON.parse(row.payload);
      if (allowed && !allowed.includes(previous.state)) return null;
      const next = { ...previous, ...change };
      const [updated] = await db.query('UPDATE records SET payload = ? WHERE id = ? AND payload = ? RETURNING id',
        JSON.stringify(next), id, row.payload);
      if (updated) return next;
    }
    return null;
  }

  async function dispatch(id) {
    const call = await update(id, { state: 'dispatching', startedAt: now() }, ['scheduled']);
    if (!call) return;
    try {
      const form = new URLSearchParams({
        To: to,
        From: from,
        Url: url('/api/voice/' + id + '/0'),
        StatusCallback: url('/api/voice/' + id + '/status'),
        StatusCallbackEvent: 'completed',
      });
      const response = await fetch('https://api.twilio.com/2010-04-01/Accounts/' + encodeURIComponent(sid) + '/Calls.json', {
        method: 'POST',
        headers: { Authorization: 'Basic ' + Buffer.from(sid + ':' + secret).toString('base64') },
        body: form,
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error('Call provider rejected the request');
      const result = await response.json();
      await update(id, { state: 'calling', providerId: result.sid }, ['dispatching']);
    } catch {
      await update(id, { state: 'failed' }, ['dispatching']);
    }
  }

  async function tick() {
    if (!enabled) return;
    const calls = await db.query("SELECT id, payload FROM records WHERE kind = 'call'");
    for (const { id, payload } of calls) {
      const call = JSON.parse(payload);
      if (call.state === 'scheduled' && call.scheduledAt <= now()) await dispatch(id);
      if (call.state === 'dispatching' && Date.now() - Date.parse(call.startedAt) > 120000) {
        await update(id, { state: 'failed' }, ['dispatching']);
      }
    }
  }

  const router = express.Router();
  router.use(express.urlencoded({ extended: false, limit: '10kb' }));
  router.post('/:id/:step', async (req, res) => {
    if (!enabled) return res.sendStatus(404);
    const params = Object.entries(req.body).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    let signed = url(req.originalUrl);
    for (const [key, value] of params) signed += key + value;
    const calculated = createHmac('sha1', secret).update(signed).digest();
    const provided = Buffer.from(req.get('X-Twilio-Signature') ?? '', 'base64');
    if (provided.length !== calculated.length || !timingSafeEqual(calculated, provided)) return res.sendStatus(403);
    const { id, step } = req.params;
    const [row] = await db.query("SELECT senior, payload FROM records WHERE kind = 'call' AND id = ?", id);
    if (!row) return res.sendStatus(404);
    const call = JSON.parse(row.payload);
    if (call.providerId && call.providerId !== req.body.CallSid) return res.sendStatus(403);
    if (step === 'status') {
      if (call.state === 'completed') return res.sendStatus(204);
      const noAnswer = ['no-answer', 'busy', 'canceled'].includes(req.body.CallStatus);
      if (noAnswer || req.body.CallStatus === 'completed') {
        await addAlert(id, row.senior, '케어콜 응답을 확인하지 못했어요.');
        await update(id, { state: 'missed' }, ['dispatching', 'calling']);
      } else {
        await update(id, { state: 'failed' }, ['dispatching', 'calling']);
      }
      return res.sendStatus(204);
    }
    const index = Number(step);
    if (!/^\d$/.test(step) || index > prompts.length) return res.sendStatus(404);
    const answer = String(req.body.SpeechResult ?? '').trim();
    const answered = Boolean(call.answered || answer);
    const help = Boolean(call.help || /도움.{0,4}필요|도와\s*주|연락.{0,4}주/.test(answer));
    if (index === prompts.length) {
      if (help) await addAlert(id, row.senior, '케어콜 중 어르신이 도움을 요청했어요.');
      if (!answered) await addAlert(id, row.senior, '케어콜 응답을 확인하지 못했어요.');
      await update(id, { state: answered ? 'completed' : 'missed', answered, help, finishedAt: now() }, ['dispatching', 'calling']);
      return res.type('text/xml').send('<Response>' + say('응답해 주셔서 감사합니다. 안부 전화를 마칩니다.') + '</Response>');
    }
    if (index > 0) await update(id, { answered, help }, ['dispatching', 'calling']);
    const next = escapeXml(url('/api/voice/' + id + '/' + (index + 1)));
    return res.type('text/xml').send('<Response><Gather input="speech" language="ko-KR" speechModel="googlev2_telephony_short" speechTimeout="2" timeout="6" actionOnEmptyResult="true" action="' +
      next + '">' + say(prompts[index]) + '</Gather></Response>');
  });
  return { enabled, router, tick };
}
