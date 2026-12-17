import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const { seniors } = JSON.parse(readFileSync(new URL('../shared/care-demo.json', import.meta.url), 'utf-8'));

function originOf(value) {
  const url = new URL(value);
  assert.ok(['http:', 'https:'].includes(url.protocol) && url.href === `${url.origin}/`,
    '경로나 쿼리 없이 HTTP(S) 주소를 지정해 주세요.');
  return url.origin;
}

async function fetchSite(origin, path, { key, body, status = 200 } = {}) {
  const response = await fetch(new URL(path, origin), {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(key && { Authorization: `Bearer ${key}` }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, status, `${origin}${path} 응답이 HTTP ${response.status}입니다. 예상값은 ${status}입니다.`);
  return response;
}

async function verify(desktop, senior) {
  assert.notEqual(desktop, senior, '컴퓨터와 어르신 사이트 주소는 서로 달라야 합니다.');
  const pages = await Promise.all([fetchSite(desktop, '/'), fetchSite(senior, '/')]);
  const [desktopHtml, seniorHtml] = await Promise.all(pages.map(page => page.text()));
  assert.match(desktopHtml, /<meta name="care-demo-view" content="desktop"\s*\/?>/, '컴퓨터 사이트의 화면 모드가 다릅니다.');
  assert.match(seniorHtml, /<meta name="care-demo-view" content="senior"\s*\/?>/, '어르신 사이트의 화면 모드가 다릅니다.');

  const readConfig = async origin => (await fetchSite(origin, '/api/config')).json();
  const [desktopConfig, seniorConfig] = await Promise.all([readConfig(desktop), readConfig(senior)]);
  assert.equal(new URL(desktopConfig.mobile).origin, senior, 'CARE_PUBLIC_URL을 어르신 사이트 주소로 설정해 주세요.');
  assert.deepEqual(desktopConfig, seniorConfig, '두 사이트의 시연 API 설정이 다릅니다.');

  const demo = '/api/care-demo';
  const readState = async (origin, key) => (await fetchSite(origin, `${demo}/state`, { key })).json();
  const keys = await (await fetchSite(desktop, `${demo}/sessions`, { body: {}, status: 201 })).json();
  const firstState = await readState(desktop, keys.desktopKey);
  const { generation, phoneKeys } = firstState;
  const seniorIds = Object.keys(seniors);
  assert.deepEqual(Object.keys(phoneKeys).sort(), seniorIds.sort(), '어르신별 링크 세 개를 받아야 합니다.');
  assert.equal(new Set(Object.values(phoneKeys)).size, seniorIds.length, '어르신별 연결 토큰이 중복되었습니다.');

  const send = async (origin, key, seniorId, command) => (await fetchSite(origin, `${demo}/events`, {
    key, body: { generation, seniorId, command },
  })).json();

  for (const seniorId of seniorIds) {
    const phoneKey = phoneKeys[seniorId];
    const phone = await readState(senior, phoneKey);
    assert.equal(phone.seniorId, seniorId, '스마트폰 링크가 다른 어르신을 가리킵니다.');
    const callId = randomUUID().replaceAll('-', '');
    await send(senior, phoneKey, undefined, { type: 'call', id: callId, answerCount: 3 });
    const submitted = await send(senior, phoneKey, undefined, { type: 'sos' });
    const sos = submitted.events.find(event => event.kind === 'sos');
    assert.equal(sos?.source, 'senior', '어르신 SOS 요청이 저장되지 않았습니다.');
    const desktopState = await readState(desktop, keys.desktopKey);
    assert.ok(desktopState.events.some(event => event.id === callId && event.seniorId === seniorId), '컴퓨터에 통화 기록이 표시되지 않습니다.');
    assert.ok(desktopState.events.some(event => event.id === sos.id && event.seniorId === seniorId), '컴퓨터에 SOS가 표시되지 않습니다.');

    await send(desktop, keys.desktopKey, seniorId, { type: 'acknowledge', id: sos.id });
    await send(desktop, keys.desktopKey, seniorId, {
      type: 'record', id: sos.id, record: { kind: '전화 확인', note: '배포 후 연결 검사' },
    });
    const completed = (await readState(senior, phoneKey)).events;
    assert.ok(completed.every(event => event.seniorId === seniorId), '어르신별 기록 범위가 일치하지 않습니다.');
    const saved = completed.find(event => event.id === sos.id);
    assert.ok(saved?.acknowledgedAt && saved.action?.note === '배포 후 연결 검사', '스마트폰에 접수·조치 결과가 반영되지 않습니다.');
    console.log(`통과  ${seniors[seniorId].name} · 통화, SOS, 확인, 조치 기록`);
  }

  const finalState = await readState(desktop, keys.desktopKey);
  assert.equal(finalState.events.filter(event => event.action?.note === '배포 후 연결 검사').length, seniorIds.length);
  const pcLink = new URL('/?view=demo', desktop);
  pcLink.hash = new URLSearchParams({ desk: keys.desktopKey, phone: keys.phoneKey }).toString();
  console.log('\n검사 세션 접속 주소');
  console.log(`컴퓨터  ${pcLink.href}`);
  for (const seniorId of seniorIds) {
    const phoneLink = new URL('/?view=demo&device=senior', senior);
    phoneLink.hash = phoneKeys[seniorId];
    console.log(`${seniors[seniorId].name}  ${phoneLink.href}`);
  }
}

try {
  assert.equal(process.argv.length, 4, '사용법: npm run verify:deploy -- <컴퓨터 주소> <어르신 주소>');
  await verify(originOf(process.argv[2]), originOf(process.argv[3]));
} catch (error) {
  console.error(`배포 검사 실패 · ${error.message}`);
  process.exitCode = 1;
}
