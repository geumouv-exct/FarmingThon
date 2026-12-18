import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import express from 'express';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dist = join(root, 'dist');
const indexFile = join(dist, 'index.html');
const port = Number(process.env.PORT || 4173);
const apiPort = Number(process.env.CARE_API_PORT || 8000);
const host = process.env.CARE_HOST || '127.0.0.1';
const apiHost = '127.0.0.1';
const externalApi = process.env.CARE_API_ORIGIN;
const view = process.env.CARE_VIEW || 'all';

const validPort = value => Number.isInteger(value) && value > 0 && value <= 65535;
if (!validPort(port) || (!externalApi && (!validPort(apiPort) || port === apiPort))) {
  throw new Error('PORT와 CARE_API_PORT에 서로 다른 유효한 포트를 지정하세요.');
}
if (!['all', 'desktop', 'senior'].includes(view)) throw new Error('CARE_VIEW는 all, desktop, senior 중 하나여야 합니다.');

const apiUrl = new URL(externalApi || `http://${apiHost}:${apiPort}`);
if (!['http:', 'https:'].includes(apiUrl.protocol) || apiUrl.username || apiUrl.password ||
  apiUrl.pathname !== '/' || apiUrl.search || apiUrl.hash) {
  throw new Error('CARE_API_ORIGIN에는 FastAPI의 HTTP(S) 오리진을 지정하세요.');
}
const apiRequest = apiUrl.protocol === 'https:' ? httpsRequest : httpRequest;
const deployedIndex = view === 'all' ? null : (await readFile(indexFile, 'utf-8'))
  .replace('</head>', `  <meta name="care-demo-view" content="${view}" />\n  </head>`);

const app = express();
app.disable('x-powered-by');
const connectionHeaders = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade'];

function endToEndHeaders(headers) {
  const forwarded = { ...headers };
  const namedHeaders = String(headers.connection ?? '').split(',').map(name => name.trim().toLowerCase()).filter(Boolean);
  for (const name of [...connectionHeaders, ...namedHeaders]) delete forwarded[name];
  return forwarded;
}

app.use((req, res, next) => {
  if (!req.path.startsWith('/api/') && !['/docs', '/docs/oauth2-redirect', '/openapi.json'].includes(req.path)) return next();

  const upstream = apiRequest(apiUrl, { path: req.originalUrl, method: req.method,
    headers: { ...endToEndHeaders(req.headers), host: apiUrl.host } }, response => {
    res.writeHead(response.statusCode, endToEndHeaders(response.headers));
    response.on('error', error => res.destroy(error));
    response.pipe(res);
  });
  const timeout = req.path === '/api/care-demo/analysis' ? 120000 :
    req.path === '/api/care-demo/screen-turn' ? 40000 :
    req.path.startsWith('/api/care-demo/speech/') ? 30000 : 10000;
  upstream.setTimeout(timeout, () => upstream.destroy(new Error('FastAPI response timed out')));
  upstream.on('error', error => {
    if (res.destroyed) return;
    if (res.headersSent) res.destroy(error);
    else res.status(502).json({ error: '시연 API에 연결할 수 없어요.' });
  });
  res.on('close', () => { if (!res.writableEnded) upstream.destroy(); });
  req.pipe(upstream);
});

app.use(express.static(dist, { index: false }));
app.get('/', (_req, res) => deployedIndex === null ? res.sendFile(indexFile) : res.type('html').send(deployedIndex));

const python = process.env.CARE_DEMO_PYTHON || process.env.CARE_PYTHON ||
  ['.venv/bin/python', '../runs/voice-model-env/bin/python'].map(path => join(root, path)).find(existsSync) || 'python3';
const backend = externalApi ? null : spawn(python, ['-m', 'care.demo_api'], {
  cwd: root,
  env: { ...process.env, CARE_HOST: apiHost, PORT: String(apiPort) },
  stdio: 'inherit',
});

let server;
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  server?.close();
  if (backend?.pid && backend.exitCode === null && backend.signalCode === null) backend.kill('SIGTERM');
}

backend?.once('error', error => {
  console.error('FastAPI 실행 오류', error.message);
  process.exitCode = 1;
  stop();
});
backend?.once('exit', code => {
  if (stopping) return;
  console.error('FastAPI가 종료됐습니다.');
  process.exitCode = code || 1;
  stop();
});
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop);

async function waitForApi() {
  for (let attempt = 0; attempt < 50 && !stopping; attempt++) {
    try {
      const response = await fetch(new URL('/api/config', apiUrl), { signal: AbortSignal.timeout(500) });
      if (response.ok && (await response.json()).demoOnly) return;
    } catch {
      // Wait for Uvicorn to finish starting.
    }
    await delay(100);
  }
  throw new Error('FastAPI가 준비되지 않았습니다. 가상환경과 API 포트를 확인하세요.');
}

try {
  await waitForApi();
  if (!stopping) {
    server = app.listen(port, host, error => {
      if (error) {
        console.error('Node.js 시연 서버 실행 오류', error.message);
        process.exitCode = 1;
        stop();
      } else {
        console.log(`동행AI 웹 http://${host}:${port}/?view=demo`);
      }
    });
  }
} catch (error) {
  if (!stopping) {
    console.error(error.message);
    process.exitCode = 1;
    stop();
  }
}
