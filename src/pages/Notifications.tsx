import { useState, useEffect } from 'react';
import { collection, query, where, orderBy, limit, getDocs, doc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import Header from '@/components/Header';
import { Bell, Clock, CheckCheck, ChevronRight, Trash2 } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { Button } from '@/components/ui/button';

interface Notification {
  id: string;
  title: string;
  message: string;
  created_at: any;
  is_read: boolean;
  is_deleted: boolean;
}

export default function Notifications() {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (user) fetchNotifications();
  }, [user]);

  const fetchNotifications = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const allNotifsQuery = query(collection(db, 'notifications'), orderBy('created_at', 'desc'), limit(50));
      const allNotifsSnap = await getDocs(allNotifsQuery);
      const allNotifs = allNotifsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));

      const userNotifsQuery = query(collection(db, 'user_notifications'), where('user_id', '==', user.uid));
      const userNotifsSnap = await getDocs(userNotifsQuery);
      const userNotifs = userNotifsSnap.docs.map(doc => doc.data());
      
      const statusMap = new Map(userNotifs.map((un: any) => [un.notification_id, { is_read: un.is_read, is_deleted: un.is_deleted }]));

      const processed = (allNotifs as any[])
        .map(n => {
          const status = statusMap.get(n.id) || { is_read: false, is_deleted: false };
          return {
            ...n,
            is_read: status.is_read,
            is_deleted: status.is_deleted
          };
        })
        .filter(n => !n.is_deleted);

      setNotifications(processed);
    } catch (error) {
      console.error("Error fetching notifications:", error);
    }
    setLoading(false);
  };

  const markAllRead = async () => {
    if (!user || notifications.length === 0) return;
    try {
      for (const n of notifications) {
        if (!n.is_read) {
          const unId = `${user.uid}_${n.id}`;
          await setDoc(doc(db, 'user_notifications', unId), {
            user_id: user.uid,
            notification_id: n.id,
            is_read: true,
            is_deleted: false
          }, { merge: true });
        }
      }
      setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
    } catch (error) {
      console.error("Error marking all read:", error);
    }
  };

  const deleteNotification = async (notifId: string) => {
    if (!user) return;
    try {
      const unId = `${user.uid}_${notifId}`;
      await setDoc(doc(db, 'user_notifications', unId), {
        user_id: user.uid,
        notification_id: notifId,
        is_deleted: true
      }, { merge: true });
      setNotifications(prev => prev.filter(n => n.id !== notifId));
    } catch (error) {
      console.error("Error deleting notification:", error);
    }
  };

  const deleteAll = async () => {
    if (!user || !confirm('Futa historia yote ya arifa?')) return;
    try {
      for (const n of notifications) {
        const unId = `${user.uid}_${n.id}`;
        await setDoc(doc(db, 'user_notifications', unId), {
          user_id: user.uid,
          notification_id: n.id,
          is_deleted: true
        }, { merge: true });
      }
      setNotifications([]);
    } catch (error) {
      console.error("Error deleting all:", error);
    }
  };

  return (
    <div className="min-h-screen bg-background pb-20">
      <Header />
      
      <div className="max-w-2xl mx-auto px-4 py-6">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-primary/10 rounded-xl">
              <Bell className="w-6 h-6 text-primary glow-cyan" />
            </div>
            <h1 className="text-xl font-black text-foreground">Arifa Zako</h1>
          </div>
          <div className="flex items-center gap-2">
            {notifications.some(n => !n.is_read) && (
              <Button 
                variant="ghost" 
                size="sm" 
                onClick={markAllRead}
                className="text-primary hover:text-primary/80 text-xs font-bold"
              >
                <CheckCheck className="w-4 h-4 mr-1.5" /> Soma Zote
              </Button>
            )}
            {notifications.length > 0 && (
              <Button 
                variant="ghost" 
                size="sm" 
                onClick={deleteAll}
                className="text-destructive hover:text-destructive/80 text-xs font-bold"
              >
                <Trash2 className="w-4 h-4 mr-1.5" /> Futa Zote
              </Button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3, 4].map(i => (
              <div key={i} className="h-24 bg-muted rounded-2xl animate-pulse" />
            ))}
          </div>
        ) : notifications.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="w-20 h-20 rounded-full bg-muted flex items-center justify-center mb-4">
              <Bell className="w-10 h-10 text-muted-foreground opacity-20" />
            </div>
            <h3 className="font-bold text-foreground">Hakuna Arifa</h3>
            <p className="text-sm text-muted-foreground mt-1">Hujapokea arifa yoyote kwa sasa.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {notifications.map((n) => {
              const date = n.created_at?.toDate ? n.created_at.toDate() : new Date(n.created_at);
              return (
                <div 
                  key={n.id} 
                  className={`cyber-card rounded-2xl p-4 transition-all duration-300 border-l-4 group ${
                    !n.is_read ? 'border-l-primary bg-primary/5' : 'border-l-transparent opacity-80'
                  }`}
                >
                  <div className="flex items-start gap-4">
                    <div className={`mt-1 w-2 h-2 rounded-full flex-shrink-0 ${!n.is_read ? 'bg-primary glow-cyan' : 'bg-muted'}`} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <h3 className={`font-black text-sm truncate ${!n.is_read ? 'text-foreground' : 'text-muted-foreground'}`}>
                          {n.title}
                        </h3>
                        <div className="flex items-center gap-1 text-[10px] text-muted-foreground whitespace-nowrap">
                          <Clock className="w-3 h-3" />
                          {formatDistanceToNow(date, { addSuffix: true })}
                        </div>
                      </div>
                      <p className={`text-sm leading-relaxed ${!n.is_read ? 'text-foreground/90' : 'text-muted-foreground/80'}`}>
                        {n.message}
                      </p>
                    </div>
                    <button 
                      onClick={() => deleteNotification(n.id)}
                      className="p-2 rounded-lg hover:bg-destructive/10 text-muted-foreground/40 hover:text-destructive transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
