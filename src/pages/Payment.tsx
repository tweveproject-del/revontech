import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { collection, query, getDocs, addDoc, serverTimestamp, doc, onSnapshot, getDoc, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import Header from '@/components/Header';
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
  const [plansLoading, setPlansLoading] = useState(true);

  const [settings, setSettings] = useState({ zenoApiKey: '', fastLipaToken: '' });

  useEffect(() => {
    const fetchPlansAndSettings = async () => {
      try {
        const q = query(collection(db, 'plans'));
        const snap = await getDocs(q);
        const fetched: DBPlan[] = [];
        snap.forEach(doc => {
          const data = doc.data() as DBPlan;
          if (data.active !== false) {
            fetched.push({ id: doc.id, ...data });
          }
        });
        fetched.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
        setPlans(fetched);

        // Fetch API Keys
        const docRef = doc(db, 'settings', 'general_settings');
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
          setSettings({ 
            zenoApiKey: docSnap.data().zeno_api_key || '',
            fastLipaToken: docSnap.data().fastlipa_token || ''
          });
        }
      } catch (err) {
        console.error("Error fetching plans/settings:", err);
      }
      setPlansLoading(false);
    };
    fetchPlansAndSettings();
  }, []);

  const selectedPlan = plans.find((p) => p.plan_key === selected);
  const formatPrice = (amount: number) => amount.toLocaleString();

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
    if (!cleaned.match(/^0[67]\d{8}$/)) {
      setError('Namba ya simu lazima ianze na 06 au 07 na iwe na tarakimu 10.');
      return;
    }
    if (!selectedPlan || !user) return;
    setLoading(true);
    setError('');

    try {
      const orderId = `RT_${Date.now()}`;
      
      const subRef = await addDoc(collection(db, 'subscriptions'), {
        user_id: user.uid,
        plan: selectedPlan.plan_key,
        status: 'pending',
        amount: selectedPlan.amount,
        phone: cleaned,
        order_id: orderId,
        created_at: serverTimestamp(),
        expires_at: null
      });
      
      setOrderId(subRef.id);
      setStep('waiting');

      // Initiate Auto Payment (FastLipa)
      let tranID = '';
      if (settings.fastLipaToken) {
        try {
          const zeroPhone = cleaned.startsWith('255') ? '0' + cleaned.substring(3) : cleaned;
          const res = await fetch('/api/fastlipa/api/create-transaction', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Accept': 'application/json',
              'Authorization': `Bearer ${settings.fastLipaToken}`
            },
            body: JSON.stringify({
              number: zeroPhone,
              amount: selectedPlan.amount,
              name: profile?.display_name || "RevonTech User"
            })
          });
          const apiData = await res.json();
          const extractedTranId = apiData.data?.tranID || apiData.data?.tranid || apiData.tranID;
          if ((apiData.status === true || apiData.status === 'success' || apiData.success) && extractedTranId) {
            tranID = extractedTranId;
            console.log("FastLipa initiated, polling tranID:", tranID);
          } else {
            console.error("FastLipa Error:", apiData);
          }
        } catch (apiErr) {
          console.error("Payment API Error:", apiErr);
        }
      }

      // Automatically poll status from FastLipa
      let pollCount = 0;
      const pollInterval = setInterval(async () => {
        pollCount++;
        if (pollCount > 60) { // 60 seconds timeout
          clearInterval(pollInterval);
          setStep('failed');
          return;
        }

        if (settings.fastLipaToken && tranID) {
          try {
            const res = await fetch(`/api/fastlipa/api/status-transaction?tranid=${tranID}`, {
              method: 'GET',
              headers: {
                'Accept': 'application/json',
                'Authorization': `Bearer ${settings.fastLipaToken}`
              }
            });
            const data = await res.json();
            const payStatus = (data?.data?.payment_status || data?.data?.status || data?.payment_status || '').toUpperCase();
            
            console.log("Polling Status Check:", payStatus);
            
            if (payStatus === 'COMPLETED' || payStatus === 'SUCCESS') {
              clearInterval(pollInterval);
              // Calculate expiration date
              const now = new Date();
              let expDate = new Date();
              if (selectedPlan.plan_key === 'day') expDate.setDate(now.getDate() + 1);
              else if (selectedPlan.plan_key === 'week') expDate.setDate(now.getDate() + 7);
              else if (selectedPlan.plan_key === 'week2') expDate.setDate(now.getDate() + 14);
              else if (selectedPlan.plan_key === 'month') expDate.setMonth(now.getMonth() + 1);

              await updateDoc(doc(db, 'subscriptions', subRef.id), { 
                status: 'active',
                starts_at: now.toISOString(),
                expires_at: expDate.toISOString()
              });

              await updateDoc(doc(db, 'profiles', user.uid), {
                plan: selectedPlan.plan_key,
                is_active: true
              });
            } else if (payStatus === 'CANCELLED' || payStatus === 'FAILED') {
              clearInterval(pollInterval);
              setStep('failed');
            }
          } catch (e) {
            console.error("Polling Error:", e);
          }
        }
      }, 5000); // Check every 5 seconds
      
      // Also listen to Firestore in case Admin approves manually or webhook hits
      const unsub = onSnapshot(doc(db, 'subscriptions', subRef.id), (docSnap) => {
        const data = docSnap.data();
        if (data?.status === 'active') {
          clearInterval(pollInterval);
          setStep('success');
          refreshProfile();
          unsub();
        } else if (data?.status === 'failed') {
          clearInterval(pollInterval);
          setStep('failed');
          unsub();
        }
      });

    } catch (err: any) {
      setError(err.message || 'Kuna tatizo la mtandao, jaribu tena.');
    }
    setLoading(false);
  };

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
        <button onClick={() => navigate('/')} className="w-full max-w-sm py-4 rounded-2xl bg-primary text-primary-foreground font-black text-lg glow-primary mt-6">
          WATCH CHANNELS
        </button>
      </div>
    </div>
  );

  if (step === 'failed') return (
    <div className="min-h-screen bg-background pb-20">
      <Header />
      <div className="flex flex-col items-center justify-center px-6 py-16">
        <div className="w-24 h-24 rounded-full bg-destructive/20 border-2 border-destructive flex items-center justify-center mb-6">
          <span className="text-4xl">✕</span>
        </div>
        <h2 className="text-2xl font-black text-foreground mb-2">Payment Failed</h2>
        <button onClick={() => setStep('select')} className="w-full max-w-sm py-4 rounded-2xl bg-primary text-primary-foreground font-black text-lg glow-primary mt-6">
          TRY AGAIN
        </button>
      </div>
    </div>
  );

  if (step === 'waiting') return (
    <div className="min-h-screen bg-background pb-20">
      <Header />
      <div className="flex flex-col items-center justify-center px-6 py-10">
        <div className="relative w-28 h-28 mb-6">
          <div className="absolute inset-0 rounded-full bg-primary/20 animate-ping" />
          <div className="relative w-28 h-28 rounded-full bg-primary/20 border-2 border-primary flex items-center justify-center">
            <Lock className="w-12 h-12 text-primary" />
          </div>
        </div>
        <h2 className="text-2xl font-black text-foreground mb-1">Kamilisha Malipo</h2>
        <p className="text-muted-foreground text-center text-sm mb-6">Tafadhali angalia simu yako na uweke PIN kuthibitisha malipo.</p>
        
        <div className="w-full max-w-sm cyber-card rounded-2xl p-5 mb-6 text-left border-primary/30">
          <div className="mb-4">
            <p className="text-xs text-muted-foreground">Kifurushi:</p>
            <p className="font-bold text-foreground">{selectedPlan?.name}</p>
          </div>
          <div className="mb-4">
            <p className="text-xs text-muted-foreground">Kiasi cha Kulipia:</p>
            <p className="font-black text-xl text-primary">TZS {formatPrice(selectedPlan?.amount || 0)}</p>
          </div>
          <div className="p-3 bg-muted rounded-xl mb-4 text-center border border-border">
            <p className="text-sm font-bold text-foreground">Weka PIN kwenye simu yako kuthibitisha malipo.</p>
            <p className="text-xs text-muted-foreground mt-1">Ombi la malipo (USSD Push) limetumwa kwenye namba <b>{phone}</b></p>
          </div>
          <div className="space-y-3">
             <div className="flex items-center gap-2 text-xs text-green-400">
               <Check className="w-4 h-4" /> Mfumo unasubiri malipo yako...
             </div>
             <div className="flex items-center gap-2 text-xs text-yellow-400 font-bold">
               <Loader2 className="w-4 h-4 animate-spin" /> Inatafuta majibu (Polling)...
             </div>
          </div>
        </div>
        
        <button onClick={() => setStep('select')} className="text-muted-foreground text-sm hover:underline">Ghairi Malipo</button>
      </div>
    </div>
  );

  if (step === 'phone') return (
    <div className="min-h-screen bg-background pb-20">
      <Header />
      <div className="px-4 py-6 max-w-lg mx-auto">
        <button onClick={() => setStep('select')} className="flex items-center gap-2 text-sm text-muted-foreground mb-6">← Back</button>
        <div className="cyber-card rounded-2xl p-6">
          <h2 className="font-black text-foreground mb-4">Ingiza Namba ya Malipo</h2>
          <div className="mb-4">
            <Label className="text-xs text-muted-foreground mb-1 block">Namba ya Simu</Label>
            <Input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0712 345 678"
              className="bg-muted border-border text-lg"
              type="tel"
              maxLength={10}
            />
          </div>
          {error && <p className="text-destructive text-sm mb-4">{error}</p>}
          <button onClick={handlePay} disabled={loading} className="w-full py-6 bg-primary text-primary-foreground glow-primary font-black text-lg rounded-xl">
            {loading ? 'Inaprocess...' : 'LIPIA SASA'}
          </button>
        </div>
      </div>
    </div>
  );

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
                <div className={`w-9 h-9 rounded-xl ${style.bgClass} flex items-center justify-center mb-3`}>
                  <Icon className={`w-5 h-5 ${style.colorClass}`} />
                </div>
                <p className="font-black text-foreground text-sm">{plan.name}</p>
                <div className="flex items-baseline gap-0.5 mt-0.5">
                  <span className={`text-lg font-black ${style.colorClass}`}>{formatPrice(plan.amount)}</span>
                  <span className="text-[10px] text-muted-foreground"> {plan.currency}</span>
                </div>
              </button>
            );
          })}
        </div>
        )}

        <button
          disabled={!selected}
          onClick={handleProceed}
          className="w-full py-4 rounded-2xl font-black text-lg tracking-wider bg-primary text-primary-foreground glow-primary disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {user ? 'PROCEED TO PAY' : 'REGISTER FIRST'}
        </button>
      </div>
    </div>
  );
}
