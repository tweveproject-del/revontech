const DEFAULT_DISCOVER_URL = 'https://afrozstream.onrender.com/api/discover';

let cachedConfig = null;
const mintCache = new Map();

function getApiKey() {
  return (process.env.AFROZSTREAM_API_KEY || '').trim();
}

export async function getAfrozstreamConfig() {
  const apiKey = getApiKey();
  if (!apiKey) return null;

  const now = Date.now();
  if (cachedConfig && cachedConfig.expiresAt > now) {
    return cachedConfig.value;
  }

  const discoverUrl = (process.env.AFROZSTREAM_DISCOVER_URL || DEFAULT_DISCOVER_URL).trim();
  const res = await fetch(discoverUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: apiKey }),
    cache: 'no-store',
  });
  if (!res.ok) return null;

  const json = await res.json();
  if (!json?.ok || !json.mintUrl || !json.channelsUrl) return null;

  cachedConfig = { value: json, expiresAt: now + 15 * 60_000 };
  return json;
}

export async function mintAfrozstreamChannel(channelId) {
  const apiKey = getApiKey();
  const cleanId = String(channelId || '').trim();
  if (!apiKey || !cleanId) return null;

  const now = Date.now();
  const cached = mintCache.get(cleanId);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const cfg = await getAfrozstreamConfig();
  if (!cfg) return null;

  const res = await fetch(cfg.mintUrl, {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ channel: cleanId }),
    cache: 'no-store',
  });
  if (!res.ok) return null;

  const data = await res.json();
  if (!data?.mpdUrl || !data?.widevineLicenseServer || !data?.authXmlToken) {
    return null;
  }

  let tokenExpMs = now + 45_000;
  try {
    const parts = String(data.authXmlToken || '').split('.');
    if (parts.length >= 2) {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      if (payload?.exp) {
        tokenExpMs = Math.min(tokenExpMs, payload.exp * 1000 - 30_000);
      }
    }
  } catch {}
  const safeExpiresAt = Math.max(now + 10_000, tokenExpMs);
  mintCache.set(cleanId, { value: data, expiresAt: safeExpiresAt });
  return data;
}
