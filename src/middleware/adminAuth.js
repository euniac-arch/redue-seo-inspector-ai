const crypto = require('crypto');

const COOKIE_NAME = 'redue_admin_session';
const MAX_AGE_MS = 1000 * 60 * 60 * 24; // 24h

function getAdminPassword() {
  return process.env.ADMIN_PASSWORD || 'redue-admin';
}

function getSessionSecret() {
  return process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_PASSWORD || 'redue-admin-secret';
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  });
  return out;
}

function createSessionToken() {
  const exp = Date.now() + MAX_AGE_MS;
  const payload = `admin:${exp}`;
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('hex');
  return Buffer.from(`${payload}:${sig}`).toString('base64url');
}

function verifySessionToken(token) {
  if (!token) return false;
  try {
    const raw = Buffer.from(token, 'base64url').toString('utf8');
    const parts = raw.split(':');
    if (parts.length !== 3) return false;
    const [role, expStr, sig] = parts;
    if (role !== 'admin') return false;
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || Date.now() > exp) return false;
    const payload = `${role}:${expStr}`;
    const expected = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('hex');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function isAdminAuthenticated(req) {
  const cookies = parseCookies(req);
  return verifySessionToken(cookies[COOKIE_NAME]);
}

function setAdminSessionCookie(res) {
  const token = createSessionToken();
  const secure = String(process.env.NODE_ENV || '').toLowerCase() === 'production' ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(MAX_AGE_MS / 1000)}${secure}`
  );
}

function clearAdminSessionCookie(res) {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
}

function requireAdminPage(req, res, next) {
  if (isAdminAuthenticated(req)) return next();
  const nextUrl = encodeURIComponent(req.originalUrl || '/admin/inquiries');
  return res.redirect(`/admin/login?next=${nextUrl}`);
}

function requireAdminApi(req, res, next) {
  if (isAdminAuthenticated(req)) return next();
  return res.status(401).json({
    error: true,
    code: 'ADMIN_UNAUTHORIZED',
    message: '관리자 로그인이 필요합니다.',
  });
}

function verifyAdminPassword(password) {
  const expected = getAdminPassword();
  const a = Buffer.from(String(password || ''));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

module.exports = {
  COOKIE_NAME,
  isAdminAuthenticated,
  setAdminSessionCookie,
  clearAdminSessionCookie,
  requireAdminPage,
  requireAdminApi,
  verifyAdminPassword,
  createSessionToken,
};
