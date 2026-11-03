import { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import Header from '@/components/Header';
import {
  Play,
  X,
  Radio,
  Search,
  RefreshCw,
  Trophy,
  Crown,
  ArrowRight,
  AlertCircle,
  Loader2,
  CheckCircle2,
  Clock,
  Tv,
} from 'lucide-react';

export interface MatchStream {
  streamId: string;
  label: string;
  rawUrl: string;
  language?: string;
}

export interface Match {
  matchId: string;
  homeTeam: string;
  awayTeam?: string;
  homeLogo?: string;
  awayLogo?: string;
  leagueLogo?: string;
  sourceIcon?: string;
  competition: string;
  matchTime?: string;
  thumbnail?: string;
  status: 'live' | 'upcoming' | 'done';
  statusDetail?: string;
  fromFawa?: boolean;
  streams: MatchStream[];
  pages?: Array<{ chLabel: string; pageUrl: string }>;
  homeScore?: string | number;
  awayScore?: string | number;
  minute?: string;
}

const FAWA_SOURCE_URL = 'http://www.fawanews.sc/';
const CLOUD_FN_BASE = 'https://us-central1-revontech-6c62d.cloudfunctions.net';
const TRIAL_SECONDS = 30;
const LOCAL_CACHE_KEY = 'revon_live_matches_v3';

const ESPN_SCOREBOARD_URLS = [
  { sport: 'Soccer', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard' },
  { sport: 'NBA Basketball', url: 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard' },
  { sport: 'NHL Hockey', url: 'https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard' },
  { sport: 'NFL Football', url: 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard' },
];

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 4500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function decodeHtmlEntities(str: string): string {
  if (!str) return '';
  return str
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\uFFFD/g, '')
    .trim();
}

function normTeamName(name = ''): string {
  return name
    .toLowerCase()
    .replace(/\b(fc|cf|sc|ac|afc|club|united|city|real|sporting|deportivo|los angeles|la|ny|new york)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function teamsMatch(a = '', b = ''): boolean {
  if (!a || !b) return false;
  const al = a.toLowerCase().trim();
  const bl = b.toLowerCase().trim();
  if (al === bl || al.includes(bl) || bl.includes(al)) return true;
  const na = normTeamName(a)
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  const nb = normTeamName(b)
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  return na.some((w) => nb.includes(w));
}

function inferStatusFromTime(matchTime?: string): 'live' | 'upcoming' | 'done' {
  const m = (matchTime || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return 'live';
  const now = new Date();
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes() + 60;
  const currentMin = ((utcMinutes % 1440) + 1440) % 1440;
  const matchMin = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  let diff = currentMin - matchMin;
  if (diff < -720) diff += 1440;
  if (diff > 720) diff -= 1440;
  if (diff < -15) return 'upcoming';
  if (diff <= 150) return 'live';
  return 'done';
}

async function fetchEspnClientEvents() {
  const results = await Promise.allSettled(
    ESPN_SCOREBOARD_URLS.map(async (item) => {
      const r = await fetchWithTimeout(item.url, {}, 3500);
      const data = await r.json();
      return { sport: item.sport, data };
    })
  );
  const events: any[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled' && Array.isArray(r.value.data?.events)) {
      const defaultLeague = r.value.data?.leagues?.[0]?.name || r.value.sport;
      const defaultLogo = r.value.data?.leagues?.[0]?.logos?.[0]?.href || '';
      for (const ev of r.value.data.events) {
        const comp = ev.competitions?.[0];
        const home = comp?.competitors?.find((c: any) => c.homeAway === 'home');
        const away = comp?.competitors?.find((c: any) => c.homeAway === 'away');
        if (!home || !away) continue;
        const state = ev.status?.type?.state || 'pre';
        let matchTime = 'LIVE';
        if (ev.date) {
          const d = new Date(ev.date);
          if (!isNaN(d.getTime())) {
            matchTime = d.toTimeString().slice(0, 5);
          }
        }
        events.push({
          espnId: String(ev.id || ''),
          homeTeam: home.team?.displayName || home.team?.name || '',
          awayTeam: away.team?.displayName || away.team?.name || '',
          homeLogo: home.team?.logo || '',
          awayLogo: away.team?.logo || '',
          homeScore: state === 'pre' ? undefined : String(home.score ?? '0'),
          awayScore: state === 'pre' ? undefined : String(away.score ?? '0'),
          status: (state === 'in' ? 'live' : state === 'post' ? 'done' : 'upcoming') as
            | 'live'
            | 'upcoming'
            | 'done',
          statusDetail: ev.status?.type?.shortDetail || (state === 'post' ? 'FT' : matchTime),
          matchTime,
          competition: ev.league?.name || defaultLeague,
          leagueLogo: defaultLogo,
        });
      }
    }
  }
  return events;
}

function parseFawaHomepageHtml(html: string): Match[] {
  const itemRegex = /<div class="user-item[^"]*">([\s\S]*?)<\/div>\s*<\/div>\s*<\/div>/g;
  const matchMap = new Map<string, Match>();
  let m: RegExpExecArray | null;

  while ((m = itemRegex.exec(html)) !== null) {
    const block = m[1];
    const href = block.match(/href="([^"]+)"/)?.[1]?.trim() || '';
    const img = block.match(/<img\s+src="([^"]+)"/)?.[1]?.trim() || '';
    const rawName = decodeHtmlEntities(
      block.match(/<div class="user-item__name">([\s\S]*?)<\/div>/)?.[1]?.replace(/<[^>]+>/g, '') || ''
    );
    const rawPlaying = decodeHtmlEntities(
      block.match(/<div class="user-item__playing">([\s\S]*?)<\/div>/)?.[1]?.replace(/<[^>]+>/g, '') || ''
    );

    if (!href || !rawName || href === 'contact.html' || href === 'privacy_policy.html' || href === 'index.html') {
      continue;
    }

    const pageUrl = new URL(encodeURI(href), FAWA_SOURCE_URL).href;
    const thumbUrl = img ? new URL(encodeURI(img), FAWA_SOURCE_URL).href : undefined;

    const hasVs = /\s+vs\.?\s+/i.test(rawName);
    if (!rawPlaying && !hasVs) {
      continue;
    }

    let chLabel = 'HD';
    let cleanTitle = rawName;
    const chMatch = cleanTitle.match(/\s*[-—]+\s*(CH\s*\d+|Channel\s*\d+|Server\s*\d+|Table\s*\d+|\d+)\s*$/i);
    if (chMatch && chMatch.index !== undefined) {
      chLabel = chMatch[1].toUpperCase().replace(/\s+/g, ' ');
      cleanTitle = cleanTitle.slice(0, chMatch.index).trim();
    }

    cleanTitle = cleanTitle.replace(/^[A-Z0-9]{2,10}_+/i, '').trim();

    let homeTeam = cleanTitle;
    let awayTeam = '';
    const vsSplit = cleanTitle.split(/\s+vs\.?\s+/i);
    if (vsSplit.length >= 2) {
      homeTeam = vsSplit[0].trim();
      awayTeam = vsSplit.slice(1).join(' vs ').trim();
    }

    let competition = rawPlaying.replace(/--:--/g, '').trim() || 'Live Sports';
    let matchTime = 'LIVE';
    const timeMatch = rawPlaying.match(/\b(\d{1,2}:\d{2})\b/);
    if (timeMatch) {
      matchTime = timeMatch[1];
      competition = rawPlaying.replace(timeMatch[0], '').replace(/[-–—:]+$/, '').trim() || 'Live Sports';
    }

    const normKey = `${homeTeam.toLowerCase()}__${awayTeam.toLowerCase()}`;

    if (!matchMap.has(normKey)) {
      const inferredStatus = inferStatusFromTime(matchTime);
      matchMap.set(normKey, {
        matchId: normKey.replace(/[^a-z0-9_]/g, '_'),
        homeTeam,
        awayTeam: awayTeam || undefined,
        competition,
        matchTime,
        thumbnail: thumbUrl,
        sourceIcon: thumbUrl,
        status: inferredStatus,
        statusDetail: inferredStatus === 'done' ? 'FT' : matchTime,
        fromFawa: true,
        pages: [{ chLabel, pageUrl }],
        streams: [],
      });
    } else {
      const existing = matchMap.get(normKey)!;
      if (existing.pages && !existing.pages.some((p) => p.pageUrl === pageUrl)) {
        existing.pages.push({ chLabel, pageUrl });
      }
    }
  }

  return Array.from(matchMap.values());
}

function extractStreamsFromFawaMatchHtml(html: string, baseLabel = 'CH 1'): MatchStream[] {
  const urls: string[] = [];

  const arrMatch = html.match(/var\s+\w+\s*=\s*\[\s*(['"]https?:\/\/[\s\S]*?)\]/i);
  const s2Match = html.match(/var\s+S2\s*=\s*['"]([^'"]+)['"]/i);
  const s3Match = html.match(/var\s+S3\s*=\s*['"]([^'"]+)['"]/i);
  if (arrMatch && s2Match) {
    const s2 = s2Match[1];
    const s3 = s3Match ? s3Match[1] : '.m3u8';
    const strRegex = /['"](https?:\/\/[^'"]+)['"]/gi;
    let sm: RegExpExecArray | null;
    while ((sm = strRegex.exec(arrMatch[1])) !== null) {
      const u = sm[1] + s2 + s3;
      if (!urls.includes(u)) urls.push(u);
    }
  }

  const threeVarRegex =
    /var\s+\w+\s*=\s*['"](https?:\/\/[^'"]+)['"]\s*;\s*var\s+\w+\s*=\s*['"]([^'"]+)['"]\s*;\s*var\s+\w+\s*=\s*['"]([^'"]*\.m3u8[^'"]*)['"]/gi;
  let tm: RegExpExecArray | null;
  while ((tm = threeVarRegex.exec(html)) !== null) {
    const u = tm[1] + tm[2] + tm[3];
    if (!urls.includes(u)) urls.push(u);
  }

  const directRegex = /['"](https?:\/\/[^'"\s]+\.m3u8[^'"\s]*)['"]/gi;
  let dm: RegExpExecArray | null;
  while ((dm = directRegex.exec(html)) !== null) {
    if (!urls.includes(dm[1])) urls.push(dm[1]);
  }

  return urls.map((rawUrl, idx) => ({
    streamId: `${baseLabel.replace(/\s+/g, '_')}_${idx + 1}`,
    label: urls.length > 1 ? `${baseLabel} (${idx + 1})` : baseLabel,
    rawUrl,
  }));
}

// Race CORS proxies in parallel with a fast timeout so it never hangs
async function fetchUrlViaCorsFallback(targetUrl: string): Promise<string> {
  const proxies = [
    `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(targetUrl)}`,
    `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`,
  ];
  return Promise.any(
    proxies.map(async (p) => {
      const r = await fetchWithTimeout(p, {}, 4500);
      if (!r.ok) throw new Error('status ' + r.status);
      const text = await r.text();
      if (!text || text.length <= 100) throw new Error('empty');
      return text;
    })
  );
}

// Dynamic HLS script loader
function loadHls(): Promise<any> {
  if (typeof window !== 'undefined' && (window as any).Hls) {
    return Promise.resolve((window as any).Hls);
  }
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.15/dist/hls.min.js';
    s.async = true;
    s.onload = () => resolve((window as any).Hls);
    s.onerror = (e) => reject(e);
    document.head.appendChild(s);
  });
}

export default function LiveMatches() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const [matches, setMatches] = useState<Match[]>(() => {
    try {
      const raw = localStorage.getItem(LOCAL_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.matches) && parsed.matches.length > 0) {
          return parsed.matches;
        }
      }
    } catch {}
    return [];
  });
  const [loading, setLoading] = useState(() => matches.length === 0);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<'all' | 'live' | 'upcoming' | 'done'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCompetition, setSelectedCompetition] = useState<string>('All');

  // Subscription state
  const [isPremium, setIsPremium] = useState(false);

  // Player modal state
  const [activeMatch, setActiveMatch] = useState<Match | null>(null);
  const [selectedStream, setSelectedStream] = useState<MatchStream | null>(null);
  const [failedStreamIds, setFailedStreamIds] = useState<string[]>([]);
  const [streamLoading, setStreamLoading] = useState(false);
  const [streamOffline, setStreamOffline] = useState(false);
  const [trialTimeLeft, setTrialTimeLeft] = useState(TRIAL_SECONDS);
  const [showPaywall, setShowPaywall] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<any>(null);
  const streamTimeoutRef = useRef<any>(null);
  const trialIntervalRef = useRef<any>(null);

  // Listen for user subscription in Firestore
  useEffect(() => {
    if (!user || !db) {
      setIsPremium(false);
      return;
    }
    const q = query(
      collection(db, 'subscriptions'),
      where('user_id', '==', user.uid),
      where('status', '==', 'active')
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const hasValid = snap.docs.some((d) => {
          const data = d.data();
          if (!data.expires_at) return true;
          const exp =
            typeof data.expires_at?.toDate === 'function'
              ? data.expires_at.toDate()
              : new Date(data.expires_at);
          return exp.getTime() > Date.now();
        });
        setIsPremium(hasValid);
      },
      (err) => console.warn('LiveMatches sub listen error:', err)
    );
    return () => unsub();
  }, [user]);

  const resolveSinglePageStreams = async (pageUrl: string, chLabel: string): Promise<MatchStream[]> => {
    try {
      const r = await fetchWithTimeout(
        `/api/fawa-resolve?url=${encodeURIComponent(pageUrl)}&label=${encodeURIComponent(chLabel)}`,
        {},
        4500
      );
      const ct = r.headers.get('content-type') || '';
      if (r.ok && ct.includes('application/json')) {
        const data = await r.json();
        if (Array.isArray(data?.streams) && data.streams.length > 0) {
          return data.streams;
        }
      }
    } catch {}
    try {
      const phtml = await fetchUrlViaCorsFallback(pageUrl);
      return extractStreamsFromFawaMatchHtml(phtml, chLabel);
    } catch {
      return [];
    }
  };

  // Fetch live matches + scoreboard enrichment
  const fetchMatches = async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true);
    try {
      // 1. Try fast local/cloud API endpoint first (with 4.5s timeout)
      let loadedMatches: Match[] | null = null;

      try {
        const res = await fetchWithTimeout(`/api/fawa-matches${showSpinner ? '?refresh=1' : ''}`, {}, 4500);
        const ct = res.headers.get('content-type') || '';
        if (res.ok && ct.includes('application/json')) {
          const data = await res.json();
          if (Array.isArray(data?.matches) && data.matches.length > 0) {
            loadedMatches = data.matches;
          }
        }
      } catch {}

      // 2. Instant client-side parallel fallback (does NOT wait for individual stream sub-pages)
      if (!loadedMatches) {
        const [homeHtml, espnEvents] = await Promise.all([
          fetchUrlViaCorsFallback(FAWA_SOURCE_URL).catch(() => ''),
          fetchEspnClientEvents().catch(() => []),
        ]);
        const parsed: Match[] = homeHtml ? parseFawaHomepageHtml(homeHtml) : [];

        const matchedEspnIds = new Set<string>();
        for (const match of parsed) {
          const ev = espnEvents.find(
            (e) =>
              (teamsMatch(match.homeTeam, e.homeTeam) && teamsMatch(match.awayTeam || '', e.awayTeam)) ||
              (teamsMatch(match.homeTeam, e.awayTeam) && teamsMatch(match.awayTeam || '', e.homeTeam))
          );
          if (ev) {
            matchedEspnIds.add(ev.espnId);
            const reversed =
              teamsMatch(match.homeTeam, ev.awayTeam) && !teamsMatch(match.homeTeam, ev.homeTeam);
            match.homeLogo = reversed ? ev.awayLogo : ev.homeLogo;
            match.awayLogo = reversed ? ev.homeLogo : ev.awayLogo;
            match.homeScore = reversed ? ev.awayScore : ev.homeScore;
            match.awayScore = reversed ? ev.homeScore : ev.awayScore;
            match.status = ev.status;
            match.statusDetail = ev.statusDetail;
            match.leagueLogo = ev.leagueLogo;
          }
        }

        const extraMatches: Match[] = espnEvents
          .filter((ev) => !matchedEspnIds.has(ev.espnId))
          .slice(0, 36)
          .map((ev) => ({
            matchId: `m_${ev.espnId}`,
            homeTeam: ev.homeTeam,
            awayTeam: ev.awayTeam,
            homeLogo: ev.homeLogo,
            awayLogo: ev.awayLogo,
            homeScore: ev.homeScore,
            awayScore: ev.awayScore,
            competition: ev.competition,
            matchTime: ev.matchTime,
            thumbnail: ev.leagueLogo || ev.homeLogo,
            sourceIcon: ev.leagueLogo || ev.homeLogo,
            leagueLogo: ev.leagueLogo,
            status: ev.status,
            statusDetail: ev.statusDetail,
            fromFawa: false,
            streams: [],
          }));

        loadedMatches = [...parsed, ...extraMatches];
      }

      if (loadedMatches && loadedMatches.length > 0) {
        setMatches(loadedMatches);
        setLoading(false);
        try {
          localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify({ matches: loadedMatches }));
        } catch {}

        // Background-prefetch any unresolved match streams without blocking the UI
        const unresolved = loadedMatches.filter(
          (m) => m.fromFawa && (!m.streams || m.streams.length === 0) && m.pages && m.pages.length > 0
        );
        if (unresolved.length > 0) {
          Promise.allSettled(
            unresolved.map(async (m) => {
              if (!m.pages) return;
              const pageStreams = await Promise.all(
                m.pages.map((p) => resolveSinglePageStreams(p.pageUrl, p.chLabel))
              );
              const seen = new Set<string>();
              const combined = pageStreams.flat().filter((s) => {
                if (seen.has(s.rawUrl)) return false;
                seen.add(s.rawUrl);
                return true;
              });
              if (combined.length > 0) {
                setMatches((prev) =>
                  prev.map((item) =>
                    item.matchId === m.matchId ? { ...item, streams: combined } : item
                  )
                );
              }
            })
          );
        }
      }
    } catch {
      // Avoid logging raw URLs or source names
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchMatches();
    const interval = setInterval(() => fetchMatches(false), 30000);
    return () => clearInterval(interval);
  }, []);

  // Filter and search
  const competitions = useMemo(() => {
    const set = new Set<string>();
    matches.forEach((m) => {
      if (m.competition) set.add(m.competition.trim());
    });
    return ['All', ...Array.from(set)];
  }, [matches]);

  const liveCount = useMemo(() => matches.filter((m) => m.status === 'live').length, [matches]);
  const upcomingCount = useMemo(() => matches.filter((m) => m.status === 'upcoming').length, [matches]);
  const doneCount = useMemo(() => matches.filter((m) => m.status === 'done').length, [matches]);

  const filteredMatches = useMemo(() => {
    return matches.filter((m) => {
      if (activeTab === 'live' && m.status !== 'live') return false;
      if (activeTab === 'upcoming' && m.status !== 'upcoming') return false;
      if (activeTab === 'done' && m.status !== 'done') return false;

      if (selectedCompetition !== 'All' && m.competition !== selectedCompetition) {
        return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const home = m.homeTeam?.toLowerCase() || '';
        const away = m.awayTeam?.toLowerCase() || '';
        const comp = m.competition?.toLowerCase() || '';
        return home.includes(q) || away.includes(q) || comp.includes(q);
      }

      return true;
    });
  }, [matches, activeTab, selectedCompetition, searchQuery]);

  // Open match player (resolving pages on demand if streams aren't cached yet)
  const handlePlayMatch = async (match: Match) => {
    setActiveMatch(match);
    setFailedStreamIds([]);
    setStreamOffline(false);
    setTrialTimeLeft(TRIAL_SECONDS);

    if (!isPremium) {
      const trialDone = sessionStorage.getItem('revon_matches_trial_done') === 'true';
      if (trialDone) {
        setShowPaywall(true);
        setSelectedStream(null);
        return;
      }
    }

    setShowPaywall(false);
    if (match.streams && match.streams.length > 0) {
      setSelectedStream(match.streams[0]);
      return;
    }

    if (match.pages && match.pages.length > 0) {
      setStreamLoading(true);
      const pageStreams = await Promise.all(
        match.pages.map((p) => resolveSinglePageStreams(p.pageUrl, p.chLabel))
      );
      const seen = new Set<string>();
      const combined = pageStreams.flat().filter((s) => {
        if (seen.has(s.rawUrl)) return false;
        seen.add(s.rawUrl);
        return true;
      });
      if (combined.length > 0) {
        const updatedMatch = { ...match, streams: combined };
        setActiveMatch(updatedMatch);
        setMatches((prev) =>
          prev.map((item) => (item.matchId === match.matchId ? updatedMatch : item))
        );
        setSelectedStream(combined[0]);
        return;
      }
    }

    setSelectedStream(null);
    setStreamLoading(false);
    setStreamOffline(true);
  };

  const closePlayer = () => {
    destroyPlayer();
    if (trialIntervalRef.current) {
      clearInterval(trialIntervalRef.current);
      trialIntervalRef.current = null;
    }
    setActiveMatch(null);
    setSelectedStream(null);
    setFailedStreamIds([]);
    setShowPaywall(false);
    setStreamOffline(false);
  };

  const destroyPlayer = () => {
    if (streamTimeoutRef.current) {
      clearTimeout(streamTimeoutRef.current);
      streamTimeoutRef.current = null;
    }
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {}
      hlsRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.removeAttribute('src');
        videoRef.current.load();
      } catch {}
    }
  };

  // Trial countdown timer
  useEffect(() => {
    if (!activeMatch || !selectedStream || showPaywall || isPremium) {
      if (trialIntervalRef.current) {
        clearInterval(trialIntervalRef.current);
        trialIntervalRef.current = null;
      }
      return;
    }

    trialIntervalRef.current = setInterval(() => {
      setTrialTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(trialIntervalRef.current);
          trialIntervalRef.current = null;
          sessionStorage.setItem('revon_matches_trial_done', 'true');
          destroyPlayer();
          setShowPaywall(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      if (trialIntervalRef.current) {
        clearInterval(trialIntervalRef.current);
        trialIntervalRef.current = null;
      }
    };
  }, [activeMatch, selectedStream, showPaywall, isPremium]);

  // Fallback to next stream if current stream fails
  const handleStreamFailure = (failedStream: MatchStream) => {
    if (!activeMatch) return;
    setFailedStreamIds((prev) => {
      const nextFailed = prev.includes(failedStream.streamId)
        ? prev
        : [...prev, failedStream.streamId];
      const nextStream = activeMatch.streams.find((s) => !nextFailed.includes(s.streamId));
      if (nextStream) {
        setSelectedStream(nextStream);
      } else {
        setStreamOffline(true);
        setStreamLoading(false);
      }
      return nextFailed;
    });
  };

  // Resolve and play stream with anti-buffering HLS configuration
  useEffect(() => {
    if (!activeMatch || !selectedStream || showPaywall) return;

    let isCancelled = false;
    destroyPlayer();
    setStreamOffline(false);
    setStreamLoading(true);

    const startPlayback = async () => {
      try {
        const video = videoRef.current;
        if (!video) return;

        const Hls = await loadHls();
        if (isCancelled) return;

        const playCandidates = [
          `/api/fawa-stream?url=${encodeURIComponent(selectedStream.rawUrl)}`,
        ];
        if (selectedStream.rawUrl.startsWith('https://')) {
          playCandidates.push(selectedStream.rawUrl);
        }
        playCandidates.push(
          `${CLOUD_FN_BASE}/fawaStream?url=${encodeURIComponent(selectedStream.rawUrl)}`
        );

        let candidateIndex = 0;
        const playUrl = playCandidates[candidateIndex];

        if (Hls && Hls.isSupported()) {
          const hls = new Hls({
            lowLatencyMode: false,
            liveSyncDurationCount: 3,
            liveMaxLatencyDurationCount: 10,
            backBufferLength: 30,
            maxBufferLength: 60,
            maxMaxBufferLength: 120,
            maxBufferSize: 60 * 1000 * 1000,
            maxBufferHole: 0.5,
            highBufferWatchdogPeriod: 2,
            nudgeOffset: 0.2,
            nudgeMaxRetry: 10,
            enableWorker: true,
            manifestLoadingTimeOut: 15000,
            manifestLoadingMaxRetry: 4,
            manifestLoadingRetryDelay: 1000,
            levelLoadingTimeOut: 15000,
            levelLoadingMaxRetry: 4,
            levelLoadingRetryDelay: 1000,
            fragLoadingTimeOut: 20000,
            fragLoadingMaxRetry: 6,
            fragLoadingRetryDelay: 1000,
          });
          hlsRef.current = hls;
          hls.loadSource(playUrl);
          hls.attachMedia(video);

          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (isCancelled) return;
            video.play().catch(() => {});
          });

          let networkRetryCount = 0;
          hls.on(Hls.Events.ERROR, (_: any, data: any) => {
            if (isCancelled) return;
            if (data?.fatal) {
              if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
                networkRetryCount++;
                if (networkRetryCount <= 2) {
                  hls.startLoad();
                } else if (candidateIndex + 1 < playCandidates.length) {
                  candidateIndex++;
                  networkRetryCount = 0;
                  hls.loadSource(playCandidates[candidateIndex]);
                  hls.startLoad();
                } else {
                  handleStreamFailure(selectedStream);
                }
              } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
                hls.recoverMediaError();
              } else {
                handleStreamFailure(selectedStream);
              }
            }
          });
        } else {
          video.src = playUrl;
          video.play().catch(() => {});
        }

        streamTimeoutRef.current = setTimeout(() => {
          const v = videoRef.current;
          if (!v || v.readyState < 2 || v.paused) {
            handleStreamFailure(selectedStream);
          }
        }, 18000);
      } catch (err) {
        if (!isCancelled) {
          handleStreamFailure(selectedStream);
        }
      }
    };

    startPlayback();

    return () => {
      isCancelled = true;
    };
  }, [selectedStream, activeMatch, showPaywall]);

  return (
    <div className="min-h-screen bg-background pb-20">
      <Header />

      {/* Hero Header */}
      <div className="relative overflow-hidden bg-gradient-to-b from-slate-900/70 via-card/50 to-background border-b border-border/40 px-4 py-6">
        <div className="max-w-6xl mx-auto flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-red-500/10 border border-red-500/25 text-red-400 text-xs font-black tracking-wide">
                <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                {liveCount > 0 ? `${liveCount} LIVE SASA` : 'LIVE MATCHES'}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-blue-500/10 border border-blue-500/25 text-blue-400 text-xs font-bold">
                {upcomingCount} Zijazo
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-xs font-bold">
                {doneCount} Matokeo (FT)
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-foreground tracking-tight flex items-center gap-2">
              <Trophy className="w-7 h-7 text-amber-400" />
              Mechi Mbashara, Ratiba & Matokeo
            </h1>
            <p className="text-sm text-muted-foreground mt-1 max-w-xl">
              Tazama matangazo ya mechi mbashara (Live) bila kukwama, angalia mechi zijazo (Upcoming), na matokeo ya mechi zilizokwisha (Done / FT).
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => fetchMatches(true)}
              disabled={refreshing}
              className="flex items-center gap-2 px-3 py-2 rounded-xl bg-card border border-border/80 text-foreground text-xs font-bold hover:bg-muted/50 transition-colors press tap-safe"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-primary' : ''}`} />
              Onyesha Upya
            </button>
            <Link
              to="/payment"
              className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-black hover:bg-amber-500/30 transition-all press tap-safe"
            >
              <Crown className="w-3.5 h-3.5 text-amber-400" />
              VIP Pass
            </Link>
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-3 sm:px-4 py-4 space-y-4">
        {/* Search & Tabs Controls */}
        <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
          {/* Status Tabs (Shaded Subtle Pill Colors, No Emojis) */}
          <div className="flex items-center gap-1.5 p-1 bg-card/80 border border-border/60 rounded-xl overflow-x-auto scrollbar-none">
            <button
              onClick={() => setActiveTab('all')}
              className={`shrink-0 px-3.5 py-1.5 rounded-lg text-xs font-black transition-all ${
                activeTab === 'all'
                  ? 'bg-primary/20 text-primary border border-primary/40'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Zote ({matches.length})
            </button>
            <button
              onClick={() => setActiveTab('live')}
              className={`shrink-0 flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-black transition-all ${
                activeTab === 'live'
                  ? 'bg-red-500/20 text-red-400 border border-red-500/40'
                  : 'text-muted-foreground hover:text-red-400 hover:bg-red-500/10'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-pulse" />
              Live ({liveCount})
            </button>
            <button
              onClick={() => setActiveTab('upcoming')}
              className={`shrink-0 flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-black transition-all ${
                activeTab === 'upcoming'
                  ? 'bg-blue-500/20 text-blue-400 border border-blue-500/40'
                  : 'text-muted-foreground hover:text-blue-400 hover:bg-blue-500/10'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              Zijazo ({upcomingCount})
            </button>
            <button
              onClick={() => setActiveTab('done')}
              className={`shrink-0 flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-black transition-all ${
                activeTab === 'done'
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                  : 'text-muted-foreground hover:text-emerald-400 hover:bg-emerald-500/10'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Matokeo / Done ({doneCount})
            </button>
          </div>

          {/* Search Box */}
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tafuta mechi, timu, matokeo au ligi..."
              className="w-full bg-card/70 border border-border/60 rounded-xl pl-9 pr-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground hover:text-foreground"
              >
                ×
              </button>
            )}
          </div>
        </div>

        {/* Competition Badges Filter */}
        {competitions.length > 2 && (
          <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
            {competitions.map((comp) => {
              const isSelected = selectedCompetition === comp;
              return (
                <button
                  key={comp}
                  onClick={() => setSelectedCompetition(comp)}
                  className={`shrink-0 px-3 py-1 rounded-full text-[11px] font-bold transition-all ${
                    isSelected
                      ? 'bg-primary/20 text-primary border border-primary/40'
                      : 'bg-card/60 text-muted-foreground border border-border/40 hover:text-foreground'
                  }`}
                >
                  {comp}
                </button>
              );
            })}
          </div>
        )}

        {/* Matches View */}
        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="cyber-card rounded-2xl p-4 bg-card/60 border border-border/40 animate-pulse space-y-3"
              >
                <div className="flex justify-between items-center">
                  <div className="h-3 w-28 bg-muted rounded" />
                  <div className="h-3 w-16 bg-muted rounded" />
                </div>
                <div className="h-14 w-full bg-muted rounded-xl" />
                <div className="h-10 w-full bg-muted rounded-xl" />
              </div>
            ))}
          </div>
        ) : filteredMatches.length === 0 ? (
          <div className="p-12 text-center cyber-card rounded-2xl border border-border/40 bg-card/40 my-6">
            <Radio className="w-12 h-12 text-muted-foreground/30 mx-auto mb-3" />
            <h3 className="text-base font-black text-foreground">Hakuna Mechi</h3>
            <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">
              Hakuna mechi zilizopatikana kwenye kipengele hiki kwa sasa. Tafadhali chagua tab nyingine au bonyeza Onyesha Upya.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
            {filteredMatches.map((match) => {
              const isLive = match.status === 'live';
              const isDone = match.status === 'done';
              const hasScore = match.homeScore !== undefined && match.awayScore !== undefined;
              const hasStreams =
                (match.streams && match.streams.length > 0) ||
                (match.pages && match.pages.length > 0);
              const matchIcon = match.sourceIcon || match.thumbnail || match.leagueLogo;

              return (
                <div
                  key={match.matchId}
                  className="rounded-2xl p-4 bg-card/85 border border-border/60 hover:border-primary/40 transition-all flex flex-col justify-between shadow-lg shadow-black/20 relative group"
                >
                  {/* Top Bar: Shaded Status Badge & Competition with Source Icon */}
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-border/40">
                    <div className="flex items-center gap-2">
                      {isLive ? (
                        <span className="flex items-center gap-1.5 text-[10px] font-black text-red-400 bg-red-500/12 border border-red-500/25 px-2.5 py-0.5 rounded-full">
                          <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
                          LIVE {match.statusDetail && match.statusDetail !== 'LIVE' ? `• ${match.statusDetail}` : ''}
                        </span>
                      ) : isDone ? (
                        <span className="flex items-center gap-1 text-[10px] font-black text-emerald-400 bg-emerald-500/12 border border-emerald-500/25 px-2.5 py-0.5 rounded-full uppercase">
                          <CheckCircle2 className="w-3 h-3" />
                          DONE • {match.statusDetail || 'FT'}
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 text-[10px] font-black text-blue-400 bg-blue-500/12 border border-blue-500/25 px-2.5 py-0.5 rounded-full uppercase">
                          <Clock className="w-3 h-3" />
                          UPCOMING • {match.matchTime || match.statusDetail || 'SOON'}
                        </span>
                      )}

                      {match.fromFawa && (
                        <span className="flex items-center gap-1 text-[9px] font-black text-amber-400 bg-amber-500/12 border border-amber-500/25 px-2 py-0.5 rounded-full">
                          <Tv className="w-2.5 h-2.5" />
                          HD STREAM
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 min-w-0 max-w-[55%]">
                      {matchIcon && (
                        <img
                          src={matchIcon}
                          alt={match.competition}
                          className="w-5 h-5 rounded-full object-cover border border-border/60 shrink-0 bg-muted"
                          onError={(e) => {
                            (e.target as HTMLImageElement).style.display = 'none';
                          }}
                        />
                      )}
                      <span className="text-[11px] font-bold text-muted-foreground truncate">
                        {match.competition || 'Michezo'}
                      </span>
                    </div>
                  </div>

                  {/* Center Matchup & Scoreboard */}
                  <div className="my-3.5 flex items-center justify-between gap-2">
                    {/* Home Team */}
                    <div className="flex-1 flex flex-col items-center text-center min-w-0 px-1">
                      <div className="w-12 h-12 rounded-2xl bg-muted/60 border border-border/60 flex items-center justify-center p-1.5 mb-1.5 overflow-hidden">
                        {match.homeLogo || match.thumbnail ? (
                          <img
                            src={match.homeLogo || match.thumbnail}
                            alt={match.homeTeam}
                            className="w-full h-full object-contain rounded-xl"
                            onError={(e) => {
                              (e.target as HTMLImageElement).style.display = 'none';
                            }}
                          />
                        ) : (
                          <Trophy className="w-5 h-5 text-primary" />
                        )}
                      </div>
                      <h3 className="text-xs sm:text-sm font-black text-foreground leading-tight line-clamp-2">
                        {match.homeTeam}
                      </h3>
                    </div>

                    {/* Score / VS Box */}
                    <div className="shrink-0 flex flex-col items-center justify-center px-3 py-2 rounded-2xl bg-muted/40 border border-border/50 min-w-[92px]">
                      {hasScore ? (
                        <>
                          <div className="flex items-center gap-2 text-lg sm:text-xl font-black tracking-tight">
                            <span
                              className={
                                Number(match.homeScore) > Number(match.awayScore)
                                  ? 'text-emerald-400'
                                  : 'text-foreground'
                              }
                            >
                              {match.homeScore}
                            </span>
                            <span className="text-muted-foreground text-xs">:</span>
                            <span
                              className={
                                Number(match.awayScore) > Number(match.homeScore)
                                  ? 'text-emerald-400'
                                  : 'text-foreground'
                              }
                            >
                              {match.awayScore}
                            </span>
                          </div>
                          <span
                            className={`text-[10px] font-black uppercase mt-0.5 ${
                              isLive ? 'text-red-400' : 'text-emerald-400'
                            }`}
                          >
                            {match.statusDetail || (isDone ? 'FINAL / FT' : 'LIVE')}
                          </span>
                        </>
                      ) : match.awayTeam ? (
                        <>
                          <span className="text-xs font-black text-amber-400">VS</span>
                          <span className="text-[11px] font-bold text-primary mt-0.5">
                            {match.matchTime || 'LIVE'}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs font-black text-red-400">LIVE EVENT</span>
                      )}
                    </div>

                    {/* Away Team */}
                    {match.awayTeam ? (
                      <div className="flex-1 flex flex-col items-center text-center min-w-0 px-1">
                        <div className="w-12 h-12 rounded-2xl bg-muted/60 border border-border/60 flex items-center justify-center p-1.5 mb-1.5 overflow-hidden">
                          {match.awayLogo || match.thumbnail ? (
                            <img
                              src={match.awayLogo || match.thumbnail}
                              alt={match.awayTeam}
                              className="w-full h-full object-contain rounded-xl"
                              onError={(e) => {
                                (e.target as HTMLImageElement).style.display = 'none';
                              }}
                            />
                          ) : (
                            <Trophy className="w-5 h-5 text-cyan-400" />
                          )}
                        </div>
                        <h3 className="text-xs sm:text-sm font-black text-foreground leading-tight line-clamp-2">
                          {match.awayTeam}
                        </h3>
                      </div>
                    ) : null}
                  </div>

                  {/* Available Stream Labels */}
                  <div className="flex flex-wrap items-center justify-between gap-1.5 mb-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {match.streams && match.streams.length > 0 ? (
                        match.streams.slice(0, 5).map((s, idx) => (
                          <span
                            key={s.streamId || idx}
                            className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-primary/10 border border-primary/20 text-primary"
                          >
                            {s.label || `Server ${idx + 1}`}
                          </span>
                        ))
                      ) : match.pages && match.pages.length > 0 ? (
                        match.pages.slice(0, 5).map((p, idx) => (
                          <span
                            key={idx}
                            className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-primary/10 border border-primary/20 text-primary"
                          >
                            {p.chLabel || `CH ${idx + 1}`}
                          </span>
                        ))
                      ) : isDone ? (
                        <span className="text-[10px] text-emerald-400 font-bold">
                          Mechi Imekwisha • Matokeo Rasmi
                        </span>
                      ) : (
                        <span className="text-[10px] text-muted-foreground italic">
                          Stream itawekwa muda mfupi kabla ya mechi
                        </span>
                      )}
                    </div>
                    {match.matchTime && match.matchTime !== 'LIVE' && (
                      <span className="text-[10px] font-bold text-muted-foreground">
                        Saa: {match.matchTime}
                      </span>
                    )}
                  </div>

                  {/* Action Button */}
                  {hasStreams ? (
                    <button
                      onClick={() => handlePlayMatch(match)}
                      className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-primary/20 border border-primary/40 text-primary hover:bg-primary hover:text-primary-foreground font-black text-xs sm:text-sm transition-all press tap-safe"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      {isDone ? 'TAZAMA STREAM / REPLAY' : 'TAZAMA SASA (PLAY NOW)'}
                    </button>
                  ) : (
                    <div
                      className={`w-full flex items-center justify-center gap-2 py-2.5 rounded-xl font-black text-xs border ${
                        isDone
                          ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400'
                          : 'bg-muted/40 border-border/50 text-muted-foreground'
                      }`}
                    >
                      {isDone ? (
                        <>
                          <CheckCircle2 className="w-4 h-4" />
                          MATOKEO: {match.homeScore ?? 0} - {match.awayScore ?? 0} ({match.statusDetail || 'FT'})
                        </>
                      ) : (
                        <>
                          <Clock className="w-4 h-4" />
                          MECHI IJAYO • {match.matchTime || 'SOON'}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Built-in Fullscreen Match Video Modal */}
      {activeMatch && (
        <div
          className="fixed inset-0 z-[120] bg-black/95 flex flex-col justify-between backdrop-blur-md animate-fade-in"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Modal Header */}
          <div className="flex items-center justify-between px-4 py-3 bg-gradient-to-b from-black/90 to-transparent border-b border-white/10 z-20">
            <div className="flex items-center gap-2 min-w-0 pr-3">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
              <div className="truncate">
                <p className="text-xs sm:text-sm font-black text-white truncate">
                  {activeMatch.homeTeam} {activeMatch.awayTeam ? `vs ${activeMatch.awayTeam}` : ''}
                  {activeMatch.homeScore !== undefined && activeMatch.awayScore !== undefined
                    ? ` (${activeMatch.homeScore} - ${activeMatch.awayScore})`
                    : ''}
                </p>
                <p className="text-[10px] text-zinc-400 truncate">
                  {activeMatch.competition}
                  {activeMatch.statusDetail ? ` · ${activeMatch.statusDetail}` : ''}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {!isPremium && !showPaywall && selectedStream && (
                <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-yellow-500/20 border border-yellow-500/40 text-yellow-400">
                  Jaribio: {trialTimeLeft}s
                </span>
              )}
              {isPremium && (
                <span className="flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-400">
                  <Crown className="w-3 h-3" /> VIP ACTIVE
                </span>
              )}

              <button
                onClick={closePlayer}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors"
                aria-label="Funga"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Stream Selector Chips */}
          {activeMatch.streams && activeMatch.streams.length > 0 && (
            <div className="flex gap-2 overflow-x-auto px-4 py-2 bg-black/60 border-b border-white/5 z-20">
              {activeMatch.streams.map((s, idx) => {
                const isSelected = selectedStream?.streamId === s.streamId;
                const isFailed = failedStreamIds.includes(s.streamId);
                return (
                  <button
                    key={s.streamId || idx}
                    onClick={() => {
                      setFailedStreamIds((prev) => prev.filter((id) => id !== s.streamId));
                      setSelectedStream(s);
                    }}
                    className={`shrink-0 px-3 py-1 rounded-xl text-xs font-black transition-all ${
                      isSelected
                        ? 'bg-primary text-primary-foreground shadow-md'
                        : isFailed
                        ? 'bg-red-950/40 text-red-400 border border-red-500/30'
                        : 'bg-white/10 text-white hover:bg-white/20'
                    }`}
                  >
                    {s.label || `Server ${idx + 1}`}
                  </button>
                );
              })}
            </div>
          )}

          {/* Video Container Area */}
          <div className="relative flex-1 bg-black flex items-center justify-center overflow-hidden">
            <video
              ref={videoRef}
              controls
              autoPlay
              playsInline
              onPlaying={() => {
                setStreamLoading(false);
                if (streamTimeoutRef.current) {
                  clearTimeout(streamTimeoutRef.current);
                  streamTimeoutRef.current = null;
                }
              }}
              onWaiting={() => setStreamLoading(true)}
              onCanPlay={() => setStreamLoading(false)}
              className="w-full h-full object-contain max-h-[85vh]"
            />

            {streamLoading && !showPaywall && !streamOffline && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/75 z-10 pointer-events-none">
                <Loader2 className="w-10 h-10 text-primary animate-spin mb-3" />
                <p className="text-white text-xs font-bold">Inaunganisha server ya mechi...</p>
              </div>
            )}

            {streamOffline && !showPaywall && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 p-6 text-center z-10">
                <AlertCircle className="w-12 h-12 text-red-500 mb-3" />
                <h3 className="text-white font-black text-base mb-1">
                  Server ya Mechi Hii Imezimwa au Bado Haijaanza
                </h3>
                <p className="text-zinc-400 text-xs max-w-sm mb-4">
                  Jaribu kuchagua server nyingine hapo juu au rudi muda mfupi kabla ya mechi kuanza.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setFailedStreamIds([]);
                      setStreamOffline(false);
                      if (activeMatch.streams[0]) setSelectedStream({ ...activeMatch.streams[0] });
                    }}
                    className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-black hover:brightness-110"
                  >
                    Jaribu Tena
                  </button>
                  <button
                    onClick={closePlayer}
                    className="px-4 py-2 rounded-xl bg-white/10 text-white text-xs font-bold hover:bg-white/20"
                  >
                    Funga
                  </button>
                </div>
              </div>
            )}

            {showPaywall && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/95 p-4 z-30">
                <div className="w-full max-w-md p-6 rounded-2xl bg-gradient-to-b from-card via-card/95 to-black border border-yellow-500/40 text-center shadow-2xl space-y-4">
                  <div className="w-16 h-16 rounded-full bg-yellow-500/20 border-2 border-yellow-500 flex items-center justify-center mx-auto shadow-lg shadow-yellow-500/20">
                    <Crown className="w-8 h-8 text-yellow-400" />
                  </div>

                  <div>
                    <h2 className="text-xl font-black text-white">Muda wa Majaribio Umeisha</h2>
                    <p className="text-zinc-300 text-xs mt-1 leading-relaxed">
                      Ili kuendelea kutazama mechi zote za live na vituo bila kikomo, lipia kifurushi cha RevonTech TV.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-left">
                    <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                      <p className="text-[10px] text-zinc-400 font-bold uppercase">Siku 1</p>
                      <p className="text-sm font-black text-yellow-400 mt-0.5">TZS 1,000</p>
                    </div>
                    <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                      <p className="text-[10px] text-zinc-400 font-bold uppercase">Mwezi 1 (Popular)</p>
                      <p className="text-sm font-black text-yellow-400 mt-0.5">TZS 8,000</p>
                    </div>
                  </div>

                  <div className="space-y-2 pt-2">
                    <button
                      onClick={() => navigate('/payment')}
                      className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl bg-yellow-500 text-black font-black text-sm hover:bg-yellow-400 transition-all shadow-lg shadow-yellow-500/30"
                    >
                      LIPIA SASA
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      onClick={closePlayer}
                      className="w-full py-2.5 text-xs text-zinc-400 hover:text-white transition-colors"
                    >
                      Funga na Rudi Baadaye
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
