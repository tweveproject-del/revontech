import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { collection, query, where, getDocs, doc, getDoc, onSnapshot } from 'firebase/firestore';
import { ref, get } from 'firebase/database';
import { db, tweveDb } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/lib/i18n';
import {
  ArrowLeft,
  Crown,
  Loader2,
  Settings,
  Check,
} from 'lucide-react';
import Header from '@/components/Header';
import CastButton from '@/components/player/CastButton';
import QualitySelector, { QualityOption } from '@/components/player/QualitySelector';
import ChannelMeta from '@/components/player/ChannelMeta';
import RecommendedChannels from '@/components/player/RecommendedChannels';
import PlayerControls from '@/components/player/PlayerControls';
import LiveReactions from '@/components/player/LiveReactions';
import EPGGuide from '@/components/player/EPGGuide';
import { Play } from 'lucide-react';
import { buildStreamUrl } from '@/lib/streamUtils';
import { getCdnToken } from '@/lib/tokenService';

declare global {
  interface Window { shaka: any; Hls: any; }
}

interface Channel {
  id: string; name: string; type: string; url: string;
  kid: string | null; key: string | null; img_url: string | null;
  is_free: boolean;
  category?: string;
  description?: string;
  schedule?: string;
  drmClearKey?: string | null;
  drmKid?: string | null;
  drmKey?: string | null;
}

// === TweveStream DRM Helpers ===

function ensureHex(input: string): string {
  if (!input) return '';
  const cleaned = input.toString().trim().replace(/[\s\-"']/g, '');
  if (/^[0-9A-Fa-f]{32}$/.test(cleaned)) return cleaned.toLowerCase();
  if (/^[0-9A-Fa-f]{16}$/.test(cleaned)) return cleaned.toLowerCase();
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

function hexToBase64Url(hex: string): string {
  if (!hex || hex.length % 2 !== 0) return '';
  try {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) {
      bytes[i / 2] = parseInt(hex.substr(i, 2), 16);
    }
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  } catch {
    return '';
  }
}

function parseDrmKeys(channel: Channel): Record<string, string> {
  const keys: Record<string, string> = {};
  const registerKey = (rawKid: string, rawKey: string) => {
    const hexKid = ensureHex(rawKid);
    const hexKey = ensureHex(rawKey);
    if (hexKid && hexKey && hexKid.length === 32 && hexKey.length === 32) {
      // 1. Clean 32-hex string (no dashes, compatible with Shaka hex parser)
      keys[hexKid] = hexKey;
      // 2. 22-character Base64URL string (identical to Tweve Max W3C ClearKey JWK)
      const b64Kid = hexToBase64Url(hexKid);
      const b64Key = hexToBase64Url(hexKey);
      if (b64Kid && b64Key) {
        keys[b64Kid] = b64Key;
      }
    }
  };

  if (channel.kid && channel.key) {
    registerKey(channel.kid, channel.key);
    return keys;
  }
  if (channel.drmKid && channel.drmKey) {
    registerKey(channel.drmKid, channel.drmKey);
    return keys;
  }
  if (channel.drmClearKey) {
    try {
      const parsed = JSON.parse(channel.drmClearKey);
      if (parsed.keys && Array.isArray(parsed.keys)) {
        parsed.keys.forEach((k: any) => {
          if (k.kid && k.k) registerKey(k.kid, k.k);
        });
      } else {
        Object.entries(parsed).forEach(([k, v]) => {
          registerKey(k, v as string);
        });
      }
      if (Object.keys(keys).length > 0) return keys;
    } catch {}
    if (channel.drmClearKey.includes(':')) {
      const parts = channel.drmClearKey.split(':');
      if (parts.length >= 2) {
        registerKey(parts[0], parts[1]);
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
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [channel, setChannel] = useState<Channel | null>(null);
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(true);
  const [trialLeft, setTrialLeft] = useState(30);
  const [trialDone, setTrialDone] = useState(false);
  const [showPaywall, setShowPaywall] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [videoPaused, setVideoPaused] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const controlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shakaRef = useRef<any>(null);
  const hlsRef = useRef<any>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [isPremium, setIsPremium] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [audioTracks, setAudioTracks] = useState<any[]>([]);
  const [textTracks, setTextTracks] = useState<any[]>([]);
  const [currentAudio, setCurrentAudio] = useState<number>(-1);
  const [currentText, setCurrentText] = useState<number>(-1);
  const [qualityOptions, setQualityOptions] = useState<QualityOption[]>([]);
  const [currentQuality, setCurrentQuality] = useState<number>(-1); // -1 = Auto

  const tokenRef = useRef(token);
  tokenRef.current = token;
  const hasStartedPlaybackRef = useRef(false);

  // Real-time subscription listener
  useEffect(() => {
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
        snap.forEach(d => {
          const data = d.data() as Plan;
          if ((data as any).active !== false) fetchedPlans.push(data);
        });
        fetchedPlans.sort((a: any, b: any) => (a.sort_order || 0) - (b.sort_order || 0));
        setPlans(fetchedPlans);
      } catch (error) {
        console.error("Error fetching plans:", error);
      }
    };
    fetchPlans();
    return cleanup;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Reset playback start and trial state on channel ID switch
  useEffect(() => {
    hasStartedPlaybackRef.current = false;
    setTrialLeft(30);
    setTrialDone(false);
    setShowPaywall(false);
  }, [id]);

  useEffect(() => {
    if (!channel || !videoRef.current) return;
    if (showPaywall) return;
    if (!hasStartedPlaybackRef.current) {
      hasStartedPlaybackRef.current = true;
      startPlayback();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, token, showPaywall]);

  /**
   * Live-subscribe to the `tokens/global` Firestore doc. A Cloud Function
   * (`refreshCdnToken`) writes a fresh token every 2 minutes from the server,
   * so the browser no longer needs to fetch tweve.online directly — no CORS
   * headaches, no proxy fallbacks. When the doc changes, we update state.
   */
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'tokens', 'global'),
      (snap) => {
        if (!snap.exists()) return;
        const value = (snap.data()?.value || '').toString().trim();
        if (value && value.length >= 10) {
          setToken((prev) => (prev !== value ? value : prev));
        }
      },
      (err) => console.warn('tokens/global listener error:', err)
    );
    return () => unsub();
  }, []);

  // 30-second trial timer
  useEffect(() => {
    if (!channel) return;
    const isChannelFree = channel.is_free === true || (channel.is_free as any) === 'true';
    if (isPremium || showPaywall || isChannelFree) return;

    const timer = setInterval(() => {
      setTrialLeft(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          setTrialDone(true);
          setShowPaywall(true);
          if (videoRef.current) {
            videoRef.current.pause();
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, isPremium, showPaywall]);

  // Fullscreen change listener
  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  // Track video pause/play state to drive the center "play" overlay
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onPause = () => setVideoPaused(true);
    const onPlay = () => setVideoPaused(false);
    video.addEventListener('pause', onPause);
    video.addEventListener('play', onPlay);
    setVideoPaused(video.paused);
    return () => {
      video.removeEventListener('pause', onPause);
      video.removeEventListener('play', onPlay);
    };
  }, [channel]);

  /**
   * Auto-hide the top + bottom control bars after 3 seconds of inactivity.
   * Any mouse movement, tap, or focus event resets the timer.
   */
  const bumpControls = () => {
    setControlsVisible(true);
    if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    controlsTimerRef.current = setTimeout(() => {
      // Never hide while settings panel is open or paywall showing
      if (!showSettings && !showPaywall && !videoPaused) {
        setControlsVisible(false);
      }
    }, 3000);
  };

  useEffect(() => {
    bumpControls();
    return () => {
      if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Force controls visible whenever settings/paywall opens, or video is paused
  useEffect(() => {
    if (showSettings || showPaywall || videoPaused) {
      setControlsVisible(true);
      if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    } else {
      bumpControls();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showSettings, showPaywall, videoPaused]);

  const loadScripts = async () => {
    const promises: Promise<void>[] = [];
    if (!window.shaka) promises.push(loadScript('https://cdnjs.cloudflare.com/ajax/libs/shaka-player/4.7.11/shaka-player.compiled.js'));
    if (!window.Hls) promises.push(loadScript('https://cdn.jsdelivr.net/npm/hls.js@1.5.15/dist/hls.min.js'));
    await Promise.all(promises);
    if (window.shaka?.polyfill) {
      try {
        window.shaka.polyfill.installAll();
      } catch (err) {
        console.warn('shaka polyfill error:', err);
      }
    }
  };

  const loadScript = (src: string): Promise<void> => new Promise((resolve) => {
    const s = document.createElement('script'); s.src = src; s.onload = () => resolve(); s.onerror = () => resolve(); document.head.appendChild(s);
  });

  const fetchChannelAndToken = async () => {
    try {
      const [tokenResult, channelSnap] = await Promise.all([
        getCdnToken().catch((e) => {
          console.warn("getCdnToken error:", e);
          return { token: '', cdnHost: '' };
        }),
        getDoc(doc(db, 'channels', id!)).catch((e) => {
          console.error("Channel getDoc error:", e);
          return null;
        })
      ]);

      if (tokenResult?.token) {
        setToken(tokenResult.token.trim());
      }

      if (channelSnap && channelSnap.exists()) {
        setChannel({ id: channelSnap.id, ...channelSnap.data() } as Channel);
      } else {
        console.error("Channel not found!");
      }
    } catch (err) {
      console.error("Critical error in fetchChannelAndToken:", err);
    }
  };

  const cleanup = () => {
    hasStartedPlaybackRef.current = false;
    if (shakaRef.current) { try { shakaRef.current.destroy(); } catch {} shakaRef.current = null; }
    if (hlsRef.current) { try { hlsRef.current.destroy(); } catch {} hlsRef.current = null; }
    if (videoRef.current) { videoRef.current.src = ''; videoRef.current.load(); }
  };

  /** Extract unique video quality levels from Shaka variant tracks. */
  const extractShakaQualities = (player: any): QualityOption[] => {
    try {
      const tracks = player.getVariantTracks() || [];
      const unique = new Map<number, any>();
      tracks.forEach((t: any) => {
        const h = t.height || 0;
        if (h && !unique.has(h)) unique.set(h, t);
      });
      const sorted = Array.from(unique.keys()).sort((a, b) => b - a);
      const opts: QualityOption[] = [{ label: 'Auto', value: -1, isAuto: true }];
      sorted.forEach((h) => opts.push({ label: `${h}p`, value: h }));
      return opts;
    } catch {
      return [];
    }
  };

  /** Extract quality levels from Hls.js. */
  const extractHlsQualities = (hls: any): QualityOption[] => {
    try {
      const levels = hls.levels || [];
      const unique = new Map<number, number>();
      levels.forEach((lvl: any, idx: number) => {
        const h = lvl.height || 0;
        if (h && !unique.has(h)) unique.set(h, idx);
      });
      const sorted = Array.from(unique.entries()).sort((a, b) => b[0] - a[0]);
      const opts: QualityOption[] = [{ label: 'Auto', value: -1, isAuto: true }];
      sorted.forEach(([h]) => opts.push({ label: `${h}p`, value: h }));
      return opts;
    } catch {
      return [];
    }
  };

  const handleQualitySelect = (opt: QualityOption) => {
    setCurrentQuality(opt.value);
    setShowSettings(false);
    if (shakaRef.current) {
      try {
        if (opt.value === -1) {
          shakaRef.current.configure({ abr: { enabled: true } });
        } else {
          shakaRef.current.configure({ abr: { enabled: false } });
          const tracks = shakaRef.current.getVariantTracks() || [];
          const target = tracks.find((t: any) => t.height === opt.value);
          if (target) shakaRef.current.selectVariantTrack(target, true);
        }
      } catch (e) {
        console.warn('quality change failed', e);
      }
    } else if (hlsRef.current) {
      try {
        if (opt.value === -1) {
          hlsRef.current.currentLevel = -1;
        } else {
          const levels = hlsRef.current.levels || [];
          const idx = levels.findIndex((l: any) => l.height === opt.value);
          if (idx >= 0) hlsRef.current.currentLevel = idx;
        }
      } catch (e) {
        console.warn('hls quality change failed', e);
      }
    }
  };

  const startPlayback = async () => {
    if (!channel || !videoRef.current) return;
    cleanup();
    setLoading(true);
    setQualityOptions([]);
    setCurrentQuality(-1);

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
        const playerConfig: any = {
          streaming: {
            retryParameters: { maxAttempts: 5, baseDelay: 1000, backoffFactor: 1.5, fuzzFactor: 0.5 },
            bufferingGoal: 6,
            rebufferingGoal: 2,
            bufferBehind: 30,
            safeSeekOffset: 5,
            stallEnabled: true,
          },
          manifest: {
            retryParameters: { maxAttempts: 5, baseDelay: 500 },
            dash: {
              ignoreMinBufferTime: true,
              autoCorrectDrift: true,
            }
          },
        };

        if (Object.keys(clearKeys).length > 0) {
          playerConfig.drm = {
            clearKeys: clearKeys,
            preferredKeySystems: ['org.w3.clearkey'],
          };
          console.log('[Player] Configured ClearKey DRM keys:', Object.keys(clearKeys));
        }

        player.configure(playerConfig);

        player.addEventListener('error', (event: any) => {
          console.error('Shaka Player error:', event?.detail || event);
          setLoading(false);
        });
        player.addEventListener('variantchanged', () => {
          const tracks = player.getVariantTracks();
          setAudioTracks(tracks.filter((t: any, i: any, self: any) => self.findIndex((x: any) => x.language === t.language) === i));
        });

        const netEngine = player.getNetworkingEngine();
        if (netEngine) {
          netEngine.registerRequestFilter((_type: any, request: any) => {
            const currentToken = tokenRef.current;
            if (request && Array.isArray(request.uris)) {
              request.uris = request.uris.map((uri: string) => buildStreamUrl(uri, currentToken));
            }
          });
        }

        const dashUrl = buildStreamUrl(channel.url, token);

        video.addEventListener('playing', () => setLoading(false), { once: true });
        video.addEventListener('canplay', () => setLoading(false), { once: true });
        video.addEventListener('timeupdate', () => {
          if (video.currentTime > 0) setLoading(false);
        });
        video.addEventListener('error', () => {
          console.error('[Player] HTML5 video tag error:', video.error);
        });

        // Pre-mute to guarantee immediate frame rendering without autoplay policy blocking
        video.muted = true;

        await player.load(dashUrl);
        setAudioTracks(player.getVariantTracks().filter((t: any, i: any, self: any) => self.findIndex((x: any) => x.language === t.language) === i));
        setTextTracks(player.getTextTracks());
        setQualityOptions(extractShakaQualities(player));
        setLoading(false);

        try {
          await video.play();
        } catch (e) {
          console.warn('[Player] Play attempt warning:', e);
        }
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
            setQualityOptions(extractHlsQualities(hls));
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

          const playSource = buildStreamUrl(channel.url, token);
          hls.loadSource(playSource);
          hls.attachMedia(video);
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = buildStreamUrl(channel.url, token);
          video.load();
          video.play().catch(() => {});
          setLoading(false);
        } else {
          video.src = buildStreamUrl(channel.url, token);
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

  const toggleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch((err) => console.warn('fullscreen failed', err));
    } else {
      document.exitFullscreen?.();
    }
  };

  const isChannelFree = channel && (channel.is_free === true || (channel.is_free as any) === 'true');

  return (
    <div className="min-h-screen pb-20">
      {!isFullscreen && <Header />}

      <div className="max-w-6xl mx-auto">
        {/* Video container with controls overlay */}
        <div
          ref={containerRef}
          className={`relative bg-black overflow-hidden ${
            isFullscreen ? 'w-screen h-screen' : 'aspect-video md:rounded-b-2xl'
          }`}
        >
          {/* Top control bar */}
          <div
            className={`absolute top-0 left-0 right-0 flex items-center gap-2 px-3 md:px-4 py-3 bg-gradient-to-b from-black/85 via-black/40 to-transparent z-30 transition-opacity duration-300 ${
              controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            <button
              onClick={() => { cleanup(); navigate(-1); }}
              className="p-2 rounded-xl glass press tap-safe"
              aria-label={t('back')}
            >
              <ArrowLeft className="w-5 h-5 text-white" />
            </button>
            <span className="font-bold text-sm text-white truncate flex-1">
              {channel?.name || '...'}
            </span>

            <div className="flex items-center gap-1.5">
              <span className="flex items-center gap-1 bg-red-600 text-white text-[10px] font-black px-2 py-0.5 rounded-full animate-pulse">
                <span className="w-1.5 h-1.5 rounded-full bg-white inline-block" />
                {t('live')}
              </span>

              {!isPremium && !trialDone && channel && !isChannelFree && (
                <span className="text-xs font-bold text-yellow-400 bg-yellow-400/10 border border-yellow-400/30 px-2 py-0.5 rounded-full">
                  {trialLeft}s
                </span>
              )}

              {channel && <CastButton channel={channel} token={token} />}

              {channel && (
                <button
                  onClick={() => setShowSettings((v) => !v)}
                  className={`p-2 rounded-xl press tap-safe transition-all ${
                    showSettings
                      ? 'bg-primary text-white shadow-lg shadow-primary/20 scale-105'
                      : 'glass text-white'
                  }`}
                  aria-label={t('player_settings')}
                >
                  <Settings className="w-5 h-5" />
                </button>
              )}
            </div>
          </div>

          <video
            ref={videoRef}
            autoPlay
            playsInline
            crossOrigin="anonymous"
            onClick={() => {
              const v = videoRef.current;
              if (!v) return;
              if (v.muted) v.muted = false;
              if (v.paused) v.play().catch(() => {});
              else v.pause();
              bumpControls();
            }}
            onMouseMove={bumpControls}
            onTouchStart={bumpControls}
            className="w-full h-full object-contain cursor-pointer"
          />

          {/* Center Play overlay — shows when video is paused (excluding paywall / loading state) */}
          {videoPaused && !loading && !showPaywall && !showSettings && (
            <button
              type="button"
              onClick={() => {
                const v = videoRef.current;
                if (v) {
                  v.muted = false;
                  v.play().catch(() => {});
                }
                bumpControls();
              }}
              className="absolute inset-0 flex items-center justify-center bg-black/40 z-20 animate-fade-in"
              aria-label={t('play')}
            >
              <span className="w-20 h-20 rounded-full glass-strong flex items-center justify-center shadow-2xl">
                <Play className="w-10 h-10 text-white ml-1" />
              </span>
            </button>
          )}

          {/* Bottom control bar — custom play/pause/volume/fullscreen */}
          {channel && (
            <PlayerControls
              videoRef={videoRef}
              containerRef={containerRef}
              isFullscreen={isFullscreen}
              onToggleFullscreen={toggleFullscreen}
              visible={controlsVisible}
            />
          )}

          {/* Invisible layer that catches mouse move / touch to keep controls visible */}
          <div
            onMouseMove={bumpControls}
            onTouchStart={bumpControls}
            className="absolute inset-0 pointer-events-none"
          />

          {/* Settings overlay */}
          {showSettings && (
            <div className="absolute top-20 right-3 md:right-4 w-64 glass-strong rounded-2xl p-5 z-40 shadow-2xl animate-fade-in">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-xs font-black text-primary uppercase tracking-widest">
                  {t('player_settings')}
                </h3>
                <div className="w-2 h-2 rounded-full bg-primary animate-pulse" />
              </div>

              {qualityOptions.length > 0 && (
                <div className="mb-4">
                  <QualitySelector
                    options={qualityOptions}
                    current={currentQuality}
                    onSelect={handleQualitySelect}
                  />
                </div>
              )}

              {audioTracks.length > 0 ? (
                <div className="mb-4">
                  <p className="text-[10px] text-muted-foreground font-bold mb-2 uppercase">
                    {t('audio_language')}
                  </p>
                  <div className="space-y-1">
                    {audioTracks.map((t, i) => (
                      <button
                        key={i}
                        onClick={() => switchAudio(t, i)}
                        className={`flex items-center justify-between w-full p-2 rounded-lg text-xs font-bold press tap-safe transition-colors ${
                          currentAudio === i || (i === 0 && currentAudio === -1)
                            ? 'bg-primary/20 text-primary'
                            : 'hover:bg-white/5 text-white'
                        }`}
                      >
                        {t.name || t.language?.toUpperCase() || `Language ${i + 1}`}
                        {(currentAudio === i || (i === 0 && currentAudio === -1)) && (
                          <Check className="w-3.5 h-3.5" />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="mb-4">
                  <p className="text-[10px] text-muted-foreground font-bold mb-2 uppercase">
                    {t('audio_language')}
                  </p>
                  <div className="p-2 rounded-lg text-xs font-bold bg-primary/20 text-primary flex items-center justify-between">
                    {t('default_audio')}
                    <Check className="w-3.5 h-3.5" />
                  </div>
                </div>
              )}

              {textTracks.length > 0 && (
                <div>
                  <p className="text-[10px] text-muted-foreground font-bold mb-2 uppercase">
                    {t('subtitles')}
                  </p>
                  <div className="space-y-1">
                    <button
                      onClick={() => switchText(null, -1)}
                      className={`flex items-center justify-between w-full p-2 rounded-lg text-xs font-bold press tap-safe transition-colors ${
                        currentText === -1 ? 'bg-primary/20 text-primary' : 'hover:bg-white/5 text-white'
                      }`}
                    >
                      {t('off')}
                      {currentText === -1 && <Check className="w-3.5 h-3.5" />}
                    </button>
                    {textTracks.map((t, i) => (
                      <button
                        key={i}
                        onClick={() => switchText(t, i)}
                        className={`flex items-center justify-between w-full p-2 rounded-lg text-xs font-bold press tap-safe transition-colors ${
                          currentText === i ? 'bg-primary/20 text-primary' : 'hover:bg-white/5 text-white'
                        }`}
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
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-20">
              <Loader2 className="w-10 h-10 text-primary animate-spin opacity-80" />
            </div>
          )}

          {/* Paywall overlay — logic unchanged from before */}
          {showPaywall && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/95 z-40 px-6 animate-fade-in">
              <div className="w-full max-w-sm glass-strong rounded-2xl p-6 text-center border border-yellow-500/40">
                <div className="w-16 h-16 rounded-full bg-yellow-500/20 border-2 border-yellow-500 flex items-center justify-center mx-auto mb-4">
                  <Crown className="w-8 h-8 text-yellow-400" />
                </div>
                <h2 className="text-h2 text-white mb-2">{t('trial_ended_title')}</h2>
                <p className="text-muted-foreground text-sm mb-6">
                  {t('trial_ended_desc')}
                </p>
                <div className="space-y-2 mb-6">
                  {(plans.length > 0 ? plans : [
                    { name: 'Siku 1', amount: 1000, currency: 'TZS', plan_key: 'day' },
                    { name: 'Wiki 1', amount: 2500, currency: 'TZS', plan_key: 'week' },
                    { name: 'Wiki 2', amount: 5000, currency: 'TZS', plan_key: 'week2' },
                    { name: 'Mwezi 1', amount: 10000, currency: 'TZS', plan_key: 'month' },
                  ]).map((p) => (
                    <div
                      key={p.plan_key}
                      className="flex justify-between items-center bg-white/5 rounded-xl px-4 py-2.5 border border-white/10"
                    >
                      <span className="text-white font-bold text-sm">{p.name}</span>
                      <span className="text-yellow-400 font-black text-sm">
                        {p.amount.toLocaleString()} {p.currency}
                      </span>
                    </div>
                  ))}
                </div>
                {!user ? (
                  <button
                    onClick={() => navigate('/login')}
                    className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-black glow-primary mb-2 press tap-safe"
                  >
                    {t('signup_first')}
                  </button>
                ) : (
                  <button
                    onClick={() => navigate('/payment')}
                    className="w-full py-3 rounded-xl bg-yellow-500 text-black font-black mb-2 press tap-safe"
                  >
                    {t('pay_now')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowPaywall(false);
                    setTrialDone(false);
                    setTrialLeft(30);
                    if (videoRef.current && videoRef.current.paused) {
                      videoRef.current.play().catch(() => {});
                    } else if (!hasStartedPlaybackRef.current) {
                      hasStartedPlaybackRef.current = true;
                      startPlayback();
                    }
                  }}
                  className="w-full py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs transition-colors mb-2 press tap-safe"
                >
                  Jaribu Tena (Preview / Test)
                </button>
                <button
                  onClick={() => { cleanup(); navigate(-1); }}
                  className="w-full py-2 text-muted-foreground text-sm hover:text-white transition-colors press tap-safe"
                >
                  {t('back')}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Meta + Recommended (hidden while fullscreen) */}
        {!isFullscreen && channel && (
          <>
            <LiveReactions channelId={channel.id} showReactions={(channel as any).show_reactions !== false} />
            <ChannelMeta channel={channel} />
            <EPGGuide channelId={channel.id} channelName={channel.name} />
            <RecommendedChannels currentId={channel.id} category={channel.category} />
          </>
        )}
      </div>
    </div>
  );
}
