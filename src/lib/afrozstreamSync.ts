export interface AfrozstreamChannelItem {
  id: string;
  name: string;
  icon?: string;
  category?: string;
  poster?: string;
}

const DEFAULT_FREE_NAMES = new Set([
  'zbc tv',
  'zbc',
  'zbctv',
  'zbc 2',
  'zbc2',
  'bbc news',
  'africa news',
  'cgtn',
]);

export function normalizeChannelName(name?: string | null): string {
  return String(name || '')
    .toLowerCase()
    .replace(/\bhd\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function isDefaultFreeAfroChannel(ch: { name?: string; id?: string }): boolean {
  const norm = normalizeChannelName(ch.name);
  if (DEFAULT_FREE_NAMES.has(norm)) return true;
  const idLower = String(ch.id || '').toLowerCase();
  return (
    idLower.includes('zbctv') ||
    idLower.includes('zbc2') ||
    idLower.includes('bbcnews') ||
    idLower.includes('africanews') ||
    idLower.includes('cgtn')
  );
}

export function findMatchingAfroChannel(
  channelName: string | undefined | null,
  afroChannels: AfrozstreamChannelItem[]
): AfrozstreamChannelItem | null {
  const target = normalizeChannelName(channelName);
  if (!target || !afroChannels.length) return null;

  // 1. Exact normalized match
  const exact = afroChannels.find((c) => normalizeChannelName(c.name) === target);
  if (exact) return exact;

  // 2. Alias/compact match (e.g. "azam sports 1" vs "azam sport 1", "zbc" vs "zbc tv")
  const compactTarget = target.replace(/\bsports\b/g, 'sport').replace(/\s+/g, '');
  const compactMatch = afroChannels.find((c) => {
    const comp = normalizeChannelName(c.name).replace(/\bsports\b/g, 'sport').replace(/\s+/g, '');
    return comp === compactTarget;
  });
  if (compactMatch) return compactMatch;

  // 3. Common known aliases
  if (target === 'zbc' || target === 'zbc tv') {
    return afroChannels.find((c) => normalizeChannelName(c.name) === 'zbc tv') || null;
  }
  if (target === 'natgeo wild' || target === 'national geographic wild') {
    return (
      afroChannels.find((c) => {
        const n = normalizeChannelName(c.name);
        return n.includes('natgeo') || n.includes('national geographic');
      }) || null
    );
  }
  if (target === 'al jazeera' || target === 'aljazeera') {
    return (
      afroChannels.find((c) => {
        const n = normalizeChannelName(c.name);
        return n.includes('aljazeera') || n.includes('al jazeera');
      }) || null
    );
  }

  return null;
}

export async function fetchLiveAfrozstreamChannels(): Promise<AfrozstreamChannelItem[]> {
  try {
    const res = await fetch('/api/afrozstream/channels', { cache: 'no-store' });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.channels) ? data.channels : [];
  } catch {
    return [];
  }
}

export function isLegacyAfrozstreamChannel(ch: {
  url?: string;
  type?: string;
  drmClearKey?: string | null;
  drmKid?: string | null;
  drmKey?: string | null;
  kid?: string | null;
  key?: string | null;
}): boolean {
  const url = String(ch.url || '').toLowerCase();
  if (url.includes('azamtvltd.co.tz') || url.includes('/tok_') || url.includes('afrozstream')) {
    return true;
  }
  const type = String(ch.type || '').toUpperCase();
  const hasClearKey = Boolean(ch.drmClearKey || ch.drmKid || ch.drmKey || (ch.kid && ch.key));
  if ((type === 'DASH' || type === 'DRM' || type === 'MPD') && !hasClearKey && !url) {
    return true;
  }
  return false;
}

export function mergeChannelsWithAfrozstream<
  T extends {
    id: string;
    name: string;
    url?: string;
    type?: string;
    img_url?: string | null;
    is_free?: boolean;
    category?: string;
    sort_order?: number;
    drmClearKey?: string | null;
    drmKid?: string | null;
    drmKey?: string | null;
    kid?: string | null;
    key?: string | null;
    afroId?: string;
  }
>(firestoreChannels: T[], afroChannels: AfrozstreamChannelItem[]): T[] {
  if (!afroChannels.length) {
    return firestoreChannels;
  }

  const usedAfroIds = new Set<string>();
  const merged: T[] = [];

  for (const fsCh of firestoreChannels) {
    const matched = findMatchingAfroChannel(fsCh.name, afroChannels);
    if (matched) {
      usedAfroIds.add(matched.id);
      merged.push({
        ...fsCh,
        name: matched.name || fsCh.name,
        img_url: matched.poster || fsCh.img_url || null,
        category: fsCh.category || matched.category || 'General',
        type: 'DASH',
        afroId: matched.id,
      });
    } else if (!isLegacyAfrozstreamChannel(fsCh)) {
      // Keep non-Afrozstream custom channels; legacy Azam/Afro channels removed from Afrozstream are pruned.
      merged.push(fsCh);
    }
  }

  let extraOrder = (merged.reduce((max, c) => Math.max(max, c.sort_order || 0), 0) || merged.length) + 1;
  for (const afroCh of afroChannels) {
    if (usedAfroIds.has(afroCh.id)) continue;
    merged.push({
      id: `afro_${afroCh.id}`,
      name: afroCh.name,
      type: 'DASH',
      url: '',
      kid: null,
      key: null,
      img_url: afroCh.poster || null,
      is_free: isDefaultFreeAfroChannel(afroCh),
      category: afroCh.category || 'General',
      sort_order: extraOrder++,
      afroId: afroCh.id,
    } as T);
  }

  return merged;
}
