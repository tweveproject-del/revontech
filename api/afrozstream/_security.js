import crypto from 'crypto';

const ADMIN_HOSTS = ['revontech-admin.web.app', 'revontech-admin.firebaseapp.com'];
const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

function getExtraAllowedHosts() {
  return (process.env.SITE_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function getSigningSecret() {
  const key = (process.env.AFROZSTREAM_API_KEY || process.env.SESSION_SECRET || 'revon-fallback-secret').trim();
  return crypto.createHash('sha256').update(`revon-drm:${key}`).digest();
}

export function signLicenseToken(channelId, ttlSeconds = 180) {
  const exp = Date.now() + ttlSeconds * 1000;
  const payload = `${channelId}:${exp}`;
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(payload).digest('base64url');
  return `${exp}.${sig}`;
}

export function verifyLicenseToken(channelId, token) {
  const raw = String(token || '').trim();
  const dot = raw.indexOf('.');
  if (dot <= 0) return false;
  const expStr = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;

  const expected = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`${channelId}:${expStr}`)
    .digest('base64url');

  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isHostAllowed(host, reqHost, allowAdmin) {
  if (!host) return false;
  const h = host.toLowerCase();
  if (reqHost && h === reqHost) return true;
  if (LOCAL_HOSTS.includes(h)) return true;
  if (allowAdmin && ADMIN_HOSTS.some((ah) => h === ah || h.endsWith(`.${ah}`))) return true;
  const extra = getExtraAllowedHosts();
  if (extra.some((eh) => h === eh || h.endsWith(`.${eh}`))) return true;
  return false;
}

/**
 * Validates Origin/Referer/Sec-Fetch-Site and sets strict same-origin CORS headers.
 * Returns { ok: true, corsOrigin } or { ok: false, status: 403 }.
 */
export function validateRequestOrigin(req, { allowAdmin = false } = {}) {
  const headers = req.headers || {};
  const secFetchSite = String(headers['sec-fetch-site'] || '').toLowerCase();
  const origin = String(headers.origin || '').trim();
  const referer = String(headers.referer || '').trim();
  const fwdHost = String(headers['x-forwarded-host'] || '').split(':')[0].trim().toLowerCase();
  const rawHost = String(headers.host || '').split(':')[0].trim().toLowerCase();

  if (secFetchSite === 'cross-site' && !allowAdmin) {
    return { ok: false, status: 403 };
  }

  const src = origin || referer;
  if (!src) {
    return { ok: true, corsOrigin: '' };
  }

  let srcHost = '';
  let srcOrigin = '';
  try {
    const u = new URL(src);
    srcHost = u.hostname.toLowerCase();
    srcOrigin = u.origin;
  } catch {
    return { ok: true, corsOrigin: '' };
  }

  const allowed =
    isHostAllowed(srcHost, fwdHost, allowAdmin) ||
    isHostAllowed(srcHost, rawHost, allowAdmin);
  if (!allowed) {
    return { ok: false, status: 403 };
  }

  return { ok: true, corsOrigin: origin ? srcOrigin : '' };
}

export function applyCorsHeaders(res, corsOrigin, methods = 'POST, OPTIONS') {
  if (corsOrigin) {
    res.setHeader('Access-Control-Allow-Origin', corsOrigin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, nv-authorizations');
}
