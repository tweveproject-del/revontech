import { useEffect, useState } from 'react';
import { collection, query, orderBy, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import AdminLayout from '@/components/AdminLayout';
import { RefreshCw, CheckCircle, XCircle, Clock, TrendingUp, DollarSign } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';

export default function AdminPayments() {
  const [payments, setPayments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState({ revenue: 0, active: 0, pending: 0, failed: 0, total: 0 });

  useEffect(() => {
    const q = query(collection(db, 'subscriptions'), orderBy('created_at', 'desc'));
    
    const unsubscribe = onSnapshot(q, (snapshot) => {
      let revenue = 0;
      let active = 0;
      let pending = 0;
      let failed = 0;
      let total = 0;

      const data = snapshot.docs.map(doc => {
        const item = doc.data();
        total++;
        
        const isManual = item.is_manual === true || item.gateway === 'manual' || (
          !item.gateway && !item.tran_id && !item.tranID && !item.order_id && !item.palm_order_id && !item.sonic_order_id && !item.snippe_reference && !item.snippe_order_id && !item.reference
        );

        if (item.status === 'active') {
          active++;
          if (!isManual) {
            revenue += (item.amount || 0);
          }
        } else if (item.status === 'pending') {
          pending++;
        } else if (item.status === 'failed') {
          failed++;
        }
        return { id: doc.id, ...item, isManual };
      });

      setStats({ revenue, active, pending, failed, total });
      setPayments(data);
      setLoading(false);
    }, (err) => {
      console.error(err);
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const formatPrice = (price: number) => {
    return price?.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  };

  const getStatusBadge = (status: string) => {
    if (status === 'active') return <span className="bg-green-500/10 text-green-500 px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1"><CheckCircle className="w-3 h-3"/> Active</span>;
    if (status === 'pending') return <span className="bg-yellow-500/10 text-yellow-500 px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1"><Clock className="w-3 h-3"/> Pending</span>;
    if (status === 'failed') return <span className="bg-red-500/10 text-red-500 px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1"><XCircle className="w-3 h-3"/> Failed</span>;
    return <span className="bg-muted text-muted-foreground px-3 py-1 rounded-full text-xs font-bold">{status}</span>;
  };

  if (loading) {
    return (
      <AdminLayout>
        <div className="p-8 flex items-center justify-center text-muted-foreground">
          <RefreshCw className="w-6 h-6 animate-spin mr-2" /> Inapakia miamala...
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout>
      <div className="mb-6">
        <h1 className="text-xl font-black tracking-wide text-foreground">Ripoti ya Malipo</h1>
        <p className="text-sm text-muted-foreground">Uchambuzi kamili wa miamala na mapato.</p>
      </div>

      {/* Analytics Cards */}
      <div className="grid grid-cols-2 gap-3 mb-8">
        <div className="cyber-card rounded-2xl p-4 flex flex-col gap-3 bg-gradient-to-br from-green-500/10 to-transparent border-green-500/30">
          <div className="flex items-center justify-between">
            <div className="p-2 bg-green-500/20 rounded-xl">
              <DollarSign className="w-5 h-5 text-green-500" />
            </div>
            <TrendingUp className="w-4 h-4 text-green-500" />
          </div>
          <div>
            <p className="text-2xl font-black text-foreground">TZS {formatPrice(stats.revenue)}</p>
            <p className="text-xs text-muted-foreground">Jumla ya Mapato</p>
          </div>
        </div>

        <div className="cyber-card rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="p-2 bg-primary/10 rounded-xl">
              <CheckCircle className="w-5 h-5 text-primary" />
            </div>
          </div>
          <div>
            <p className="text-2xl font-black text-foreground">{stats.active}</p>
            <p className="text-xs text-muted-foreground">Malipo Yaliyokamilika</p>
          </div>
        </div>

        <div className="cyber-card rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="p-2 bg-yellow-500/10 rounded-xl">
              <Clock className="w-5 h-5 text-yellow-500" />
            </div>
          </div>
          <div>
            <p className="text-2xl font-black text-foreground">{stats.pending}</p>
            <p className="text-xs text-muted-foreground">Miamala Inayosubiri (Pending)</p>
          </div>
        </div>

        <div className="cyber-card rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="p-2 bg-red-500/10 rounded-xl">
              <XCircle className="w-5 h-5 text-red-500" />
            </div>
          </div>
          <div>
            <p className="text-2xl font-black text-foreground">{stats.failed}</p>
            <p className="text-xs text-muted-foreground">Miamala Iliyofeli</p>
          </div>
        </div>
      </div>

      {/* Transactions List */}
      <h2 className="text-sm font-black text-muted-foreground uppercase tracking-widest mb-4">Miamala Yote ({stats.total})</h2>
      <div className="space-y-3">
        {payments.map(payment => (
          <div key={payment.id} className="cyber-card p-4 rounded-2xl flex flex-col gap-3">
            <div className="flex justify-between items-start">
              <div>
                <p className="font-bold text-sm text-foreground">{payment.phone || 'Namba Haijulikani'}</p>
                <p className="text-xs text-muted-foreground">
                  Kifurushi: <span className="font-bold text-primary">{payment.plan || 'N/A'}</span>
                  {payment.isManual && (
                    <span className="ml-2 bg-yellow-500/10 text-yellow-500 border border-yellow-500/20 px-1.5 py-0.5 rounded text-[9px] font-black uppercase">Manual</span>
                  )}
                </p>
              </div>
              <div className="text-right">
                <p className="font-black text-foreground">TZS {formatPrice(payment.amount || 0)}</p>
                <p className="text-[10px] text-muted-foreground mt-0.5">
                  {payment.created_at ? formatDistanceToNow(payment.created_at.toDate(), { addSuffix: true }) : 'Sasa hivi'}
                </p>
              </div>
            </div>
            <div className="flex justify-between items-center pt-3 border-t border-border">
              <div className="text-xs text-muted-foreground truncate w-32">
                ID: {payment.id}
              </div>
              <div>{getStatusBadge(payment.status)}</div>
            </div>
          </div>
        ))}
        {payments.length === 0 && (
          <div className="p-8 text-center text-muted-foreground cyber-card rounded-2xl border border-dashed">
            Hakuna miamala yoyote iliyopatikana.
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
