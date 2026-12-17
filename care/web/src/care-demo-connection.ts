import { useEffect, useState } from 'react';
import type { DemoCommand, DemoSnapshot, SeniorId } from '../../shared/care-demo';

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
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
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

export function createDemoSession() {
  return request<DemoKeys>('/sessions', { method: 'POST' });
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

export function useDemoConnection(key: string) {
  const [snapshot, setSnapshot] = useState<DemoSnapshot | null>(null);
  const [online, setOnline] = useState(false);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function receive(value: DemoSnapshot) {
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

  async function send(command: DemoCommand, seniorId?: SeniorId) {
    if (!snapshot || busy || expired) return false;
    setBusy(true);
    setError('');
    try {
      receive(await request<DemoSnapshot>('/events', {
        method: 'POST', body: JSON.stringify({ command, generation: snapshot.generation, seniorId }),
      }, key));
      return true;
    } catch (failure) {
      setError(failure instanceof DemoRequestError ? failure.message : '기록을 보내지 못했어요. 다시 시도해 주세요.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { snapshot, online, expired, error, busy, send };
}
