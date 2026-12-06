const crypto = require('crypto');

const SESSION_COOKIE = 'instapulse_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 dias

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(String(password), salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function parseCookies(req) {
  const header = req.headers?.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    cookies[name] = val;
  }
  return cookies;
}

function signSession(payload, secret) {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifySession(token, secret) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function getAuthConfig(state) {
  const envUser = (process.env.ADMIN_USER || '').trim();
  const envPass = (process.env.ADMIN_PASSWORD || '').trim();
  const secret = (process.env.SESSION_SECRET || state?.auth?.sessionSecret || 'instapulse_default_secret_change_me').trim();
  const username = (state?.auth?.username || envUser || 'admin').trim();
  return { username, envPass, secret };
}

function checkCredentials(state, inputUser, inputPass) {
  const { username, envPass } = getAuthConfig(state);
  if (String(inputUser || '').trim() !== username) return false;
  if (state?.auth?.passwordHash) {
    return verifyPassword(inputPass, state.auth.passwordHash);
  }
  const expectedPass = envPass || 'InstaPulse@2026';
  return String(inputPass || '') === expectedPass;
}

function createSessionCookieHeader(username, secret) {
  const token = signSession({ user: username, exp: Date.now() + SESSION_TTL_MS }, secret);
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

function clearSessionCookieHeader() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function getAuthenticatedUser(req, state) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const { secret } = getAuthConfig(state);
  return verifySession(token, secret);
}

module.exports = {
  hashPassword,
  verifyPassword,
  getAuthConfig,
  checkCredentials,
  createSessionCookieHeader,
  clearSessionCookieHeader,
  getAuthenticatedUser
};
