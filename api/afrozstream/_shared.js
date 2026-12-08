const DEFAULT_DISCOVER_URL = 'https://afrozstream.onrender.com/api/discover';

let cachedConfig = null;
let cachedChannels = null;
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

export function resolveAfrozstreamPoster(rawPoster, base) {
  const p = String(rawPoster || '').trim();
  if (!p) return '';
  if (p.startsWith('http://') || p.startsWith('https://')) return p;
  if (p.startsWith('/')) {
    return `${String(base || 'https://afrozstream.onrender.com').replace(/\/+$/, '')}${p}`;
  }
  return p;
}

export function inferAfrozstreamCategory(ch) {
  const cat = String(ch?.category || '').trim();
  if (cat) return cat;
  const hay = `${ch?.id || ''} ${ch?.name || ''}`.toLowerCase();
  if (hay.includes('sport') || hay.includes('lfctv') || hay.includes('mutv')) return 'Sports';
  if (
    hay.includes('news') ||
    hay.includes('aljazeera') ||
    hay.includes('al jazeera') ||
    hay.includes('cgtn') ||
    hay.includes('utv') ||
    hay.includes('ntv') ||
    hay.includes('arise')
  ) {
    return 'News';
  }
  if (hay.includes('music') || hay.includes('wasafi') || hay.includes('crown')) return 'Music';
  if (
    hay.includes('sinema') ||
    hay.includes('movie') ||
    hay.includes('mbc') ||
    hay.includes('azam one') ||
    hay.includes('azam two') ||
    hay.includes('azamone') ||
    hay.includes('azamtwo') ||
    hay.includes('kix') ||
    hay.includes('nina')
  ) {
    return 'Movies';
  }
  if (hay.includes('boing') || hay.includes('cbeebies') || hay.includes('fixfoxi')) return 'Kids';
  return 'General';
}

export async function fetchAfrozstreamChannels(forceRefresh = false) {
  const apiKey = getApiKey();
  if (!apiKey) return { base: 'https://afrozstream.onrender.com', channels: [] };

  const cfg = await getAfrozstreamConfig();
  if (!cfg) return { base: 'https://afrozstream.onrender.com', channels: [] };

  const now = Date.now();
  if (!forceRefresh && cachedChannels && cachedChannels.expiresAt > now) {
    return { base: cfg.base || 'https://afrozstream.onrender.com', channels: cachedChannels.value };
  }

  const res = await fetch(cfg.channelsUrl, {
    headers: { 'x-api-key': apiKey },
    cache: 'no-store',
  });
  if (!res.ok) {
    return {
      base: cfg.base || 'https://afrozstream.onrender.com',
      channels: cachedChannels?.value || [],
    };
  }

  const list = await res.json();
  const base = cfg.base || 'https://afrozstream.onrender.com';
  const clean = Array.isArray(list)
    ? list
        .filter((c) => c && c.id && c.name)
        .map((c) => ({
          id: String(c.id).trim(),
          name: String(c.name).trim(),
          icon: c.icon ? String(c.icon) : '',
          category: inferAfrozstreamCategory(c),
          poster: resolveAfrozstreamPoster(c.poster, base),
        }))
    : [];

  cachedChannels = { value: clean, expiresAt: now + 60_000 };
  return { base, channels: clean };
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
