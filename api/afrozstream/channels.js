import { fetchAfrozstreamChannels } from './_shared.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    return res.status(204).end();
  }
  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method not allowed', channels: [] });
  }

  try {
    let force = req.query?.refresh === '1';
    if (!force) {
      try {
        force = new URL(req.url || '/', 'http://localhost').searchParams.get('refresh') === '1';
      } catch {}
    }
    const data = await fetchAfrozstreamChannels(force);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.status(200).json({ ok: true, base: data.base, channels: data.channels });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'Failed to fetch Afrozstream channels',
      channels: [],
    });
  }
}
