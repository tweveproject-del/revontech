import { mintAfrozstreamChannel } from './_shared.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, nv-authorizations',
};

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    res.setHeader(k, v);
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const channelId = String(req.query?.ch || '').trim();
  if (!channelId || !/^[a-zA-Z0-9_-]{2,64}$/.test(channelId)) {
    return res.status(400).json({ error: 'Invalid channel id' });
  }

  try {
    const minted = await mintAfrozstreamChannel(channelId);
    if (!minted) {
      return res.status(502).json({ error: 'Channel license unavailable' });
    }

    const challenge = await readRawBody(req);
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
    return res.status(upstream.status).send(licenseBuf);
  } catch {
    return res.status(500).json({ error: 'Widevine license proxy error' });
  }
}
