import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import Header from '@/components/Header';
import BottomNav from '@/components/BottomNav';
import { Check, Zap, Crown, Calendar, Clock, Loader2, Phone, Star, Lock } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

// Visual presets that cycle based on index
const PLAN_STYLES = [
  { icon: Clock, colorClass: 'text-blue-400', bgClass: 'bg-blue-400/10' },
  { icon: Zap, colorClass: 'text-primary', bgClass: 'bg-primary/10' },
  { icon: Calendar, colorClass: 'text-green-400', bgClass: 'bg-green-400/10' },
  { icon: Crown, colorClass: 'text-yellow-400', bgClass: 'bg-yellow-400/10' },
  { icon: Star, colorClass: 'text-purple-400', bgClass: 'bg-purple-400/10' },
];

interface DBPlan {
  id: string;
  name: string;
  plan_key: string;
  amount: number;
  currency: string;
  duration_days: number;
  features: string[];
  popular: boolean;
  active: boolean;
  sort_order: number;
}

type Step = 'select' | 'phone' | 'waiting' | 'success' | 'failed';

export default function Payment() {
  const navigate = useNavigate();
  const { user, profile, refreshProfile } = useAuth();
  const [plans, setPlans] = useState<DBPlan[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [phone, setPhone] = useState((profile as any)?.phone || '');
  const [step, setStep] = useState<Step>('select');
  const [orderId, setOrderId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [polling, setPolling] = useState(false);
  const [plansLoading, setPlansLoading] = useState(true);

  useEffect(() => {
    const fetchPlans = async () => {
      const { data } = await (supabase.from('plans') as any).select('*').eq('active', true).order('sort_order');
      setPlans(data || []);
      setPlansLoading(false);
    };
    fetchPlans();
  }, []);

  const selectedPlan = plans.find((p) => p.plan_key === selected);
  const formatPrice = (amount: number) => amount.toLocaleString();

  // Detect mobile money network from phone number
  const detectNetwork = (p: string): { name: string; pinLabel: string } => {
    const cleaned = p.replace(/\D/g, '');
    const prefix = cleaned.startsWith('255') ? '0' + cleaned.slice(3, 5) : cleaned.slice(0, 3);
    if (['074', '075', '076'].some(x => prefix.startsWith(x))) return { name: 'Vodacom', pinLabel: 'M-Pesa PIN' };
    if (['068', '069', '078', '079'].some(x => prefix.startsWith(x))) return { name: 'Airtel', pinLabel: 'Airtel Money PIN' };
    if (['065', '067', '071'].some(x => prefix.startsWith(x))) return { name: 'Tigo', pinLabel: 'Tigo Pesa PIN' };
    if (['062'].some(x => prefix.startsWith(x))) return { name: 'Halotel', pinLabel: 'Halopesa PIN' };
    if (['073'].some(x => prefix.startsWith(x))) return { name: 'TTCL', pinLabel: 'TTCL PIN' };
    return { name: 'Mobile Money', pinLabel: 'PIN' };
  };

  const network = detectNetwork(phone);


  const handleProceed = () => {
    if (!user) { navigate('/login'); return; }
    if (!selected) return;
    setStep('phone');
    setError('');
  };

  const handlePay = async () => {
    if (!phone.trim()) { setError('Tafadhali weka namba ya simu'); return; }
    const cleaned = phone.trim().replace(/\D/g, '');
    // Must start with 06 or 07 and be exactly 10 digits
    if (!cleaned.match(/^0[67]\d{8}$/)) {
      if (cleaned.length !== 10) {
        setError(`Namba ya simu lazima iwe na tarakimu 10. Umeweka ${cleaned.length}.`);
      } else {
        setError('Namba ya simu lazima ianze na 06 au 07.');
      }
      return;
    }
    if (!selectedPlan) return;
    setLoading(true);
    setError('');

    const { data: { session } } = await supabase.auth.getSession();

    try {
      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/fastlipa-payment?action=create`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session?.access_token || ''}`,
          },
          body: JSON.stringify({
            phone: phone.trim(),
            amount: selectedPlan.amount,
            plan: selectedPlan.plan_key,
            duration_days: selectedPlan.duration_days,
            buyer_name: profile?.display_name || 'Customer',
          }),
        }
      );
      const data = await res.json();
      if (data.success) {
        setOrderId(data.order_id);
        setStep('waiting');
        startPolling(data.order_id, session?.access_token || '');
      } else {
        setError(data.message || 'Payment error. Please try again.');
      }
    } catch {
      setError('Network error. Please try again.');
    }
    setLoading(false);
  };

  const startPolling = (oid: string, token: string) => {
    setPolling(true);
    let attempts = 0;
    const interval = setInterval(async () => {
      attempts++;
      try {
        const res = await fetch(
          `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/fastlipa-payment?action=status&order_id=${oid}`,
          { headers: { 'Authorization': `Bearer ${token}` } }
        );
        const data = await res.json();
        if (data.payment_status === 'COMPLETED') {
          clearInterval(interval);
          setPolling(false);
          await refreshProfile();
          setStep('success');
        } else if (data.payment_status === 'FAILED') {
          clearInterval(interval);
          setPolling(false);
          setStep('failed');
        } else if (attempts >= 24) {
          clearInterval(interval);
          setPolling(false);
          setStep('failed');
        }
      } catch {
        if (attempts >= 24) { clearInterval(interval); setPolling(false); setStep('failed'); }
      }
    }, 5000);
  };

  // Step: Success
  if (step === 'success') return (
    <div className="min-h-screen bg-background pb-20">
      <Header />
      <div className="flex flex-col items-center justify-center px-6 py-16">
        <div className="w-24 h-24 rounded-full bg-green-500/20 border-2 border-green-500 flex items-center justify-center mb-6 animate-bounce">
          <Check className="w-12 h-12 text-green-400" />
        </div>
        <h2 className="text-2xl font-black text-foreground mb-2">Payment Successful!</h2>
        <p className="text-muted-foreground text-center text-sm mb-2">
          You have successfully subscribed to <span className="text-primary font-bold">{selectedPlan?.name}</span>
        </p>
        <p className="text-muted-foreground text-center text-sm mb-8">Your entertainment starts now 🎉</p>
        <button onClick={() => navigate('/')} className="w-full max-w-sm py-4 rounded-2xl bg-primary text-primary-foreground font-black text-lg glow-primary">
          WATCH CHANNELS
        </button>
      </div>
      <BottomNav />
    </div>
  );

  // Step: Failed
  if (step === 'failed') return (
    <div className="min-h-screen bg-background pb-20">
      <Header />
      <div className="flex flex-col items-center justify-center px-6 py-16">
        <div className="w-24 h-24 rounded-full bg-destructive/20 border-2 border-destructive flex items-center justify-center mb-6">
          <span className="text-4xl">✕</span>
        </div>
        <h2 className="text-2xl font-black text-foreground mb-2">Payment Failed</h2>
        <p className="text-muted-foreground text-center text-sm mb-8">Please try again or contact support.</p>
        <button onClick={() => { setStep('select'); setOrderId(''); setError(''); }} className="w-full max-w-sm py-4 rounded-2xl bg-primary text-primary-foreground font-black text-lg glow-primary">
          TRY AGAIN
        </button>
      </div>
      <BottomNav />
    </div>
  );

  // Step: Waiting for payment
  if (step === 'waiting') return (
    <div className="min-h-screen bg-background pb-20">
      <Header />
      <div className="flex flex-col items-center justify-center px-6 py-10">
        {/* Animated phone icon */}
        <div className="relative w-28 h-28 mb-6">
          <div className="absolute inset-0 rounded-full bg-primary/20 animate-ping" style={{ animationDuration: '2s' }} />
          <div className="absolute inset-2 rounded-full bg-primary/10 animate-ping" style={{ animationDuration: '2.5s' }} />
          <div className="relative w-28 h-28 rounded-full bg-primary/20 border-2 border-primary flex items-center justify-center">
            <Phone className="w-12 h-12 text-primary" />
          </div>
        </div>

        <h2 className="text-2xl font-black text-foreground mb-1">Inasubiri Malipo...</h2>
        <p className="text-muted-foreground text-center text-sm mb-1">Ombi limetumwa kwa namba yako</p>
        <p className="text-primary font-bold text-center text-lg mb-6 tracking-wider">{phone}</p>

        {/* PIN prompt banner */}
        <div className="w-full max-w-sm bg-yellow-500/10 border border-yellow-500/30 rounded-2xl p-4 mb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-yellow-500/20 flex items-center justify-center flex-shrink-0">
              <Lock className="w-5 h-5 text-yellow-400" />
            </div>
            <div>
              <p className="text-sm font-black text-yellow-400">Weka {network.pinLabel} Yako</p>
              <p className="text-xs text-yellow-400/70">Angalia simu yako ({network.name}) na weka PIN kukamilisha malipo</p>
            </div>
          </div>
        </div>

        {/* Progress steps */}
        <div className="w-full max-w-sm cyber-card rounded-2xl p-5">
          <p className="text-xs text-muted-foreground text-center mb-4 font-bold uppercase tracking-wider">Hatua za Malipo</p>
          {[
            { text: 'Ombi la malipo limetumwa', done: true },
            { text: 'Angalia simu yako — USSD itafika', done: true },
            { text: `Weka PIN yako kukamilisha TZS ${selectedPlan ? formatPrice(selectedPlan.amount) : ''}`, done: false, active: true },
            { text: 'Utaelekezwa moja kwa moja baada ya malipo', done: false },
          ].map((s, i) => (
            <div key={i} className="flex items-start gap-3 mb-3 last:mb-0">
              <div className={`w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 ${
                s.done ? 'bg-green-500' : s.active ? 'bg-primary animate-pulse' : 'bg-muted'
              }`}>
                {s.done ? (
                  <Check className="w-3.5 h-3.5 text-white" />
                ) : (
                  <span className="text-[10px] font-black text-white">{i + 1}</span>
                )}
              </div>
              <span className={`text-sm ${s.done ? 'text-green-400' : s.active ? 'text-foreground font-bold' : 'text-muted-foreground'}`}>{s.text}</span>
            </div>
          ))}
        </div>

        {/* Progress bar */}
        <div className="w-full max-w-sm mt-5">
          <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
            <div className="h-full bg-primary rounded-full animate-pulse" style={{ width: '60%', animation: 'progress 2s ease-in-out infinite alternate' }} />
          </div>
          <p className="text-[10px] text-muted-foreground mt-2 text-center">Inaangalia hali ya malipo kila sekunde 5...</p>
        </div>

        <style>{`
          @keyframes progress {
            0% { width: 30%; }
            100% { width: 90%; }
          }
        `}</style>
      </div>
      <BottomNav />
    </div>
  );

  // Step: Phone input
  if (step === 'phone') return (
    <div className="min-h-screen bg-background pb-20">
      <Header />
      <div className="px-4 py-6 max-w-lg mx-auto">
        <button onClick={() => setStep('select')} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground mb-6">
          ← Back
        </button>
        <div className="cyber-card rounded-2xl p-6">
          <div className="text-center mb-6">
            <h2 className="text-sm font-black text-foreground uppercase glow-primary">Select Plan</h2>
            <p className="text-sm text-muted-foreground">Plan: <span className="text-primary font-bold">{selectedPlan?.name} — {selectedPlan?.currency || 'TZS'} {selectedPlan ? formatPrice(selectedPlan.amount) : ''}</span></p>
          </div>
          <div className="mb-4">
            <Label className="text-xs text-muted-foreground mb-1.5 block">Namba ya Simu (M-Pesa / Tigo Pesa / Airtel Money)</Label>
            <div className="relative">
              <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="0712 345 678"
                className="bg-muted border-border pl-10 text-foreground text-lg tracking-wider"
                type="tel"
                maxLength={10}
              />
            </div>
            <p className="text-xs text-muted-foreground mt-1">Namba lazima ianze na 06 au 07 (tarakimu 10)</p>
          </div>
          {error && <p className="text-destructive text-sm mb-3 bg-destructive/10 rounded-xl p-3">{error}</p>}
          <button
            onClick={handlePay}
            disabled={loading || !phone.trim()}
            className="w-full py-4 rounded-2xl font-black text-lg bg-primary text-primary-foreground glow-primary disabled:opacity-40 disabled:cursor-not-allowed hover:bg-primary/80 transition-colors"
          >
            {loading ? <span className="flex items-center justify-center gap-2"><Loader2 className="w-5 h-5 animate-spin" /> Inatuma...</span> : 'TUMA OMBI LA MALIPO'}
          </button>
          <p className="text-center text-xs text-muted-foreground mt-3">🔒 Malipo salama kupitia REVONTECH TV</p>
        </div>
      </div>
      <BottomNav />
    </div>
  );

  // Step: Select plan
  return (
    <div className="min-h-screen bg-background pb-20">
      <Header />
      <div className="px-4 py-6 max-w-lg mx-auto">
        <div className="text-center mb-6">
          <h1 className="text-2xl font-black tracking-wide text-foreground mb-1">
            Choose a <span className="text-primary text-glow-primary">Plan</span>
          </h1>
          <p className="text-sm text-muted-foreground">Enjoy premium entertainment</p>
        </div>

        {plansLoading ? (
          <div className="flex justify-center py-12"><Loader2 className="w-8 h-8 text-primary animate-spin" /></div>
        ) : (
        <div className="grid grid-cols-2 gap-3 mb-6">
          {plans.map((plan, idx) => {
            const style = PLAN_STYLES[idx % PLAN_STYLES.length];
            const Icon = style.icon;
            return (
              <button
                key={plan.id}
                onClick={() => setSelected(plan.plan_key)}
                className={`cyber-card rounded-2xl p-4 relative cursor-pointer transition-all duration-300 ${selected === plan.plan_key ? 'border-primary glow-primary' : 'border-border hover:border-muted-foreground/30'}`}
              >
                {plan.popular && (
                  <div className="absolute top-2 right-2">
                    <span className="text-[9px] font-black px-1.5 py-0.5 rounded-full bg-secondary text-secondary-foreground">POPULAR</span>
                  </div>
                )}
                {selected === plan.plan_key && (
                  <div className="absolute top-2 left-2 w-4 h-4 rounded-full bg-primary flex items-center justify-center">
                    <Check className="w-2.5 h-2.5 text-primary-foreground" />
                  </div>
                )}
                <div className={`w-9 h-9 rounded-xl ${style.bgClass} flex items-center justify-center mb-3`}>
                  <Icon className={`w-5 h-5 ${style.colorClass}`} />
                </div>
                <p className="font-black text-foreground text-sm">{plan.name}</p>
                <div className="flex items-baseline gap-0.5 mt-0.5">
                  <span className={`text-lg font-black ${style.colorClass}`}>{formatPrice(plan.amount)}</span>
                  <span className="text-[10px] text-muted-foreground"> {plan.currency}</span>
                </div>
                <ul className="mt-2 space-y-1">
                  {(plan.features || []).slice(0, 3).map((f) => (
                    <li key={f} className="flex items-center gap-1 text-[10px] text-foreground/70">
                      <Check className={`w-2.5 h-2.5 flex-shrink-0 ${style.colorClass}`} />
                      {f}
                    </li>
                  ))}
                </ul>
              </button>
            );
          })}
        </div>
        )}

        <button
          disabled={!selected}
          onClick={handleProceed}
          className="w-full py-4 rounded-2xl font-black text-lg tracking-wider bg-primary text-primary-foreground glow-primary disabled:opacity-40 disabled:cursor-not-allowed hover:bg-primary/80 transition-colors"
        >
          {user ? 'PROCEED TO PAY' : 'REGISTER FIRST'}
        </button>
        {!user && (
          <p className="text-center text-xs text-muted-foreground mt-3">
            You must register before subscribing
          </p>
        )}
        <p className="text-center text-xs text-muted-foreground mt-2">
          Pay via M-Pesa · Tigo Pesa · Airtel Money
        </p>
      </div>
      <BottomNav />
    </div>
  );
}
