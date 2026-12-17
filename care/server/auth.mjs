import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const roles = ['manager', 'guardian', 'senior'];
const digest = (value, key) => createHmac('sha256', key).update(value).digest();
const matches = (a, b, key) => timingSafeEqual(digest(a, key), digest(b, key));

export function createAuth(demo, env) {
  const key = env.CARE_SESSION_SECRET || randomBytes(32);
  if (!demo && (!env.CARE_SESSION_SECRET || roles.some(role => !env['CARE_' + role.toUpperCase() + '_CODE']))) {
    throw new Error('CARE_DEMO=0에서는 CARE_SESSION_SECRET과 역할별 접속 코드를 설정하세요.');
  }
  function authenticate(req, res, next) {
    const token = req.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
    const [body, signature] = token?.split('.') ?? [];
    if (body && signature && matches(signature, digest(body, key).toString('base64url'), key)) {
      const [role, end] = Buffer.from(body, 'base64url').toString().split(':');
      if (roles.includes(role) && Number(end) > Date.now()) {
        req.role = role;
        return next();
      }
    }
    return res.status(401).json({ error: '접속 코드를 확인해 주세요.' });
  }
  function session(req, res) {
    const { role, code } = req.body ?? {};
    if (!roles.includes(role) || (!demo && (typeof code !== 'string' || !matches(code, env['CARE_' + role.toUpperCase() + '_CODE'], key)))) {
      return res.status(403).json({ error: '접속 코드를 확인해 주세요.' });
    }
    const body = Buffer.from(role + ':' + (Date.now() + 8 * 60 * 60 * 1000)).toString('base64url');
    return res.json({ token: body + '.' + digest(body, key).toString('base64url') });
  }
  return { authenticate, session };
}
