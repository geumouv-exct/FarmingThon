export const statuses = {
  pending: { label: '접수 대기', verb: '요청 전송', color: 'orange' },
  accepted: { label: '처리 중', verb: '케어매니저 접수', color: 'teal' },
  completed: { label: '처리 완료', verb: '처리 완료', color: 'gray' },
};
export const roleNames = { senior: '어르신', manager: '케어매니저', guardian: '보호자' };
export const localTime = (value, withDate = false) => value ? new Intl.DateTimeFormat('ko-KR', {
  hour: '2-digit', minute: '2-digit', ...(withDate ? { month: 'long', day: 'numeric' } : {}),
  timeZone: 'Asia/Seoul',
}).format(new Date(value)) : '—';
export const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul'}).format(new Date());
export const idempotencyKey = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
};

export async function api(path, { token, method, body, raw, signal, timeout = 12000 } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = raw ? 'application/octet-stream' : 'application/json';
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeout);
  try {
    const response = await fetch('/api' + path, {
      method: method || 'GET', headers, body: body === undefined || raw ? body : JSON.stringify(body),
      signal: controller.signal,
    });
    if (response.status === 204) return undefined;
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      const error = new Error(result.error || '요청을 처리하지 못했어요. 다시 시도해 주세요.');
      error.status = response.status;
      throw error;
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export async function optionalLocation() {
  if (!window.isSecureContext || !navigator.geolocation) return null;
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), 3500);
    const done = coords => {
      clearTimeout(timer);
      resolve(coords);
    };
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => done({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy }),
      () => done(null), { timeout: 3000, maximumAge: 30000 },
    );
  });
}
