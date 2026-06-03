import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import Header from '@/components/Header';
import {
  Gift, Copy, Check, Users, Share2, Trophy, ChevronLeft,
  ArrowRight, Star, Zap, Calendar, Clock
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';

interface ReferralEntry {
  id: string;
  display_name: string | null;
  phone: string | null;
  created_at: any;
}

const SITE_URL = 'https://revontechtv.online';
const REFS_PER_DAY = 3; // every 3 signups = 1 free day

// Reward tiers shown in UI
const TIERS = [
  { refs: 3,  days: 1,  icon: Clock,    color: 'text-blue-400',   bg: 'bg-blue-400/10',   border: 'border-blue-400/30' },
  { refs: 6,  days: 2,  icon: Zap,      color: 'text-primary',    bg: 'bg-primary/10',    border: 'border-primary/30' },
  { refs: 9,  days: 3,  icon: Star,     color: 'text-yellow-400', bg: 'bg-yellow-400/10', border: 'border-yellow-400/30' },
  { refs: 12, days: 4,  icon: Calendar, color: 'text-green-400',  bg: 'bg-green-400/10',  border: 'border-green-400/30' },
  { refs: 15, days: 5,  icon: Trophy,   color: 'text-purple-400', bg: 'bg-purple-400/10', border: 'border-purple-400/30' },
];

export default function Referral() {
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [referrals, setReferrals] = useState<ReferralEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [codeCopied, setCodeCopied] = useState(false);

  useEffect(() => {
    if (!user) { navigate('/login'); return; }
    if (profile?.referral_code) fetchReferrals();
    else setLoading(false);
  }, [profile, user]);

  const fetchReferrals = async () => {
    if (!profile?.referral_code) return;
    setLoading(true);
    try {
      const q = query(collection(db, 'profiles'), where('referred_by', '==', profile.referral_code));
      const snap = await getDocs(q);
      const list: ReferralEntry[] = snap.docs.map(d => ({
        id: d.id,
        display_name: (d.data() as any).display_name || null,
        phone: (d.data() as any).phone || null,
        created_at: (d.data() as any).created_at,
      }));
      // Sort newest first
      list.sort((a, b) => {
        const getMs = (v: any) => {
          if (!v) return 0;
          if (typeof v.toMillis === 'function') return v.toMillis();
          if (typeof v.toDate === 'function') return v.toDate().getTime();
          return new Date(v).getTime() || 0;
        };
        return getMs(b.created_at) - getMs(a.created_at);
      });
      setReferrals(list);
    } catch (e) {
      console.error('Error fetching referrals:', e);
    }
    setLoading(false);
  };

  const shareUrl = profile?.referral_code ? `${SITE_URL}/login?ref=${profile.referral_code}` : '';
  const waText = encodeURIComponent(
    `🎬 Jiunge na *Revontech TV* — tazama Mpira LIVE, Vipindi na Filamu!\n\nJisajili kupitia kiungo changu:\n${shareUrl}`
  );

  const handleCopy = () => {
    navigator.clipboard.writeText(shareUrl).then(() => {
      setCodeCopied(true);
      toast({ title: 'Kiungo kimekopwa!', description: shareUrl, className: 'bg-green-500 text-white font-bold' });
      setTimeout(() => setCodeCopied(false), 2500);
    });
  };

  const handleShare = () => {
    const text = `🎬 Jiunge na Revontech TV — tazama Mpira LIVE, Vipindi na Filamu!\n\nJisajili kupitia kiungo changu:\n${shareUrl}`;
    if (navigator.share) {
      navigator.share({ title: 'Jiunge Revontech TV', text, url: shareUrl }).catch(() => {});
    } else {
      navigator.clipboard.writeText(text);
      toast({ title: 'Ujumbe umekopwa', description: 'Weka kwenye WhatsApp au SMS.', className: 'bg-green-500 text-white font-bold' });
    }
  };

  const referralCount = profile?.referral_count || 0;
  const rewardDaysEarned = Math.floor(referralCount / REFS_PER_DAY);
  const rewardDaysClaimed = profile?.reward_claimed || 0;
  const cycleProgress = referralCount % REFS_PER_DAY;
  const progressPct = (cycleProgress / REFS_PER_DAY) * 100;
  const nextTier = TIERS.find(t => t.refs > referralCount);

  const formatDate = (v: any) => {
    if (!v) return '—';
    const d = typeof v.toDate === 'function' ? v.toDate() : new Date(v);
    return d.toLocaleDateString('sw-TZ', { day: 'numeric', month: 'short', year: 'numeric' });
  };

  if (!user) return null;

  return (
    <div className="min-h-screen bg-background pb-24">
      <Header />

      {/* Page header */}
      <div className="sticky top-[61px] z-30 bg-background/95 backdrop-blur-sm border-b border-border px-4 py-3 flex items-center gap-3">
        <button onClick={() => navigate('/profile')} className="p-1.5 rounded-full hover:bg-muted transition-colors text-muted-foreground">
          <ChevronLeft className="w-5 h-5" />
        </button>
        <div>
          <h1 className="text-base font-black text-foreground leading-none">Referral & Earn</h1>
          <p className="text-[11px] text-muted-foreground mt-0.5">Alika marafiki, pata zawadi za bure</p>
        </div>
        <div className="ml-auto flex items-center gap-1.5 bg-primary/10 border border-primary/30 rounded-full px-3 py-1">
          <Users className="w-3.5 h-3.5 text-primary" />
          <span className="text-xs font-black text-primary">{referralCount}</span>
        </div>
      </div>

      <div className="px-4 py-5 max-w-lg mx-auto space-y-4">

        {/* ── STATS ROW ── */}
        <div className="grid grid-cols-3 gap-2">
          <div className="bg-card border border-border rounded-2xl p-3 text-center">
            <p className="text-2xl font-black text-foreground">{referralCount}</p>
            <p className="text-[10px] text-muted-foreground font-bold mt-0.5 leading-tight">Waliojisajili</p>
          </div>
          <div className="bg-card border border-border rounded-2xl p-3 text-center">
            <p className="text-2xl font-black text-primary">{rewardDaysEarned}</p>
            <p className="text-[10px] text-muted-foreground font-bold mt-0.5 leading-tight">Siku Zilizopata</p>
          </div>
          <div className="bg-card border border-border rounded-2xl p-3 text-center">
            <p className="text-2xl font-black text-yellow-400">{rewardDaysClaimed}</p>
            <p className="text-[10px] text-muted-foreground font-bold mt-0.5 leading-tight">Siku Zilizotumika</p>
          </div>
        </div>

        {/* ── PROGRESS TO NEXT REWARD ── */}
        <div className="bg-card border border-border rounded-2xl p-4">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs font-black text-foreground uppercase tracking-wider">Maendeleo</p>
            {nextTier && (
              <p className="text-[10px] text-muted-foreground">
                Ingia wa <span className="text-primary font-black">{nextTier.refs - referralCount}</span> zaidi → siku {nextTier.days} bure
              </p>
            )}
          </div>
          <div className="w-full bg-muted rounded-full h-3 overflow-hidden mb-2">
            <div
              className="h-full bg-primary rounded-full transition-all duration-700 relative overflow-hidden"
              style={{ width: referralCount === 0 ? '0%' : `${progressPct || 100}%` }}
            >
              <div className="absolute inset-0 bg-white/20 animate-pulse rounded-full" />
            </div>
          </div>
          <div className="flex items-center justify-between text-[10px] text-muted-foreground">
            <span>{cycleProgress}/{REFS_PER_DAY} katika duru hii</span>
            <span className="text-primary font-black">{cycleProgress === 0 && referralCount > 0 ? '✓ Zawadi imetolewa!' : `${REFS_PER_DAY - cycleProgress} zaidi`}</span>
          </div>
        </div>

        {/* ── REWARD TIERS ── */}
        <div>
          <p className="text-[10px] font-black text-muted-foreground uppercase tracking-wider mb-2 px-1">Ngazi za Zawadi</p>
          <div className="grid grid-cols-5 gap-1.5">
            {TIERS.map(tier => {
              const Icon = tier.icon;
              const earned = referralCount >= tier.refs;
              return (
                <div
                  key={tier.refs}
                  className={`rounded-xl p-2 text-center border transition-all ${
                    earned
                      ? `${tier.bg} ${tier.border}`
                      : 'bg-muted/40 border-border opacity-50'
                  }`}
                >
                  <Icon className={`w-4 h-4 mx-auto mb-1 ${earned ? tier.color : 'text-muted-foreground'}`} />
                  <p className={`text-[9px] font-black leading-none ${earned ? 'text-foreground' : 'text-muted-foreground'}`}>{tier.refs} watu</p>
                  <p className={`text-[10px] font-black mt-0.5 ${earned ? tier.color : 'text-muted-foreground'}`}>+{tier.days}d</p>
                </div>
              );
            })}
          </div>
        </div>

        {/* ── REFERRAL LINK ── */}
        <div className="bg-card border border-primary/30 rounded-2xl overflow-hidden">
          <div className="bg-primary/10 px-4 py-3 flex items-center gap-2 border-b border-border">
            <Gift className="w-4 h-4 text-primary" />
            <p className="text-xs font-black text-foreground">Kiungo Chako cha Referral</p>
          </div>
          <div className="p-4 space-y-3">
            {/* URL display */}
            <div className="bg-muted rounded-xl border border-border overflow-hidden">
              <div className="px-3 py-2 border-b border-border">
                <p className="text-[9px] text-muted-foreground uppercase tracking-wider font-bold">URL</p>
              </div>
              <div className="flex items-center">
                <p className="flex-1 px-3 py-2.5 text-xs font-mono text-primary break-all leading-relaxed">
                  {shareUrl}
                </p>
                <button
                  onClick={handleCopy}
                  className="flex-shrink-0 flex flex-col items-center justify-center gap-0.5 w-14 py-2.5 bg-primary/10 hover:bg-primary/20 transition-colors text-primary border-l border-border self-stretch"
                >
                  {codeCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span className="text-[9px] font-black">{codeCopied ? 'Kopwa' : 'Nakili'}</span>
                </button>
              </div>
            </div>

            {/* Code badge */}
            <div className="flex items-center justify-between bg-muted/50 rounded-xl px-3 py-2">
              <span className="text-[10px] text-muted-foreground font-bold">Code yako:</span>
              <span className="font-mono font-black text-sm text-primary tracking-[0.2em] bg-primary/10 px-3 py-1 rounded-lg">
                {profile?.referral_code}
              </span>
            </div>

            {/* Share buttons */}
            <div className="grid grid-cols-2 gap-2">
              <a
                href={`https://wa.me/?text=${waText}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-2 py-3 rounded-xl bg-green-500/10 hover:bg-green-500/20 text-green-500 font-bold text-sm border border-green-500/20 transition-colors"
              >
                <svg viewBox="0 0 24 24" className="w-4 h-4 flex-shrink-0" fill="currentColor">
                  <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.885-9.885 9.885m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/>
                </svg>
                WhatsApp
              </a>
              <button
                onClick={handleShare}
                className="flex items-center justify-center gap-2 py-3 rounded-xl bg-primary text-primary-foreground font-bold text-sm transition-colors glow-primary"
              >
                <Share2 className="w-4 h-4" /> Shiriki
              </button>
            </div>
          </div>
        </div>

        {/* ── HOW IT WORKS ── */}
        <div className="bg-card border border-border rounded-2xl p-4">
          <p className="text-xs font-black text-foreground uppercase tracking-wider mb-3">Jinsi Inavyofanya Kazi</p>
          <div className="space-y-3">
            {[
              { num: '1', text: 'Nakili kiungo chako na uitumie kwa marafiki wako' },
              { num: '2', text: 'Rafiki anajisajili kupitia kiungo chako' },
              { num: '3', text: 'Kila marafiki 3 wanaojisajili = siku 1 ya bure kwako' },
              { num: '4', text: 'Siku za bure zinaongezwa kiotomatiki kwenye akaunti yako' },
            ].map(step => (
              <div key={step.num} className="flex items-start gap-3">
                <div className="w-6 h-6 rounded-full bg-primary flex items-center justify-center text-[10px] font-black text-primary-foreground flex-shrink-0 mt-0.5">
                  {step.num}
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">{step.text}</p>
              </div>
            ))}
          </div>
        </div>

        {/* ── REFERRED FRIENDS LIST ── */}
        <div>
          <div className="flex items-center justify-between mb-2 px-1">
            <p className="text-[10px] font-black text-muted-foreground uppercase tracking-wider">
              Marafiki Waliojisajili
            </p>
            <span className="text-[10px] font-black text-primary bg-primary/10 px-2 py-0.5 rounded-full">
              {referrals.length}
            </span>
          </div>

          {loading ? (
            <div className="space-y-2">
              {[1, 2, 3].map(i => (
                <div key={i} className="h-12 bg-muted rounded-xl animate-pulse" />
              ))}
            </div>
          ) : referrals.length === 0 ? (
            <div className="bg-card border border-border rounded-2xl p-8 text-center">
              <Users className="w-10 h-10 text-muted-foreground/30 mx-auto mb-3" />
              <p className="text-sm font-bold text-muted-foreground">Bado hakuna marafiki</p>
              <p className="text-xs text-muted-foreground mt-1">Shiriki kiungo chako ili kuanza kupata zawadi!</p>
              <button
                onClick={handleShare}
                className="mt-4 flex items-center gap-2 mx-auto py-2 px-4 rounded-xl bg-primary text-primary-foreground text-xs font-black glow-primary"
              >
                <Share2 className="w-3.5 h-3.5" /> Shiriki Sasa
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {referrals.map((r, i) => (
                <div
                  key={r.id}
                  className="flex items-center gap-3 bg-card border border-border rounded-xl px-4 py-3"
                >
                  {/* Number badge */}
                  <div className={`w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-black flex-shrink-0 ${
                    i < rewardDaysEarned * REFS_PER_DAY
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground'
                  }`}>
                    {i + 1}
                  </div>
                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-foreground truncate">{r.display_name || 'Mtumiaji'}</p>
                    <p className="text-[10px] text-muted-foreground">{formatDate(r.created_at)}</p>
                  </div>
                  {/* Contributed badge */}
                  {i < rewardDaysEarned * REFS_PER_DAY && (
                    <div className="flex items-center gap-1 bg-green-500/10 border border-green-500/20 rounded-full px-2 py-0.5 flex-shrink-0">
                      <div className="w-1.5 h-1.5 rounded-full bg-green-400" />
                      <span className="text-[9px] font-black text-green-400">Zawadi</span>
                    </div>
                  )}
                </div>
              ))}

              {/* Summary footer */}
              {referralCount > 0 && (
                <div className="bg-primary/5 border border-primary/20 rounded-xl px-4 py-3 flex items-center justify-between">
                  <p className="text-xs text-muted-foreground">
                    <span className="text-foreground font-black">{referralCount}</span> walisajili →
                    umepata <span className="text-primary font-black">{rewardDaysEarned} siku</span> bure
                  </p>
                  <ArrowRight className="w-4 h-4 text-primary" />
                </div>
              )}
            </div>
          )}
        </div>

      </div>
    </div>
  );
}
