import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { collection, query, where, getDocs, doc, getDoc, onSnapshot } from 'firebase/firestore';
import { ref, get } from 'firebase/database';
import { db, tweveDb } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { X, Volume2, VolumeX, Crown, Loader2, Settings, Check } from 'lucide-react';

declare global {
  interface Window { shaka: any; Hls: any; }
}

interface Channel {
  id: string; name: string; type: string; url: string;
  kid: string | null; key: string | null; img_url: string | null;
  is_free: boolean;
  drmClearKey?: string | null;
  drmKid?: string | null;
  drmKey?: string | null;
}

// === TweveStream DRM Helpers (ported from UniversalPlayer.jsx) ===

/** Converts base64 or hex key material to lowercase hex (Shaka requires hex) */
function ensureHex(input: string): string {
  if (!input) return '';
  const cleaned = input.toString().trim().replace(/[\s\-"']/g, '');
  // Already valid hex (32 or 16 chars)?
  if (/^[0-9A-Fa-f]{32}$/.test(cleaned)) return cleaned.toLowerCase();
  if (/^[0-9A-Fa-f]{16}$/.test(cleaned)) return cleaned.toLowerCase();
  // Try base64 decode
  try {
    let b64 = cleaned.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) b64 += '=';
    const binary = atob(b64);
    let hex = '';
    for (let i = 0; i < binary.length; i++) {
      const h = binary.charCodeAt(i).toString(16);
      hex += h.length === 1 ? '0' + h : h;
    }
    return hex.toLowerCase();
  } catch {
    return cleaned.toLowerCase();
  }
}

/** Parses DRM keys from various formats into {kid: key} map for Shaka clearKeys */
function parseDrmKeys(channel: Channel): Record<string, string> {
  const keys: Record<string, string> = {};
  // Method 1: Direct kid + key fields
  if (channel.kid && channel.key) {
    keys[ensureHex(channel.kid)] = ensureHex(channel.key);
    return keys;
  }
  // Method 2: drmKid + drmKey fields (TweveStream format)
  if (channel.drmKid && channel.drmKey) {
    keys[ensureHex(channel.drmKid)] = ensureHex(channel.drmKey);
    return keys;
  }
  // Method 3: drmClearKey JSON string
  if (channel.drmClearKey) {
    try {
      const parsed = JSON.parse(channel.drmClearKey);
      if (parsed.keys && Array.isArray(parsed.keys)) {
        parsed.keys.forEach((k: any) => {
          if (k.kid && k.k) keys[ensureHex(k.kid)] = ensureHex(k.k);
        });
      } else {
        Object.entries(parsed).forEach(([k, v]) => {
          keys[ensureHex(k)] = ensureHex(v as string);
        });
      }
      if (Object.keys(keys).length > 0) return keys;
    } catch {}
    // Colon-separated format "kid:key"
    if (channel.drmClearKey.includes(':')) {
      const parts = channel.drmClearKey.split(':');
      if (parts.length >= 2) {
        keys[ensureHex(parts[0])] = ensureHex(parts[1]);
        return keys;
      }
    }
  }
  return keys;
}

interface Plan {
  name: string; plan_key: string; amount: number; currency: string;
}

export default function Player() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [channel, setChannel] = useState<Channel | null>(null);
  const [token, setToken] = useState('');
  const [muted, setMuted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [trialLeft, setTrialLeft] = useState(30);
  const [trialDone, setTrialDone] = useState(false);
  const [showPaywall, setShowPaywall] = useState(false);
  const shakaRef = useRef<any>(null);
  const hlsRef = useRef<any>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [isPremium, setIsPremium] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [audioTracks, setAudioTracks] = useState<any[]>([]);
  const [textTracks, setTextTracks] = useState<any[]>([]);
  const [currentAudio, setCurrentAudio] = useState<number>(-1);
  const [currentText, setCurrentText] = useState<number>(-1);

  useEffect(() => {
    // Real-time listener for subscriptions
    let unsubSubs: any = null;
    if (user) {
      const q = query(collection(db, 'subscriptions'), where('user_id', '==', user.uid));
      unsubSubs = onSnapshot(q, (snap) => {
        const hasActive = snap.docs.some(d => {
          const data = d.data();
          if (data.status !== 'active') return false;
          if (data.expires_at) {
            const expires = new Date(data.expires_at).getTime();
            if (expires < Date.now()) return false;
          }
          return true;
        });
        setIsPremium(hasActive);
        if (hasActive) {
          setShowPaywall(false);
          if (videoRef.current && videoRef.current.paused) {
             videoRef.current.play().catch(()=>{});
          }
        }
      });
    }
    return () => { if (unsubSubs) unsubSubs(); };
  }, [user]);

  useEffect(() => {
    loadScripts().then(fetchChannelAndToken);
    const fetchPlans = async () => {
      try {
        const q = query(collection(db, 'plans'));
        const snap = await getDocs(q);
        const fetchedPlans: Plan[] = [];
        snap.forEach(doc => {
          const data = doc.data() as Plan;
          if ((data as any).active !== false) {
            fetchedPlans.push(data);
          }
        });
        fetchedPlans.sort((a: any, b: any) => (a.sort_order || 0) - (b.sort_order || 0));
        setPlans(fetchedPlans);
      } catch (error) {
        console.error("Error fetching plans:", error);
      }
    };
    fetchPlans();
    return cleanup;
  }, [id]);

  useEffect(() => {
    if (!channel || !videoRef.current) return;
    if (!showPaywall) {
      startPlayback();
    }
  }, [channel, token]);

  /**
   * Auto-refresh the CDN token every 2.5 minutes from the official
   * tweve.online endpoint. Keeps token state fresh so the next playback
   * attempt always uses a valid token. Runs in the background regardless
   * of playback state.
   *
   * If the direct fetch fails (most commonly a CORS error because the
   * upstream API doesn't send Access-Control-Allow-Origin), it falls back
   * to a public CORS proxy. The proper long-term fix is for the upstream
   * API to send CORS headers itself.
   */
  useEffect(() => {
    const TOKEN_URL = 'https://www.tweve.online/api/cdn-token';
    const PROXY_PREFIX = 'https://corsproxy.io/?url=';
    const INTERVAL_MS = 2.5 * 60 * 1000; // 2.5 minutes

    const parseTokenResponse = (raw: string): string => {
      let value = '';
      try {
        const json = JSON.parse(raw);
        value = json.token || json.value || json.cdntoken || json.data || '';
      } catch {
        value = raw;
      }
      return (value || '').trim().replace(/^"|"$/g, '');
    };

    const tryFetch = async (url: string): Promise<string> => {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const value = parseTokenResponse(text);
      if (!value || value.length < 10) throw new Error('empty token');
      return value;
    };

    const fetchFromApi = async () => {
      let value = '';
      // 1) Direct request — works only if the API sends CORS headers
      try {
        value = await tryFetch(TOKEN_URL);
      } catch (e) {
        // 2) Fallback to a CORS proxy
        try {
          value = await tryFetch(PROXY_PREFIX + encodeURIComponent(TOKEN_URL));
        } catch (proxyErr) {
          console.warn('⚠️ Token auto-refresh failed (direct + proxy):', proxyErr);
          return;
        }
      }
      setToken(prev => {
        if (prev !== value) {
          console.log('🔁 Auto-refreshed CDN token');
        }
        return value;
      });
    };

    // Fetch immediately on mount, then on interval
    fetchFromApi();
    const intervalId = setInterval(fetchFromApi, INTERVAL_MS);

    return () => clearInterval(intervalId);
  }, []);

  // 30-second trial timer for non-premium, non-free users (session based)
  useEffect(() => {
    if (!channel) return;
    
    const isChannelFree = channel.is_free === true || channel.is_free === 'true';

    // If premium, paywall is up, or channel is free, do nothing.
    if (isPremium || showPaywall || isChannelFree) return;

    const timer = setInterval(() => {
      setTrialLeft(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          setTrialDone(true);
          setShowPaywall(true);
          cleanup(); // Forcefully destroy the player!
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [channel, isPremium, showPaywall]);

  const loadScripts = async () => {
    const promises: Promise<void>[] = [];
    if (!window.shaka) promises.push(loadScript('https://cdnjs.cloudflare.com/ajax/libs/shaka-player/4.7.11/shaka-player.compiled.js'));
    if (!window.Hls) promises.push(loadScript('https://cdn.jsdelivr.net/npm/hls.js@1.5.15/dist/hls.min.js'));
    await Promise.all(promises);
  };

  const loadScript = (src: string): Promise<void> => new Promise((resolve) => {
    const s = document.createElement('script'); s.src = src; s.onload = () => resolve(); s.onerror = () => resolve(); document.head.appendChild(s);
  });

  const fetchChannelAndToken = async () => {
    console.log("🎬 Fetching channel and token...");
    try {
      let tokenValue = '';
      
      // 1. Try local Firestore tokens collection FIRST (Admin Panel control)
      console.log("📂 Checking local Firestore 'tokens' collection...");
      try {
        const tokenSnap = await getDocs(collection(db, 'tokens'));
        if (!tokenSnap.empty) {
          const allTokens = tokenSnap.docs.map(d => ({ id: d.id, ...d.data() }));
          allTokens.sort((a: any, b: any) => {
            const ta = a.updated_at?.toDate ? a.updated_at.toDate().getTime() : (a.updated_at ? new Date(a.updated_at).getTime() : 0);
            const tb = b.updated_at?.toDate ? b.updated_at.toDate().getTime() : (b.updated_at ? new Date(b.updated_at).getTime() : 0);
            return tb - ta;
          });
          tokenValue = (allTokens[0] as any).value || '';
          if (tokenValue) console.log("✅ Token found in Firestore");
        }
      } catch (err) {
        console.error("❌ Error fetching from Firestore tokens:", err);
      }

      // 2. Fallback to TweveStream Realtime DB if local is empty
      if (!tokenValue && tweveDb) {
        console.log("📡 Falling back to TweveStream RTDB...");
        try {
          const rtdbSnap = await get(ref(tweveDb, 'tokens/global'));
          if (rtdbSnap.exists()) {
            const data = rtdbSnap.val();
            tokenValue = data?.value || '';
            if (tokenValue) console.log("✅ Token found in RTDB");
          }
        } catch (err) {
          console.error("❌ Error fetching from RTDB:", err);
        }
      }

      // 3. Final Hardcoded Fallback (the one you just provided)
      if (!tokenValue) {
        console.log("🛠️ Using provided fallback token...");
        tokenValue = "eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzUxMiJ9.eyJleHAiOjE3Nzc4NDUwMjgsInNpcCI6IjMuMTcyLjUuNDcifQ.snuae7n7AChoZmOaWPh-Pd4RdyC40ZGkbyXi5rmyu1smaFnKHwSaAC4jx_dWPx-06Ed8wEwe7CqvoukqgV_NmA";
      }

      const trimmedToken = tokenValue.trim();
      setToken(trimmedToken);
      console.log("🎫 Final Token Set:", trimmedToken ? "YES" : "NO (EMPTY)");

      console.log(`📺 Fetching channel details for ID: ${id}`);
      const channelSnap = await getDoc(doc(db, 'channels', id!));
      if (channelSnap.exists()) {
        const chData = { id: channelSnap.id, ...channelSnap.data() } as Channel;
        setChannel(chData);
        console.log("📺 Channel Loaded:", chData.name);
      } else {
        console.error("❌ Channel not found in Firestore!");
      }
    } catch (err) {
      console.error("❌ Critical error in fetchChannelAndToken:", err);
    }
  };

  const cleanup = () => {
    if (shakaRef.current) { try { shakaRef.current.destroy(); } catch {} shakaRef.current = null; }
    if (hlsRef.current) { try { hlsRef.current.destroy(); } catch {} hlsRef.current = null; }
    if (videoRef.current) { videoRef.current.src = ''; videoRef.current.load(); }
  };

  const startPlayback = async () => {
    if (!channel || !videoRef.current) return;
    cleanup();
    setLoading(true);

    const video = videoRef.current;

    try {
      const isDash = channel.type === 'dash' || channel.type === 'mpd' || channel.url.includes('.mpd');

      if (isDash) {
        let attempts = 0;
        while (!window.shaka && attempts < 20) {
          await new Promise(r => setTimeout(r, 200));
          attempts++;
        }
        if (!window.shaka) {
          video.src = channel.url;
          video.play().catch(() => {});
          setLoading(false);
          return;
        }

        window.shaka.polyfill.installAll();
        const player = new window.shaka.Player(video);
        shakaRef.current = player;
        const clearKeys = parseDrmKeys(channel);
        if (Object.keys(clearKeys).length > 0) {
          player.configure({ drm: { clearKeys: clearKeys } });
        }
        player.configure({
          streaming: {
            retryParameters: { maxAttempts: 5, baseDelay: 1000, backoffFactor: 1.5, fuzzFactor: 0.5 },
            bufferingGoal: 10,
            rebufferingGoal: 2,
          },
          manifest: { retryParameters: { maxAttempts: 5, baseDelay: 500 } },
        });

        player.addEventListener('error', () => {});
        
        player.addEventListener('variantchanged', () => {
            const tracks = player.getVariantTracks();
            setAudioTracks(tracks.filter((t: any, i: any, self: any) => self.findIndex((x: any) => x.language === t.language) === i));
        });

        const dashUrl = token
          ? `${channel.url}${channel.url.includes('?') ? '&' : '?'}cdntoken=${token}`
          : channel.url;

        await player.load(dashUrl);
        setAudioTracks(player.getVariantTracks().filter((t: any, i: any, self: any) => self.findIndex((x: any) => x.language === t.language) === i));
        setTextTracks(player.getTextTracks());
        video.play().catch(() => {});

      } else {
        let hlsAttempts = 0;
        while (!window.Hls && hlsAttempts < 20) {
          await new Promise(r => setTimeout(r, 200));
          hlsAttempts++;
        }

        if (window.Hls && window.Hls.isSupported()) {
          const hls = new window.Hls({
            enableWorker: true,
            lowLatencyMode: false,
            liveSyncDurationCount: 3,
            liveMaxLatencyDurationCount: 10,
            backBufferLength: 60,
            maxBufferLength: 30,
            maxBufferSize: 60 * 1000 * 1000,
            maxLoadingDelay: 8,
            fragLoadingTimeOut: 20000,
            manifestLoadingTimeOut: 20000,
            levelLoadingTimeOut: 20000,
            fragLoadingMaxRetry: 6,
            manifestLoadingMaxRetry: 6,
            levelLoadingMaxRetry: 6,
            fragLoadingRetryDelay: 1000,
            xhrSetup: (xhr: XMLHttpRequest) => { xhr.withCredentials = false; },
          });
          hlsRef.current = hls;

          hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
            setLoading(false);
            setAudioTracks(hls.audioTracks);
            setTextTracks(hls.subtitleTracks);
            video.play().catch(() => {});
          });

          hls.on(window.Hls.Events.ERROR, (_: any, data: any) => {
            if (data.fatal) {
              switch (data.type) {
                case window.Hls.ErrorTypes.NETWORK_ERROR:
                  setTimeout(() => hls.startLoad(), 1000);
                  break;
                case window.Hls.ErrorTypes.MEDIA_ERROR:
                  hls.recoverMediaError();
                  break;
                default:
                  hls.destroy();
                  setTimeout(() => startPlayback(), 3000);
                  break;
              }
            }
          });

          hls.loadSource(channel.url);
          hls.attachMedia(video);
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = channel.url;
          video.load();
          video.play().catch(() => {});
          setLoading(false);
        } else {
          video.src = channel.url;
          video.load();
          video.play().catch(() => {});
          setLoading(false);
        }
        return;
      }
    } catch (err) {
      console.error("Playback error:", err);
    }
    setLoading(false);
  };

  const switchAudio = (track: any, index: number) => {
    if (shakaRef.current) {
      shakaRef.current.selectVariantTrack(track, true);
      setCurrentAudio(index);
    } else if (hlsRef.current) {
      hlsRef.current.audioTrack = index;
      setCurrentAudio(index);
    }
    setShowSettings(false);
  };

  const switchText = (track: any, index: number) => {
    if (shakaRef.current) {
      if (index === -1) {
        shakaRef.current.setTextTrackVisibility(false);
      } else {
        shakaRef.current.setTextTrackVisibility(true);
        shakaRef.current.selectTextTrack(track);
      }
      setCurrentText(index);
    } else if (hlsRef.current) {
      hlsRef.current.subtitleTrack = index;
      setCurrentText(index);
    }
    setShowSettings(false);
  };

  return (
    <div className="fixed inset-0 bg-black z-50 flex flex-col overflow-hidden">
      {/* Absolute Header to ensure it stays on top */}
      <div className="absolute top-0 left-0 right-0 flex items-center gap-3 px-4 py-4 bg-gradient-to-b from-black/90 to-transparent z-[100] transition-opacity duration-300">
        <button onClick={() => { cleanup(); navigate(-1); }} className="p-2 rounded-xl bg-primary/20 hover:bg-primary/40 backdrop-blur-md border border-primary/20 transition-colors">
          <X className="w-5 h-5 text-primary" />
        </button>
        <span className="font-bold text-sm text-white truncate flex-1">
          {channel?.name || '...'}
        </span>
        
        <div className="flex items-center gap-2">
          {/* Language / Settings Button - Always show if video is loaded */}
          {channel && (
            <button
              onClick={() => setShowSettings(!showSettings)}
              className={`p-2 rounded-xl backdrop-blur-md border transition-all ${showSettings ? 'bg-primary text-white border-primary shadow-lg shadow-primary/20 scale-110' : 'bg-white/10 text-white border-white/10 hover:bg-white/20'}`}
            >
              <Settings className="w-5 h-5" />
            </button>
          )}

          <span className="flex items-center gap-1 bg-red-600 text-white text-[10px] font-black px-2 py-0.5 rounded-full animate-pulse">
            <span className="w-1.5 h-1.5 rounded-full bg-white inline-block" />
            LIVE
          </span>
          
          {!isPremium && !trialDone && channel && channel.is_free !== true && channel.is_free !== 'true' && (
            <span className="text-xs font-bold text-yellow-400 bg-yellow-400/10 border border-yellow-400/30 px-2 py-0.5 rounded-full">
              {trialLeft}s
            </span>
          )}

          <button
            onClick={() => {
              if (videoRef.current) { videoRef.current.muted = !videoRef.current.muted; setMuted(!muted); }
            }}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20"
          >
            {muted ? <VolumeX className="w-4 h-4 text-white" /> : <Volume2 className="w-4 h-4 text-white" />}
          </button>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center bg-black relative">
        <video
          ref={videoRef}
          controls
          autoPlay
          playsInline
          crossOrigin="anonymous"
          className="w-full h-full max-h-full object-contain"
        />

        {/* Settings Overlay Menu */}
        {showSettings && (
          <div className="absolute top-20 right-4 w-64 bg-black/95 backdrop-blur-xl border border-white/20 rounded-3xl p-5 z-[110] shadow-2xl animate-in fade-in zoom-in slide-in-from-top-4 duration-300">
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-xs font-black text-primary uppercase tracking-widest">Player Settings</h3>
              <div className="w-2 h-2 rounded-full bg-primary animate-pulse" />
            </div>
            
            {audioTracks.length > 0 ? (
              <div className="mb-4">
                <p className="text-[10px] text-muted-foreground font-bold mb-2 uppercase">Audio Language</p>
                <div className="space-y-1">
                  {audioTracks.map((t, i) => (
                    <button
                      key={i}
                      onClick={() => switchAudio(t, i)}
                      className={`flex items-center justify-between w-full p-2 rounded-lg text-xs font-bold transition-colors ${currentAudio === i || (i === 0 && currentAudio === -1) ? 'bg-primary/20 text-primary' : 'hover:bg-white/5 text-white'}`}
                    >
                      {t.name || t.language?.toUpperCase() || `Language ${i + 1}`}
                      {(currentAudio === i || (i === 0 && currentAudio === -1)) && <Check className="w-3.5 h-3.5" />}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mb-4">
                <p className="text-[10px] text-muted-foreground font-bold mb-2 uppercase">Audio Language</p>
                <div className="p-2 rounded-lg text-xs font-bold bg-primary/20 text-primary flex items-center justify-between">
                  DEFAULT AUDIO
                  <Check className="w-3.5 h-3.5" />
                </div>
              </div>
            )}

            {textTracks.length > 0 && (
              <div>
                <p className="text-[10px] text-muted-foreground font-bold mb-2 uppercase">Subtitles</p>
                <div className="space-y-1">
                  <button
                    onClick={() => switchText(null, -1)}
                    className={`flex items-center justify-between w-full p-2 rounded-lg text-xs font-bold transition-colors ${currentText === -1 ? 'bg-primary/20 text-primary' : 'hover:bg-white/5 text-white'}`}
                  >
                    OFF
                    {currentText === -1 && <Check className="w-3.5 h-3.5" />}
                  </button>
                  {textTracks.map((t, i) => (
                    <button
                      key={i}
                      onClick={() => switchText(t, i)}
                      className={`flex items-center justify-between w-full p-2 rounded-lg text-xs font-bold transition-colors ${currentText === i ? 'bg-primary/20 text-primary' : 'hover:bg-white/5 text-white'}`}
                    >
                      {t.language?.toUpperCase() || `Sub ${i + 1}`}
                      {currentText === i && <Check className="w-3.5 h-3.5" />}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {loading && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <Loader2 className="w-10 h-10 text-primary animate-spin opacity-80" />
          </div>
        )}

        {showPaywall && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/95 z-30 px-6">
            <div className="w-full max-w-sm cyber-card rounded-2xl p-6 text-center border border-yellow-500/40">
              <div className="w-16 h-16 rounded-full bg-yellow-500/20 border-2 border-yellow-500 flex items-center justify-center mx-auto mb-4">
                <Crown className="w-8 h-8 text-yellow-400" />
              </div>
              <h2 className="text-xl font-black text-white mb-2">Muda wa Majaribio Umeisha</h2>
              <p className="text-muted-foreground text-sm mb-6">Kituo hiki ni cha kulipia. Jiunge sasa ili upate access ya vipindi vyote vya kimataifa bila kikomo.</p>
              <div className="space-y-2 mb-6">
                {(plans.length > 0 ? plans : [
                  { name: 'Siku 1', amount: 1000, currency: 'TZS', plan_key: 'day' },
                  { name: 'Wiki 1', amount: 2500, currency: 'TZS', plan_key: 'week' },
                  { name: 'Wiki 2', amount: 5000, currency: 'TZS', plan_key: 'week2' },
                  { name: 'Mwezi 1', amount: 10000, currency: 'TZS', plan_key: 'month' },
                ]).map((p) => (
                  <div key={p.plan_key} className="flex justify-between items-center bg-white/5 rounded-xl px-4 py-2.5 border border-white/10">
                    <span className="text-white font-bold text-sm">{p.name}</span>
                    <span className="text-yellow-400 font-black text-sm">{p.amount.toLocaleString()} {p.currency}</span>
                  </div>
                ))}
              </div>
              {!user ? (
                <button onClick={() => navigate('/login')} className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-black glow-cyan mb-2">
                  Jisajili / Ingia Kwanza
                </button>
              ) : (
                <button onClick={() => navigate('/payment')} className="w-full py-3 rounded-xl bg-yellow-500 text-black font-black mb-2">
                  LIPIA SASA
                </button>
              )}
              <button onClick={() => { cleanup(); navigate(-1); }} className="w-full py-2 text-muted-foreground text-sm hover:text-white transition-colors">
                Rudi Nyuma
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
