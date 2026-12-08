import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { collection, query, where, getDocs, doc, getDoc, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/lib/i18n';
import {
  ArrowLeft,
  Loader2,
} from 'lucide-react';
import Header from '@/components/Header';
import CastButton from '@/components/player/CastButton';
import ChannelMeta from '@/components/player/ChannelMeta';
import RecommendedChannels from '@/components/player/RecommendedChannels';
import LiveReactions from '@/components/player/LiveReactions';
import UniversalPlayer from '@/components/player/UniversalPlayer';
import { getCdnToken, matchAfrozstreamChannelId } from '@/lib/tokenService';
import {
  fetchLiveAfrozstreamChannels,
  findMatchingAfroChannel,
  hasAdminCustomStreamUrl,
  isDefaultFreeAfroChannel,
} from '@/lib/afrozstreamSync';

interface Channel {
  id: string;
  name: string;
  type: string;
  url: string;
  kid: string | null;
  key: string | null;
  img_url: string | null;
  is_free: boolean;
  category?: string;
  description?: string;
  schedule?: string;
  drmClearKey?: string | null;
  drmKid?: string | null;
  drmKey?: string | null;
}

interface Plan {
  name: string;
  plan_key: string;
  amount: number;
  currency: string;
}

export default function Player() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const [channel, setChannel] = useState<Channel | null>(null);
  const [resolvedAfroIdState, setResolvedAfroIdState] = useState<string | null>(null);
  const [afroStream, setAfroStream] = useState<{ mpdUrl: string; drmUrl: string; afroId: string } | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const [isPremium, setIsPremium] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [, setPlans] = useState<Plan[]>([]);

  // Check user subscription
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
      });
    }
    return () => { if (unsubSubs) unsubSubs(); };
  }, [user]);

  // Load channel & plans on id change
  useEffect(() => {
    let cancelled = false;
    setChannel(null);
    setResolvedAfroIdState(null);
    setAfroStream(null);
    setStreamError(null);

    const fetchChannelAndToken = async () => {
      try {
        const channelId = id || '';
        const isAfroVirtual = channelId.startsWith('afro_');

        const [tokenResult, channelSnap, afroChannels] = await Promise.all([
          getCdnToken().catch((e) => {
            console.warn("getCdnToken error:", e);
            return { token: '', cdnHost: '' };
          }),
          isAfroVirtual
            ? Promise.resolve(null)
            : getDoc(doc(db, 'channels', channelId)).catch((e) => {
                console.error("Channel getDoc error:", e);
                return null;
              }),
          fetchLiveAfrozstreamChannels(),
        ]);

        if (cancelled) return;

        if (tokenResult?.token) {
          setToken(tokenResult.token.trim());
        }

        let resolvedChannel: Channel | null = null;
        let resolvedAfroId: string | null = null;

        if (isAfroVirtual) {
          resolvedAfroId = channelId.slice('afro_'.length);
          const afroMatch = afroChannels.find((c) => c.id === resolvedAfroId);
          resolvedChannel = {
            id: channelId,
            name: afroMatch?.name || resolvedAfroId,
            type: 'DASH',
            url: '',
            kid: null,
            key: null,
            img_url: afroMatch?.poster || null,
            is_free: isDefaultFreeAfroChannel({ id: resolvedAfroId, name: afroMatch?.name }),
            category: afroMatch?.category || 'General',
          };
        } else if (channelSnap && channelSnap.exists()) {
          const fsData = { id: channelSnap.id, ...channelSnap.data() } as Channel & {
            afro_id?: string;
            custom_stream?: boolean;
            custom_img?: boolean;
          };
          if (!hasAdminCustomStreamUrl(fsData)) {
            const explicitAfroId = fsData.afro_id;
            const afroMatch =
              (explicitAfroId ? afroChannels.find((c) => c.id === explicitAfroId) : null) ||
              findMatchingAfroChannel(fsData.name, afroChannels);
            if (afroMatch) {
              resolvedAfroId = afroMatch.id;
              fsData.img_url =
                fsData.custom_img && fsData.img_url
                  ? fsData.img_url
                  : afroMatch.poster || fsData.img_url || null;
              fsData.name = afroMatch.name || fsData.name;
            } else {
              resolvedAfroId = explicitAfroId || matchAfrozstreamChannelId(fsData.name);
            }
          }
          resolvedChannel = fsData;
        } else {
          console.error("Channel not found!");
        }

        if (resolvedChannel && !cancelled) {
          setChannel(resolvedChannel);
          setResolvedAfroIdState(resolvedAfroId);
        }

        if (resolvedAfroId && !cancelled) {
          try {
            const res = await fetch('/api/afrozstream/stream', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ch: resolvedAfroId }),
              cache: 'no-store',
            });
            const data = await res.json().catch(() => null);
            if (!cancelled) {
              if (res.ok && data?.mpdUrl && data?.drmUrl) {
                setAfroStream({
                  mpdUrl: data.mpdUrl,
                  drmUrl: data.drmUrl,
                  afroId: resolvedAfroId,
                });
              } else if (isAfroVirtual || !hasAdminCustomStreamUrl(resolvedChannel || {})) {
                setStreamError(data?.error || 'Channel stream is temporarily unavailable.');
              }
            }
          } catch {
            if (!cancelled && (isAfroVirtual || !hasAdminCustomStreamUrl(resolvedChannel || {}))) {
              setStreamError('Failed to connect to Afrozstream.');
            }
          }
        }
      } catch (err) {
        console.error("Critical error in fetchChannelAndToken:", err);
      }
    };

    fetchChannelAndToken();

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
    return () => { cancelled = true; };
  }, [id]);

  // Live-subscribe to tokens/global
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

  // Fullscreen change listener
  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  const isChannelFree = channel && (channel.is_free === true || (channel.is_free as any) === 'true');

  return (
    <div className="min-h-screen pb-20">
      {!isFullscreen && <Header />}

      <div className="max-w-6xl mx-auto">
        {/* Video container with UniversalPlayer */}
        <div
          ref={containerRef}
          className={`relative bg-black overflow-hidden ${
            isFullscreen ? 'w-screen h-screen' : 'aspect-video md:rounded-b-2xl'
          }`}
        >
          {/* Top navigation overlay with Back button & Cast */}
          <div className="absolute top-0 left-0 right-0 flex items-center gap-2 px-3 md:px-4 py-3 bg-gradient-to-b from-black/85 via-black/40 to-transparent z-40 pointer-events-auto">
            <button
              onClick={() => navigate(-1)}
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
              {channel && <CastButton channel={channel} token={token} />}
            </div>
          </div>

          {channel ? (() => {
            if (streamError) {
              return (
                <div className="w-full h-full flex flex-col items-center justify-center bg-black text-white p-6 text-center gap-3">
                  <p className="text-sm font-semibold text-red-400">{streamError}</p>
                  <button
                    onClick={() => window.location.reload()}
                    className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-bold"
                  >
                    Jaribu Tena
                  </button>
                </div>
              );
            }
            const awaitingAfro = Boolean(resolvedAfroIdState) && !afroStream;
            if (awaitingAfro) {
              return (
                <div className="w-full h-full flex items-center justify-center bg-black">
                  <Loader2 className="w-8 h-8 text-primary animate-spin" />
                </div>
              );
            }
            const resolvedUrl = afroStream ? afroStream.mpdUrl : channel.url;
            const resolvedType = afroStream ? 'DASH' : channel.type;
            const resolvedDrm = afroStream
              ? { drmUrl: afroStream.drmUrl }
              : {
                  drmClearKey: channel.drmClearKey,
                  drmKid: channel.drmKid || channel.kid,
                  drmKey: channel.drmKey || channel.key,
                };
            return (
              <UniversalPlayer
                key={`live-${channel.id}-${afroStream?.afroId || token}`}
                streamUrl={resolvedUrl}
                linkType={resolvedType}
                drmConfig={resolvedDrm}
                globalToken={token}
                isPremium={isPremium}
                requiresPayment={!isChannelFree}
                isLive={true}
                poster={channel.img_url || ''}
                programInfo={channel.schedule ? { title: channel.schedule } : null}
              />
            );
          })() : (
            <div className="w-full h-full flex items-center justify-center bg-black">
              <Loader2 className="w-8 h-8 text-primary animate-spin" />
            </div>
          )}
        </div>

        {/* Channel Details, Reactions, and Recommended */}
        {channel && (
          <div className="px-4 py-4 space-y-6">
            <ChannelMeta channel={channel} />
            <LiveReactions channelId={channel.id} showReactions={(channel as any).show_reactions !== false} />
            
            {/* Live Matches Discovery Card */}
            <Link
              to="/livetv"
              className="block p-3.5 rounded-2xl glass hover-lift border border-red-500/25 bg-gradient-to-r from-red-950/20 via-card to-card press tap-safe"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-600/20 border border-red-500/30 flex items-center justify-center shrink-0">
                  <span className="text-xl">⚽</span>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-black text-sm text-foreground">Mechi za Live (Live Matches)</p>
                    <span className="flex items-center gap-1 text-[9px] font-black text-red-400 bg-red-500/20 border border-red-500/30 px-1.5 py-0.5 rounded-full">
                      <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
                      LIVE
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground truncate">
                    Tazama mechi zote za leo live bila kikomo
                  </p>
                </div>
                <span className="text-xs font-black text-primary px-2.5 py-1 rounded-lg bg-primary/10 border border-primary/20 shrink-0">
                  FUNGUA &rarr;
                </span>
              </div>
            </Link>

            <RecommendedChannels currentId={channel.id} category={channel.category} />
          </div>
        )}
      </div>
    </div>
  );
}
