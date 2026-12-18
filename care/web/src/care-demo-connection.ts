import { useEffect, useState } from 'react';
import type { CallResult, ChartData, Member, Ratios, Grade, DemoCommand, DemoSnapshot, SeniorId } from '../../shared/care-demo';

const sessionStorageKey = 'donghaeng-care-demo';
const pairingKey = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
export type DemoKeys = { desktopKey: string; phoneKey: string };

class DemoRequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function request<T>(path: string, options: RequestInit = {}, key?: string): Promise<T> {
  const response = await fetch(`/api/care-demo${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': options.body instanceof Blob ? 'audio/wav' : 'application/json' } : {}),
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new DemoRequestError(response.status, payload?.error ?? '시연 서버에 연결할 수 없어요. 연결 상태를 확인해 주세요.');
  }
  return response.json();
}

export function savedDemoKeys(): DemoKeys | null {
  const link = new URLSearchParams(location.hash.slice(1));
  const desktopKey = link.get('desk');
  const phoneKey = link.get('phone');
  if (desktopKey && phoneKey && pairingKey.test(desktopKey) && pairingKey.test(phoneKey)) return { desktopKey, phoneKey };
  try { return JSON.parse(sessionStorage.getItem(sessionStorageKey) ?? 'null'); }
  catch { return null; }
}

export function rememberDemoKeys(keys: DemoKeys) {
  try {
    sessionStorage.setItem(sessionStorageKey, JSON.stringify(keys));
    if (location.hash.startsWith('#desk=')) history.replaceState(history.state, '', location.pathname + location.search);
  }
  catch { /* The current page can continue when storage is disabled. */ }
}

export function savedBook(key: string) {
  try { return sessionStorage.getItem('care-book-' + key); } catch { return null; }
}

export async function createDemoSession(oldKey?: string) {
  const book = oldKey && savedBook(oldKey);
  if (book) {
    try {
      return await request<DemoKeys>('/sessions', { method: 'POST', headers: {'X-Member-Book': book} });
    } catch (error) {
      if (!(error instanceof DemoRequestError && error.status === 404)) throw error;
      sessionStorage.removeItem('care-book-' + oldKey);
      throw new Error('기록 연결이 만료되었습니다. 다시 연결하면 새 시연을 시작합니다.');
    }
  }
  return request<DemoKeys>('/sessions', { method: 'POST' });
}

export type EmotionScores = Record<'happy' | 'calm' | 'sad' | 'angry', number>;

export type VoiceReply = {
  emotion_probabilities?: Ratios;
  emotion_percentages: EmotionScores | null;
  emotion_ko?: string;
  depression_score?: number;
  prosody?: {speech_rate_ratio: number; mean_f0_hz: number; mean_energy: number};
  transcript?: string;
  stt_error?: boolean;
};

export function screenTurn(key: string, callId: string, file: Blob, step: number, generation: number, preview: boolean, signal: AbortSignal) {
  return request<{urgent: true; sent: boolean; support: boolean; pain?: number; transcript?: string; checks?: string[]} | {urgent: false; transcript: string; emotional: Grade | null; pain: number | null; locations: string[]; checks: string[]; contact: boolean | null}>(
    `/screen-turn?callId=${callId}&step=${step}&generation=${generation}&preview=${preview}`, {
      method: 'POST', body: file, signal: AbortSignal.any([signal, AbortSignal.timeout(39000)]),
    }, key);
}

export function analyzeRecording(key: string, file: Blob, signal: AbortSignal, transcribe = true) {
  return request<VoiceReply>('/analysis?transcribe=' + transcribe, {
    method: 'POST', body: file, signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
  }, key);
}

export async function getSpeech(key: string, line: string, signal: AbortSignal) {
  const response = await fetch('/api/care-demo/speech/' + encodeURIComponent(line), {
    method: 'POST', headers: {Authorization: 'Bearer ' + key},
    signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
  });
  if (!response.ok) throw new Error('음성 안내를 가져오지 못했어요.');
  return response.arrayBuffer();
}

export async function demoPhoneOrigin(): Promise<string> {
  const response = await fetch('/api/config');
  const { mobile } = response.ok ? await response.json() as { mobile?: string } : {};
  return new URL('/', mobile || location.origin).origin;
}

export function demoPhoneAddress(origin: string, phoneKey: string): string {
  const address = new URL('/', origin);
  address.search = new URLSearchParams({ view: 'demo', device: 'senior' }).toString();
  address.hash = phoneKey;
  return address.href;
}

export function readChart(key: string, id: string, signal: AbortSignal) {
  return request<ChartData>('/members/' + encodeURIComponent(id) + '/chart', {signal}, key);
}

export function useDemoConnection(key: string) {
  const [snapshot, setSnapshot] = useState<DemoSnapshot | null>(null);
  const [online, setOnline] = useState(false);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function receive(value: DemoSnapshot) {
    if (value.bookKey) {
      try { sessionStorage.setItem('care-book-' + key, value.bookKey); } catch { /* Tab storage unavailable. */ }
    }
    setSnapshot(previous => previous && previous.version > value.version ? previous : value);
    setOnline(true);
  }

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    let timer: number;

    async function poll() {
      try {
        const value = await request<DemoSnapshot>('/state', { signal: controller.signal }, key);
        if (!controller.signal.aborted) receive(value);
      } catch (failure) {
        if (controller.signal.aborted) return;
        setOnline(false);
        if (failure instanceof DemoRequestError && failure.status === 404) {
          setExpired(true);
          setError(failure.message);
          return;
        }
      }
      if (!controller.signal.aborted) timer = window.setTimeout(poll, 900);
    }

    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [key]);

  async function send(command: DemoCommand, seniorId?: SeniorId, onCall?: (value: CallResult) => void) {
    if (!snapshot || busy || expired) return false;
    setBusy(true);
    setError('');
    try {
      const {voiceResult, services, previewApplied, ...updated} = await request<DemoSnapshot & CallResult & {previewApplied?: boolean}>('/events', {
        method: 'POST', body: JSON.stringify({ command, generation: snapshot.generation, seniorId }),
      }, key);
      onCall?.({voiceResult, services});
      receive(updated);
      return previewApplied !== false;
    } catch (failure) {
      setError(failure instanceof DemoRequestError ? failure.message : '기록을 보내지 못했어요. 다시 시도해 주세요.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addMember(member: Member) {
    const response = await request<{id: string; state: DemoSnapshot}>('/members', {
      method: 'POST', body: JSON.stringify(member)
    }, key);
    receive(response.state);
    return response.id;
  }

  return { snapshot, online, expired, error, busy, send, addMember };
}
