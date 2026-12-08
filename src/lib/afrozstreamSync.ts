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

  const exact = afroChannels.find((c) => normalizeChannelName(c.name) === target);
  if (exact) return exact;

  const compactTarget = target.replace(/\bsports\b/g, 'sport').replace(/\s+/g, '');
  const compactMatch = afroChannels.find((c) => {
    const comp = normalizeChannelName(c.name).replace(/\bsports\b/g, 'sport').replace(/\s+/g, '');
    return comp === compactTarget;
  });
  if (compactMatch) return compactMatch;

  if (target === 'kix' || target === 'kix movies') {
    return afroChannels.find((c) => normalizeChannelName(c.name).includes('kix')) || null;
  }
  if (target === 'zbc' || target === 'zbc tv') {
    return (
      afroChannels.find((c) => normalizeChannelName(c.name) === target) ||
      afroChannels.find((c) => normalizeChannelName(c.name) === 'zbc tv') ||
      null
    );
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
  const url = String(ch.url || '').trim().toLowerCase();
  if (
    url.startsWith('afro://') ||
    url.includes('azamtvltd.co.tz') ||
    url.includes('rsc.cdn77.org') ||
    url.includes('/tok_') ||
    url.includes('afrozstream')
  ) {
    return true;
  }
  const type = String(ch.type || '').toUpperCase();
  const hasClearKey = Boolean(ch.drmClearKey || ch.drmKid || ch.drmKey || (ch.kid && ch.key));
  if ((type === 'DASH' || type === 'DRM' || type === 'MPD') && !hasClearKey && !url) {
    return true;
  }
  return false;
}

/**
 * Only treat a Firestore channel's URL as an Admin override when Admin explicitly
 * set `custom_stream: true` on the channel doc. Otherwise, any channel that matches
 * Afrozstream ALWAYS uses the live Afrozstream stream & metadata.
 */
export function hasAdminCustomStreamUrl(ch: {
  url?: string;
  custom_stream?: boolean;
}): boolean {
  return ch.custom_stream === true && Boolean(String(ch.url || '').trim());
}

/**
 * Merges Firestore channels (controlled by Admin) with live Afrozstream channels.
 * - Admin controls: is_free (Free vs VIP), active (visibility), sort_order, and optional custom_stream / custom_img.
 * - Afrozstream controls: live stream, poster/icon, name, category, and channel additions/removals.
 */
export function mergeChannelsWithAfrozstream<
  T extends {
    id: string;
    name: string;
    url?: string;
    type?: string;
    img_url?: string | null;
    is_free?: boolean;
    active?: boolean;
    category?: string;
    sort_order?: number;
    drmClearKey?: string | null;
    drmKid?: string | null;
    drmKey?: string | null;
    kid?: string | null;
    key?: string | null;
    afro_id?: string;
    afroId?: string;
    custom_stream?: boolean;
    custom_img?: boolean;
  }
>(firestoreChannels: T[], afroChannels: AfrozstreamChannelItem[]): T[] {
  if (!afroChannels.length) {
    return firestoreChannels.filter((c) => c.active !== false);
  }

  const afroById = new Map(afroChannels.map((c) => [c.id, c]));
  const usedAfroIds = new Set<string>();
  const merged: T[] = [];

  for (const fsCh of firestoreChannels) {
    const explicitAfroId = fsCh.afro_id || fsCh.afroId;
    const matched =
      (explicitAfroId ? afroById.get(explicitAfroId) : null) ||
      findMatchingAfroChannel(fsCh.name, afroChannels);

    if (matched) {
      usedAfroIds.add(matched.id);
      if (fsCh.active === false) {
        continue;
      }
      const customStream = hasAdminCustomStreamUrl(fsCh);
      merged.push({
        ...fsCh,
        name: matched.name || fsCh.name,
        img_url: fsCh.custom_img && fsCh.img_url ? fsCh.img_url : matched.poster || fsCh.img_url || null,
        category: fsCh.category || matched.category || 'General',
        type: customStream ? fsCh.type || 'HLS' : 'DASH',
        afroId: matched.id,
      });
    } else if (!isLegacyAfrozstreamChannel(fsCh) && fsCh.active !== false) {
      merged.push(fsCh);
    }
  }

  let extraOrder =
    (merged.reduce((max, c) => Math.max(max, c.sort_order || 0), 0) || merged.length) + 1;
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
      active: true,
    } as T);
  }

  return merged;
}
