import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from './index.mjs';

test('a phone request is saved once and advances through the manager and family screens', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'donghaeng-test-'));
  const { app, close } = await createApp({ file: ':memory:', env: { CARE_MEDIA_DIR: directory } });
  const listener = await new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', error => error ? reject(error) : resolve(server));
  });
  t.after(async () => {
    await new Promise(resolve => listener.close(resolve));
    await close();
    await rm(directory, { recursive: true, force: true });
  });
  const origin = 'http://127.0.0.1:' + listener.address().port + '/api';
  async function request(path, method = 'GET', data, token, raw) {
    const response = await fetch(origin + path, {
      method, body: raw ? data : data === undefined ? undefined : JSON.stringify(data),
      headers: {
        ...(data !== undefined ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
    });
    const value = response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.text();
    return [response.status, value];
  }
  const session = role => request('/session', 'POST', { role }).then(([, data]) => data.token);
  const [senior, manager, guardian] = await Promise.all(['senior', 'manager', 'guardian'].map(session));
  for (const token of [manager, guardian]) {
    const [, view] = await request('/care', 'GET', undefined, token);
    assert.equal('signals' in view, false);
    assert.equal('modelEnabled' in view, false);
    assert.equal((await request('/analysis', 'POST', {}, token))[0], 404);
  }
  const id = randomUUID();
  const [created, original] = await request('/requests', 'POST', { id, source: '스마트폰' }, senior);
  assert.equal(created, 201);
  assert.equal(original.latitude, null);
  assert.equal(original.status, 'pending');
  const [retried, duplicate] = await request('/requests', 'POST', { id, source: '스마트폰' }, senior);
  assert.equal(retried, 200);
  assert.equal(duplicate.id, id);
  const [, extra] = await request('/requests', 'POST', { id: randomUUID(), source: 'PC' }, senior);
  assert.equal(extra.id, id);
  assert.equal((await request('/requests/' + id, 'PATCH', { status: 'completed' }, manager))[0], 409);
  assert.equal((await request('/requests/' + id, 'PATCH', { status: 'accepted' }, guardian))[0], 403);

  const [accepted, working] = await request('/requests/' + id, 'PATCH', { status: 'accepted' }, manager);
  assert.equal(accepted, 200);
  assert.equal(working.status, 'accepted');
  assert.equal((await request('/requests', 'GET', undefined, guardian))[1][0].status, 'accepted');
  const [followup, referred] = await request('/requests/' + id + '/followup', 'POST', undefined, manager);
  assert.equal(followup, 200);
  assert.ok(referred.followup_at);

  const note = '전화로 상황을 확인했어요.';
  const [completed, finished] = await request('/requests/' + id, 'PATCH', { status: 'completed', note }, manager);
  assert.equal(completed, 200);
  assert.equal(finished.events.length, 3);
  const family = (await request('/requests', 'GET', undefined, guardian))[1];
  assert.equal(family[0].status, 'completed');
  assert.equal(family[0].events.find(event => event.status === 'followup').time, referred.followup_at);
  assert.equal(family[0].note, note);
  assert.equal(family.every(item => item.senior === 'kim'), true);
  assert.equal((await request('/requests', 'GET'))[0], 401);

  assert.equal((await request('/condition', 'POST', { answers: Array(10).fill(1) }, senior))[1].score, 67);
  assert.equal((await request('/care', 'GET', undefined, guardian))[1].latest.score, 67);
  const call = await request('/calls/demo', 'POST', { state: 'missed' }, manager);
  assert.equal(call[0], 201);
  assert.equal((await request('/requests', 'GET', undefined, guardian))[1].some(item => item.kind === 'checkin'), true);
  const [saved, media] = await request('/memories?title=Private&type=audio%2Fwav&category=will',
    'POST', Buffer.from('encrypted-media-test'), senior, true);
  assert.equal(saved, 201);
  assert.equal((await request('/memories', 'GET', undefined, guardian))[1].length, 0);
  assert.equal((await request('/memories/' + media.id, 'GET', undefined, guardian))[0], 404);
  assert.equal((await request('/memories/' + media.id, 'PATCH', { shared: true }, senior))[0], 204);
  assert.equal((await request('/memories/' + media.id, 'GET', undefined, guardian))[1], 'encrypted-media-test');
});
