import { mintAfrozstreamChannel } from './_shared.js';
import { applyCorsHeaders, validateRequestOrigin, verifyLicenseToken } from './_security.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

async function readRawBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (req.body instanceof Uint8Array) return Buffer.from(req.body);
  if (typeof req.body === 'string') return Buffer.from(req.body, 'binary');
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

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

export default async function handler(req, res) {
  const check = validateRequestOrigin(req, { requireOrigin: true, allowAdmin: false });
  applyCorsHeaders(res, check.corsOrigin, 'POST, OPTIONS');

  if (!check.ok) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const channelId = getQueryParam(req, 'ch');
  if (!channelId || !/^[a-zA-Z0-9_-]{2,64}$/.test(channelId)) {
    return res.status(400).json({ error: 'Invalid channel id' });
  }

  const token = getQueryParam(req, 't');
  if (!verifyLicenseToken(channelId, token)) {
    return res.status(403).json({ error: 'Invalid or expired playback session' });
  }

  try {
    const minted = await mintAfrozstreamChannel(channelId);
    if (!minted) {
      return res.status(502).json({ error: 'Channel license unavailable' });
    }

    const challenge = await readRawBody(req);
    if (!challenge || challenge.length === 0) {
      return res.status(400).json({ error: 'Empty Widevine license challenge' });
    }
    const upstream = await fetch(minted.widevineLicenseServer, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'nv-authorizations': minted.authXmlToken,
      },
      body: challenge,
      cache: 'no-store',
    });

    const licenseBuf = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = upstream.status;
    return res.end(licenseBuf);
  } catch {
    return res.status(500).json({ error: 'Widevine license proxy error' });
  }
}
