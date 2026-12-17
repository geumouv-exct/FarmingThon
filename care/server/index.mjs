import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:https';
import { hostname, networkInterfaces, platform } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import { createAuth } from './auth.mjs';
import { createCallService } from './calls.mjs';
import { addRecord, now, people, questions, readRecords, seedDemo, senior, seoulDate, services, text, toRequest } from './domain.mjs';
import { createMediaStore } from './media.mjs';
import { openStore } from './store.mjs';
import { analyzeVoice } from './voice.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const workspace = existsSync(join(root, '../voice_model.py')) ? resolve(root, '..') : root;
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const nextStatus = { accepted: 'pending', completed: 'accepted' };
const mediaTypes = new Set(['audio/webm', 'audio/mp4', 'audio/wav', 'audio/mpeg', 'image/jpeg', 'image/png', 'image/webp']);
const requestColumns = 'SELECT h.*, f.created_at AS followup_at FROM help_requests h LEFT JOIN request_followups f ON f.request_id = h.id';

function localNetwork() {
  const interfaces = Object.entries(networkInterfaces()).filter(([name]) => !/^(lo|utun|awdl|llw|ap|bridge)/.test(name));
  interfaces.sort(([a], [b]) => Number(b === 'en0') - Number(a === 'en0'));
  for (const [network, entries] of interfaces) {
    const ipv4 = entries.find(item => !item.internal && item.family === 'IPv4' &&
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(item.address));
    if (ipv4) return { bind: ipv4.address, address: ipv4.address };
    const ipv6 = entries.find(item => !item.internal && item.family === 'IPv6' && /^fe80:/i.test(item.address));
    if (ipv6 && platform() === 'darwin') {
      return { bind: ipv6.address + '%' + network, address: hostname().split('.')[0] + '.local' };
    }
  }
  return null;
}

function restrict(...roles) {
  return (req, res, next) => roles.includes(req.role) ? next() : res.status(403).json({ error: '이 기능을 사용할 권한이 없습니다.' });
}

function location(value) {
  if (Number.isFinite(value?.latitude) && Math.abs(value.latitude) <= 90 &&
      Number.isFinite(value.longitude) && Math.abs(value.longitude) <= 180) {
    return [value.latitude, value.longitude, Number.isFinite(value.accuracy) && value.accuracy >= 0 ? value.accuracy : null];
  }
  return [null, null, null];
}

export async function createApp({ env = process.env, file, demo = env.CARE_DEMO !== '0' } = {}) {
  const db = await openStore({ file: file ?? env.CARE_DB ?? join(workspace, 'data/donghaeng.sqlite'), databaseUrl: env.DATABASE_URL });
  if (demo) await seedDemo(db);
  const auth = createAuth(demo, env);
  const app = express();
  app.disable('x-powered-by');
  const model = env.CARE_VOICE_MODEL;
  const python = env.CARE_PYTHON ?? 'python3.12';
  const mediaDir = resolve(env.CARE_MEDIA_DIR ?? join(workspace, 'data/care-media'));
  if (env.CARE_S3_BUCKET && !/^[a-f0-9]{64}$/i.test(env.CARE_MEDIA_KEY ?? '')) {
    throw new Error('S3에 미디어를 저장할 때는 CARE_MEDIA_KEY에 32바이트 16진수 키를 지정하세요.');
  }
  const media = await createMediaStore(mediaDir, env.CARE_S3_BUCKET);

  async function addAlert(id, person, reason) {
    await db.query(`INSERT INTO help_requests(id, senior, kind, source, message, status, created_at)
      VALUES (?, ?, 'checkin', '케어콜', ?, 'pending', ?) ON CONFLICT(id) DO NOTHING RETURNING id`,
      'check-' + id, person, reason, now());
  }

  const calls = createCallService({ db, env, addAlert });
  const timer = calls.enabled ? setInterval(() => calls.tick().catch(console.error), 10000).unref() : null;

  app.use('/api/voice', calls.router);
  app.use(express.json({ limit: '64kb' }));
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/config', (req, res) => {
    const local = localNetwork();
    const address = typeof req.socket.address() === 'object' ? req.socket.address().port : 4173;
    const allowLan = !env.CARE_HOST || ['0.0.0.0', '::', local?.bind].includes(env.CARE_HOST);
    const origin = env.CARE_PUBLIC_URL || (allowLan && local && (req.secure ? 'https://' : 'http://') + local.address + ':' + address);
    res.json({ demo, mobile: origin ? origin.replace(/\/$/, '') + '/mobile' : null });
  });
  app.post('/api/session', auth.session);
  app.use('/api', auth.authenticate);

  app.get('/api/requests', async (req, res) => {
    const rows = req.role === 'manager'
      ? await db.query(requestColumns + ' ORDER BY h.created_at DESC, h.id DESC LIMIT 150')
      : await db.query(requestColumns + ' WHERE h.senior = ? ORDER BY h.created_at DESC, h.id DESC LIMIT 100', senior);
    const canSeeLocation = req.role === 'manager' || req.role === 'guardian';
    res.json(rows.map(row => toRequest(canSeeLocation ? row : { ...row, latitude: null, longitude: null, accuracy: null })));
  });

  app.post('/api/requests', restrict('senior'), async (req, res) => {
    const { id, source, location: coordinates } = req.body ?? {};
    if (!uuid.test(id ?? '') || !['스마트폰', 'PC'].includes(source)) {
      return res.status(400).json({ error: '요청 내용을 확인해 주세요.' });
    }
    const rows = await db.query(`INSERT INTO help_requests(id, senior, kind, source, message, status, created_at,
      latitude, longitude, accuracy) VALUES (?, ?, 'help', ?, '어르신이 도움을 요청했어요.', 'pending', ?, ?, ?, ?)
      ON CONFLICT DO NOTHING RETURNING *`, id, senior, source, now(), ...location(coordinates));
    const [row] = rows.length ? rows : await db.query(`SELECT * FROM help_requests WHERE senior = ?
      AND (id = ? OR (kind = 'help' AND status <> 'completed' AND sample = 0))
      ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, created_at DESC LIMIT 1`, senior, id, id);
    if (!row) return res.status(409).json({ error: '요청 상태가 변경됐어요. 한 번 더 눌러주세요.' });
    res.status(rows.length ? 201 : 200).json(toRequest(row));
  });

  app.patch('/api/requests/:id', restrict('manager'), async (req, res) => {
    const { status } = req.body ?? {};
    if (!Object.hasOwn(nextStatus, status)) return res.status(400).json({ error: '처리 상태를 확인해 주세요.' });
    const timeColumn = status === 'accepted' ? 'accepted_at' : 'completed_at';
    const [row] = await db.query(`UPDATE help_requests SET status = ?, ${timeColumn} = ?, note =
      COALESCE(?, note) WHERE id = ? AND status = ? RETURNING *`, status, now(),
      text(req.body.note, 500) || null, req.params.id, nextStatus[status]);
    if (!row) {
      const [current] = await db.query('SELECT * FROM help_requests WHERE id = ?', req.params.id);
      if (current?.status === status) return res.json(toRequest(current));
      return res.status(current ? 409 : 404).json({ error: '다른 화면에서 변경했거나 찾을 수 없는 요청이에요.' });
    }
    res.json(toRequest(row));
  });

  app.post('/api/requests/:id/followup', restrict('manager'), async (req, res) => {
    const id = req.params.id;
    await db.query(`INSERT INTO request_followups (request_id, created_at)
      SELECT id, ? FROM help_requests WHERE id = ? AND status = 'accepted'
      ON CONFLICT (request_id) DO NOTHING RETURNING request_id`, now(), id);
    const [row] = await db.query(requestColumns + ' WHERE h.id = ?', id);
    if (!row?.followup_at) return res.status(409).json({ error: '접수한 요청에서 현장 확인을 기록할 수 있어요.' });
    res.json(toRequest(row));
  });

  app.get('/api/care', async (req, res) => {
    const [checks, bookings, callRecords, signals] = await Promise.all(
      ['condition', 'booking', 'call', 'signal'].map(kind => readRecords(db, kind)),
    );
    const days = Array.from({ length: 7 }, (_, index) => {
      const day = seoulDate(new Date(Date.now() - (6 - index) * 86400000));
      return { day, score: checks.find(entry => entry.day === day)?.score ?? null };
    });
    res.json({
      profile: people[senior], latest: checks[0] ?? null, days, bookings, calls: callRecords,
      signals: req.role === 'manager' ? signals : [],
      voiceEnabled: calls.enabled, modelEnabled: Boolean(model),
      questions, services,
    });
  });

  app.post('/api/condition', restrict('senior'), async (req, res) => {
    const { answers } = req.body ?? {};
    if (!Array.isArray(answers) || answers.length !== questions.length ||
      answers.some(value => !Number.isInteger(value) || value < 0 || value > 3)) {
      return res.status(400).json({ error: '10개 질문에 모두 답해 주세요.' });
    }
    const score = Math.round(100 - (100 * answers.reduce((total, value) => total + value, 0)) / (questions.length * 3));
    await addRecord(db, randomUUID(), senior, 'condition', { day: seoulDate(), score });
    res.status(201).json({ score });
  });

  app.post('/api/bookings', restrict('senior', 'guardian'), async (req, res) => {
    const service = services.find(item => item.id === req.body?.service);
    const day = text(req.body?.day, 10);
    const date = new Date(day + 'T00:00:00+09:00');
    if (!service || !/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(+date) || seoulDate(date) !== day || day < seoulDate()) {
      return res.status(400).json({ error: '서비스와 방문 희망일을 확인해 주세요.' });
    }
    const id = randomUUID();
    const payload = { service: service.title, day, state: 'requested', requestedBy: req.role };
    await addRecord(db, id, senior, 'booking', payload);
    res.status(201).json({ id, ...payload });
  });

  app.patch('/api/bookings/:id', restrict('manager', 'guardian', 'senior'), async (req, res) => {
    const [row] = await db.query("SELECT payload FROM records WHERE id = ? AND senior = ? AND kind = 'booking'", req.params.id, senior);
    if (!row) return res.sendStatus(404);
    const booking = JSON.parse(row.payload);
    const state = req.body?.state;
    const feedback = text(req.body?.feedback, 300);
    const allowed = req.role === 'manager'
      ? (booking.state === 'requested' && state === 'confirmed') || (booking.state === 'confirmed' && state === 'completed')
      : state === 'feedback' && booking.state === 'completed' && Boolean(feedback);
    if (!allowed) return res.status(409).json({ error: '현재 상태에서는 이 작업을 할 수 없어요.' });
    const payload = state === 'feedback' ? { ...booking, feedback } : { ...booking, state };
    const [updated] = await db.query('UPDATE records SET payload = ? WHERE id = ? AND payload = ? RETURNING id',
      JSON.stringify(payload), req.params.id, row.payload);
    if (!updated) return res.status(409).json({ error: '서비스 상태가 변경됐어요.' });
    res.json(payload);
  });

  app.post('/api/calls', restrict('manager', 'senior'), async (req, res) => {
    if (!calls.enabled) return res.status(503).json({ error: '실제 발신 연동이 설정되어 있지 않아요.' });
    const scheduled = new Date(req.body?.scheduledAt ?? '');
    if (Number.isNaN(+scheduled) || +scheduled < Date.now() - 30000) {
      return res.status(400).json({ error: '발신 시간을 확인해 주세요.' });
    }
    const id = randomUUID();
    await addRecord(db, id, senior, 'call', { state: 'scheduled', scheduledAt: scheduled.toISOString() });
    res.status(201).json({ id });
  });

  app.post('/api/calls/demo', restrict('manager'), async (req, res) => {
    if (!demo) return res.sendStatus(404);
    const id = randomUUID();
    const state = req.body?.state;
    if (!['completed', 'missed', 'help'].includes(state)) return res.sendStatus(400);
    await addRecord(db, id, senior, 'call', { state: state === 'help' ? 'completed' : state, help: state === 'help', sample: true });
    if (state !== 'completed') {
      const reason = state === 'missed' ? '케어콜에 응답이 없어 안부 확인이 필요해요.' : '케어콜 중 어르신이 도움을 요청했어요.';
      await addAlert(id, senior, '[시뮬레이션] ' + reason);
    }
    res.status(201).json({ id });
  });

  app.post('/api/analysis', restrict('manager'),
    express.raw({ type: 'application/octet-stream', limit: '8mb' }), async (req, res) => {
      if (!model) return res.status(503).json({ error: '음성 분석 모델을 설정해 주세요.' });
      if (!Buffer.isBuffer(req.body) || req.body.subarray(0, 4).toString() !== 'RIFF' ||
          req.body.subarray(8, 12).toString() !== 'WAVE') return res.status(400).json({ error: 'WAV 파일을 올려 주세요.' });
      let result;
      try {
        result = await analyzeVoice(req.body, { root: workspace, model, python });
      } catch (error) {
        console.error('음성 분석 실패', error.code ?? error.name);
        return res.status(422).json({ error: '음성을 분석하지 못했어요. 모델 설정과 녹음을 확인해 주세요.' });
      }
      const id = randomUUID();
      const day = seoulDate();
      await addRecord(db, id, senior, 'signal', { ...result, day });
      if (result.dataset_kind === 'observational' && Number.isFinite(result.depression_score_estimate)) {
        const history = await readRecords(db, 'signal');
        const days = Array.from({ length: 14 }, (_, index) => seoulDate(new Date(Date.now() - (13 - index) * 86400000)));
        const scores = days.map(date => history.find(entry => entry.day === date && entry.dataset_kind === 'observational')?.depression_score_estimate);
        const shift = scores.every(Number.isFinite) &&
          (scores.slice(7).reduce((a, b) => a + b, 0) - scores.slice(0, 7).reduce((a, b) => a + b, 0)) / 7 >= 15;
        if (shift || result.depression_score_estimate >= 70) {
          await addAlert(day + '-signal', senior, '음성 분석 참고 신호가 감지됐어요. 케어매니저의 확인이 필요해요.');
        }
      }
      return res.status(201).json(result);
    });

  let mediaKey;
  async function loadMediaKey() {
    if (env.CARE_MEDIA_KEY) {
      if (!/^[a-f0-9]{64}$/i.test(env.CARE_MEDIA_KEY)) throw new Error('CARE_MEDIA_KEY는 32바이트 16진수여야 합니다.');
      return Buffer.from(env.CARE_MEDIA_KEY, 'hex');
    } else {
      await mkdir(mediaDir, { recursive: true, mode: 0o700 });
      const keyFile = join(mediaDir, '.key');
      try {
        await writeFile(keyFile, randomBytes(32), { flag: 'wx', mode: 0o600 });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      return readFile(keyFile);
    }
  }
  const getMediaKey = () => mediaKey ??= loadMediaKey();

  app.get('/api/memories', restrict('senior', 'guardian'), async (req, res) => {
    const entries = await readRecords(db, 'memory');
    res.json(req.role === 'guardian' ? entries.filter(entry => entry.shared) : entries);
  });
  app.post('/api/memories', restrict('senior', 'guardian'),
    express.raw({ type: 'application/octet-stream', limit: '12mb' }), async (req, res) => {
      const type = req.query.type;
      const title = text(req.query.title, 80);
      const category = req.query.category;
      if (!mediaTypes.has(type) || !title || !['message', 'album', 'will'].includes(category) ||
          !Buffer.isBuffer(req.body) || !req.body.length) {
        return res.status(400).json({ error: '제목과 음성 또는 사진 파일을 확인해 주세요.' });
      }
      if (category === 'will' && (req.role !== 'senior' || !type.startsWith('audio/'))) return res.sendStatus(403);
      const id = randomUUID();
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', await getMediaKey(), iv);
      const encoded = Buffer.concat([cipher.update(req.body), cipher.final()]);
      const storage = media.storage;
      const store = media[storage];
      await store.put(id, Buffer.concat([iv, cipher.getAuthTag(), encoded]));
      try {
        await addRecord(db, id, senior, 'memory', { title, type, category, storage, shared: category !== 'will' });
      } catch (error) {
        await store.remove(id);
        throw error;
      }
      res.status(201).json({ id });
    });
  app.patch('/api/memories/:id', restrict('senior'), async (req, res) => {
    const [row] = await db.query("SELECT payload FROM records WHERE id = ? AND senior = ? AND kind = 'memory'", req.params.id, senior);
    if (!row) return res.sendStatus(404);
    const current = JSON.parse(row.payload);
    if (current.category !== 'will' || typeof req.body?.shared !== 'boolean') return res.sendStatus(400);
    const [updated] = await db.query('UPDATE records SET payload = ? WHERE id = ? AND payload = ? RETURNING id',
      JSON.stringify({ ...current, shared: req.body.shared }), req.params.id, row.payload);
    res.sendStatus(updated ? 204 : 409);
  });
  app.get('/api/memories/:id', restrict('senior', 'guardian'), async (req, res) => {
    if (!uuid.test(req.params.id)) return res.sendStatus(404);
    const rows = await db.query("SELECT payload FROM records WHERE id = ? AND senior = ? AND kind = 'memory'", req.params.id, senior);
    const entry = rows[0] && JSON.parse(rows[0].payload);
    if (!entry || (req.role === 'guardian' && !entry.shared)) return res.sendStatus(404);
    const store = entry.storage === 's3' ? media.s3 : media.local;
    if (!store) return res.status(503).json({ error: '기록 저장소 연결을 확인해 주세요.' });
    const encoded = await store.read(req.params.id);
    const decipher = createDecipheriv('aes-256-gcm', await getMediaKey(), encoded.subarray(0, 12));
    decipher.setAuthTag(encoded.subarray(12, 28));
    res.set('X-Content-Type-Options', 'nosniff').type(entry.type).send(Buffer.concat([decipher.update(encoded.subarray(28)), decipher.final()]));
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: '페이지를 찾을 수 없어요.' }));
  app.use(express.static(join(root, 'dist'), { index: false }));
  app.get(['/', '/manager', '/guardian', '/senior', '/mobile'], (_req, res) => res.sendFile(join(root, 'dist/index.html')));
  app.use((error, _req, res, _next) => {
    if (error.status === 413) return res.status(413).json({ error: '파일이 너무 커요.' });
    if (error.status === 400) return res.status(400).json({ error: '요청 형식을 확인해 주세요.' });
    console.error(error);
    return res.status(500).json({ error: '문제가 생겼어요. 잠시 후 다시 시도해 주세요.' });
  });

  return { app, db, close: () => { clearInterval(timer); media.close?.(); return db.close(); } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { app, close } = await createApp();
  const port = Number(process.env.PORT || 4173);
  const { CARE_TLS_CERT: cert, CARE_TLS_KEY: key } = process.env;
  const tls = cert && key ? { cert: await readFile(cert), key: await readFile(key) } : null;
  const scheme = tls ? 'https://' : 'http://';
  const local = localNetwork();
  const targets = process.env.CARE_HOST
    ? [{ bind: process.env.CARE_HOST, label: process.env.CARE_PUBLIC_URL || '지정 주소' }]
    : [{ bind: '127.0.0.1', label: scheme + 'localhost:' + port }, ...(local ? [
      { bind: local.bind, label: scheme + local.address + ':' + port + '/mobile' },
    ] : [])];
  const listeners = targets.map(({ bind, label }, index) => {
    const server = tls ? createServer(tls, app) : createHttpServer(app);
    server.on('error', error => {
      if (index === 0) throw error;
      console.error('휴대폰 연결 주소를 열지 못했습니다', error.code);
    });
    return server.listen(port, bind, () => console.log('동행AI  ' + label));
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => Promise.all(listeners.map(server => new Promise(done => server.close(done)))).then(close));
  }
}
