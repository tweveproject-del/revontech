import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { Bell, User, LogOut, Menu, X, Home, CreditCard, Info, Youtube, MessageCircle, Search, Download, Smartphone, Film } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, query, where, orderBy, limit, getDocs, doc, setDoc, getDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { formatDistanceToNow } from 'date-fns';

interface Notification {
  id: string; title: string; message: string; created_at: any;
  is_read: boolean; un_id?: string;
}

export default function Header() {
  const { user, profile, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [showNotif, setShowNotif] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [settings, setSettings] = useState<{ whatsapp_url: string; youtube_url: string } | null>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  useEffect(() => { if (user) fetchNotifications(); }, [user]);

  useEffect(() => {
    const fetchSettings = async () => {
      try {
        const q = query(collection(db, 'settings'), limit(1));
        const snap = await getDocs(q);
        if (!snap.empty) {
          setSettings(snap.docs[0].data() as any);
        }
      } catch (error) {
        console.error("Error fetching settings:", error);
      }
    };
    fetchSettings();
  }, []);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setShowNotif(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useEffect(() => {
    if (showSearch && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [showSearch]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      navigate(`/?search=${encodeURIComponent(searchQuery.trim())}`);
      setShowSearch(false);
      setSearchQuery('');
    }
  };

  const fetchNotifications = async () => {
    if (!user) return;
    try {
      const allNotifsQuery = query(collection(db, 'notifications'), orderBy('created_at', 'desc'), limit(20));
      const allNotifsSnap = await getDocs(allNotifsQuery);
      const allNotifs = allNotifsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));

      const userNotifsQuery = query(collection(db, 'user_notifications'), where('user_id', '==', user.uid));
      const userNotifsSnap = await getDocs(userNotifsQuery);
      const userNotifs = userNotifsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));

      const readMap = new Map((userNotifs as any[]).map((un: any) => [un.notification_id, un]));
      setNotifications((allNotifs as any[])
        .map((n: any) => ({
          ...n, 
          is_read: readMap.has(n.id) ? (readMap.get(n.id) as any).is_read : false, 
          is_deleted: readMap.has(n.id) ? (readMap.get(n.id) as any).is_deleted : false,
          un_id: (readMap.get(n.id) as any)?.id,
        }))
        .filter(n => !n.is_deleted)
      );
    } catch (error) {
      console.error("Error fetching notifications:", error);
    }
  };

  const markAllRead = async () => {
    if (!user) return;
    const unread = notifications.filter((n) => !n.is_read);
    for (const n of unread) {
      const unId = `${user.uid}_${n.id}`;
      await setDoc(doc(db, 'user_notifications', unId), { 
        user_id: user.uid, 
        notification_id: n.id, 
        is_read: true 
      });
    }
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
  };

  return (
    <>
      <header className="sticky top-0 z-50 bg-background/95 backdrop-blur-sm border-b border-border">
        <div className="flex items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <button onClick={() => setShowMenu(true)} className="p-1 -ml-1 rounded-full hover:bg-muted transition-colors text-foreground">
              <Menu className="w-6 h-6" />
            </button>
            <Link to="/" className="flex items-center gap-2.5">
              {/* Logo mark */}
              <div className="w-10 h-10 rounded-xl bg-primary flex items-center justify-center glow-primary overflow-hidden">
                <img src="/logo.jpg" alt="RT" className="w-full h-full object-cover" />
              </div>
              <div className="flex flex-col leading-none">
                <span className="text-[13px] font-black tracking-widest text-primary text-glow-primary uppercase">REVONTECH</span>
                <span className="text-[9px] font-bold tracking-[0.2em] text-secondary uppercase">TV</span>
              </div>
            </Link>
          </div>

        <div className="flex items-center gap-2">
          {/* Search Icon */}
          <button
            onClick={() => setShowSearch(true)}
            className="p-2 rounded-full hover:bg-muted transition-colors text-foreground"
            aria-label="Search channels"
          >
            <Search className="w-5 h-5" />
          </button>

          {user && (
            <div ref={notifRef} className="relative">
              <button
                onClick={() => navigate('/notifications')}
                className="relative p-2 rounded-full hover:bg-muted transition-colors"
              >
                <Bell className="w-5 h-5 text-foreground" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 bg-destructive text-destructive-foreground text-[10px] font-black w-4 h-4 rounded-full flex items-center justify-center">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

            </div>
          )}

          {user ? (
            <Link to="/profile" className="flex items-center gap-1.5 p-1.5 rounded-full hover:bg-muted transition-colors">
              {profile?.avatar_url ? (
                <img src={profile.avatar_url} alt="avatar" className="w-7 h-7 rounded-full object-cover border border-primary/50" />
              ) : (
                <div className="w-7 h-7 rounded-full bg-primary/20 border border-primary/50 flex items-center justify-center">
                  <User className="w-4 h-4 text-primary" />
                </div>
              )}
            </Link>
          ) : (
            <Link to="/login" className="text-sm font-bold px-3 py-1.5 rounded-full bg-primary text-primary-foreground hover:bg-primary/80 transition-colors">
              Login
            </Link>
          )}
        </div>
        </div>

        {/* Search Expand Bar */}
        {showSearch && (
          <div className="px-4 pb-3 animate-in slide-in-from-top-2 duration-200">
            <form onSubmit={handleSearchSubmit} className="flex items-center gap-2 bg-muted rounded-xl px-3 py-2">
              <Search className="w-4 h-4 text-muted-foreground flex-shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tafuta kituo..."
                className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
              />
              <button
                type="button"
                onClick={() => { setShowSearch(false); setSearchQuery(''); }}
                className="p-0.5 rounded-full hover:bg-background/50 transition-colors text-muted-foreground"
              >
                <X className="w-4 h-4" />
              </button>
            </form>
          </div>
        )}
      </header>

      {/* Slide Menu Drawer */}
      {showMenu && (
        <div className="fixed inset-0 z-[100] flex">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200" onClick={() => setShowMenu(false)} />
          <div className="relative w-72 max-w-[80vw] h-full bg-background border-r border-border flex flex-col pt-6 shadow-2xl animate-in slide-in-from-left duration-300">
            <button onClick={() => setShowMenu(false)} className="absolute top-4 right-4 p-2 rounded-full hover:bg-muted text-foreground">
              <X className="w-5 h-5" />
            </button>
            <div className="px-6 mb-8 mt-2 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-primary flex items-center justify-center glow-primary overflow-hidden">
                <img src="/logo.jpg" alt="RT" className="w-full h-full object-cover" />
              </div>
              <div className="flex flex-col leading-none">
                <span className="text-[13px] font-black tracking-widest text-primary uppercase">REVONTECH</span>
                <span className="text-[9px] font-bold tracking-[0.2em] text-secondary uppercase">TV</span>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto py-4">
              <nav className="space-y-1 px-3">
                {[
                  { to: '/', icon: Home, label: 'Nyumbani' },
                  { to: '/movies', icon: Film, label: 'Movies' },
                  { to: '/notifications', icon: Bell, label: 'Arifa' },
                  { to: '/payment', icon: CreditCard, label: 'Lipia' },
                  { to: '/profile', icon: User, label: 'Profile' },
                  { to: '/about', icon: Info, label: 'Kuhusu Sisi' },
                  { to: '/app', icon: Smartphone, label: 'Pakua App Yetu' },
                ].map((item) => {
                  const active = location.pathname === item.to;
                  return (
                    <Link
                      key={item.to}
                      onClick={() => setShowMenu(false)}
                      to={item.to}
                      className={`flex items-center gap-4 px-4 py-3 rounded-xl font-bold transition-colors ${active ? 'bg-primary/20 text-primary glow-cyan' : 'hover:bg-muted text-foreground'}`}
                    >
                      <item.icon className={`w-5 h-5 ${active ? 'text-primary' : 'text-muted-foreground'}`} /> {item.label}
                    </Link>
                  )
                })}
              </nav>

              <div className="mt-8 px-6">
                <div className="space-y-3">
                  {settings?.whatsapp_url && (
                    <a href={settings.whatsapp_url} target="_blank" rel="noreferrer" className="flex items-center gap-3 w-full py-2.5 px-4 rounded-xl bg-green-500/10 hover:bg-green-500/20 text-green-500 font-bold transition-colors border border-green-500/20">
                      <MessageCircle className="w-5 h-5" /> 
                      <span className="flex-1 text-sm text-left">WhatsApp Channel</span>
                    </a>
                  )}
                  {settings?.youtube_url && (
                    <a href={settings.youtube_url} target="_blank" rel="noreferrer" className="flex items-center gap-3 w-full py-2.5 px-4 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-500 font-bold transition-colors border border-red-500/20">
                      <Youtube className="w-5 h-5" /> YouTube Channel
                    </a>
                  )}
                </div>
              </div>
            </div>
            
            <div className="p-6 border-t border-border">
              <p className="text-xs text-muted-foreground font-bold">© 2026 REVONTECH TV</p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
