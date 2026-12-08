import { mintAfrozstreamChannel } from './_shared.js';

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
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    return res.status(204).end();
  }
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const channelId = getQueryParam(req, 'ch');
  if (!channelId || !/^[a-zA-Z0-9_-]{2,64}$/.test(channelId)) {
    return res.status(400).json({ error: 'Invalid channel id' });
  }

  try {
    const minted = await mintAfrozstreamChannel(channelId);
    if (!minted?.mpdUrl) {
      return res.status(502).json({ error: 'Stream unavailable' });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (getQueryParam(req, 'format') === 'json') {
      return res.status(200).json({
        ok: true,
        mpdUrl: minted.mpdUrl,
        drmUrl: `/api/afrozstream/license?ch=${encodeURIComponent(channelId)}`,
      });
    }
    return res.redirect(302, minted.mpdUrl);
  } catch {
    return res.status(500).json({ error: 'Stream proxy error' });
  }
}
