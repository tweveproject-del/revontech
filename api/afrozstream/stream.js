import { mintAfrozstreamChannel } from './_shared.js';
import { applyCorsHeaders, signLicenseToken, validateRequestOrigin } from './_security.js';

function getQueryParam(req, name) {
  if (req.query && req.query[name] !== undefined) {
    return String(req.query[name]).trim();
  }
  try {
    const parsed = new URL(req.url || '/', 'http://localhost');
    return String(parsed.searchParams.get(name) || '').trim();
  } catch {
    return '';
  }
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (Buffer.isBuffer(req.body)) {
    try { return JSON.parse(req.body.toString('utf8')); } catch { return {}; }
  }
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  try {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export default async function handler(req, res) {
  const check = validateRequestOrigin(req, { requireOrigin: true, allowAdmin: false });
  applyCorsHeaders(res, check.corsOrigin, 'POST, OPTIONS');

  if (!check.ok) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = await readJsonBody(req);
  const channelId = String(body?.ch || getQueryParam(req, 'ch') || '').trim();
  if (!channelId || !/^[a-zA-Z0-9_-]{2,64}$/.test(channelId)) {
    return res.status(400).json({ error: 'Invalid channel id' });
  }

  try {
    const minted = await mintAfrozstreamChannel(channelId);
    if (!minted?.mpdUrl) {
      return res.status(502).json({ error: 'Stream unavailable' });
    }
    const licToken = signLicenseToken(channelId, 180);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({
      ok: true,
      mpdUrl: minted.mpdUrl,
      drmUrl: `/api/afrozstream/license?ch=${encodeURIComponent(channelId)}&t=${encodeURIComponent(licToken)}`,
    });
  } catch {
    return res.status(500).json({ error: 'Stream proxy error' });
  }
}
