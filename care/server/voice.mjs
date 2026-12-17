import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export async function analyzeVoice(bytes, { root, model, python }) {
  const directory = await mkdtemp(join(tmpdir(), 'donghaeng-voice-'));
  try {
    const audio = join(directory, 'answer.wav');
    await writeFile(audio, bytes, { mode: 0o600 });
    const { stdout } = await run(python, [resolve(root, 'voice_model.py'), 'predict',
      '--model', resolve(root, model), '--audio', audio], {
      cwd: root, timeout: 45_000, maxBuffer: 250_000,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', NUMBA_CACHE_DIR: join(directory, 'numba'), TF_CPP_MIN_LOG_LEVEL: '3' },
    });
    return JSON.parse(stdout);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

