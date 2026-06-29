import { useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { collection, query, getDocs, doc, getDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { Tv2, AlertCircle, Film } from 'lucide-react';
import Header from '@/components/Header';
import ChannelSlider from '@/components/ChannelSlider';

interface Channel {
  id: string;
  name: string;
  img_url: string | null;
  is_free: boolean;
  category: string;
  sort_order?: number;
  active?: boolean;
}

function ChannelCard({ ch }: { ch: Channel }) {
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgError, setImgError] = useState(false);

  return (
    <Link to={`/player/${ch.id}`} className="cyber-card rounded-xl overflow-hidden cursor-pointer group relative flex flex-col">
      <div className="absolute top-2 left-2 z-10 flex items-center gap-1 bg-destructive/90 backdrop-blur-sm text-destructive-foreground text-[9px] font-black px-1.5 py-0.5 rounded-full">
        <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse inline-block" />
        LIVE
      </div>
      {ch.is_free && (
        <div className="absolute top-2 right-2 z-10 text-[9px] font-black px-1.5 py-0.5 rounded-full bg-primary/90 text-primary-foreground">
          FREE
        </div>
      )}
      <div className="w-full aspect-[4/5] bg-muted/30 overflow-hidden relative">
        {!imgLoaded && !imgError && (
          <div className="absolute inset-0 bg-muted animate-pulse" />
        )}
        {ch.img_url && !imgError ? (
          <img
            src={ch.img_url}
            alt={ch.name}
            loading="lazy"
            onLoad={() => setImgLoaded(true)}
            onError={() => setImgError(true)}
            className={`w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 ${imgLoaded ? 'opacity-100' : 'opacity-0'}`}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <Tv2 className="w-10 h-10 text-muted-foreground opacity-40" />
          </div>
        )}
      </div>
      <div className="px-3 py-2.5 border-t border-border">
        <p className="text-[13px] font-bold text-foreground truncate leading-tight">{ch.name}</p>
      </div>
    </Link>
  );
}

export default function Index() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [categories, setCategories] = useState<string[]>(['All']);
  const [supportNumber, setSupportNumber] = useState<string>('');
  const [searchParams] = useSearchParams();
  const searchQuery = searchParams.get('search') || '';

  useEffect(() => { 
    fetchChannels(); 
    fetchSettings();
  }, []);

  const fetchSettings = async () => {
    try {
      const docRef = doc(db, 'settings', 'general_settings');
      const docSnap = await getDoc(docRef);
      if (docSnap.exists()) {
        setSupportNumber(docSnap.data().support_number || '');
      }
    } catch (err) {
      console.error("Error fetching settings:", err);
    }
  };

  const fetchChannels = async () => {
    if (!db) { setLoading(false); return; }
    setLoading(true);
    try {
      // Simplified query to avoid index requirements
      const q = query(collection(db, 'channels'));
      const querySnapshot = await getDocs(q);
      const fetched: Channel[] = [];
      
      querySnapshot.forEach((doc) => {
        const data = doc.data();
        if (data.active !== false) {
          fetched.push({ id: doc.id, ...data } as Channel);
        }
      });
      
      // Sort manually in JS
      fetched.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
      
      setChannels(fetched);
      const cats = ['All', ...new Set(fetched.map(ch => ch.category || 'General'))];
      setCategories(cats);
    } catch (error) {
      console.error("Error fetching channels:", error);
    }
    setLoading(false);
  };

  const filteredChannels = channels.filter(ch => {
    const matchesCategory = selectedCategory === 'All' || (ch.category || 'General') === selectedCategory;
    const matchesSearch = !searchQuery || ch.name.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  if (!db) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center p-6 text-center">
        <AlertCircle className="w-16 h-16 text-primary mb-4 animate-pulse" />
        <h1 className="text-2xl font-black text-foreground mb-2">Setup Required</h1>
        <p className="text-muted-foreground max-w-sm">Please check your Firebase configuration.</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background pb-20">
      <Header />
      {!searchQuery && <ChannelSlider />}

      {/* Movies CTA banner — links to /movies */}
      {!searchQuery && (
        <Link
          to="/movies"
          className="block mx-3 mt-3 mb-2 rounded-2xl overflow-hidden border border-primary/30 bg-gradient-to-r from-primary/10 via-primary/5 to-transparent hover:from-primary/20 transition-colors active:scale-[0.99]"
        >
          <div className="flex items-center gap-3 px-4 py-3">
            <div className="w-10 h-10 rounded-xl bg-primary/20 flex items-center justify-center flex-shrink-0">
              <Film className="w-5 h-5 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-black text-sm text-foreground">Movies Mpya</p>
              <p className="text-[11px] text-muted-foreground">Filamu zilizotafsiriwa Kiswahili · Bonyeza kuangalia</p>
            </div>
            <div className="text-primary text-xs font-black px-2 py-1 rounded-lg bg-primary/10 border border-primary/30 flex-shrink-0">
              FUNGUA →
            </div>
          </div>
        </Link>
      )}

      {/* Search Results Banner */}
      {searchQuery && (
        <div className="px-3 pt-4 pb-1 flex items-center gap-2">
          <div className="w-1 h-5 bg-primary rounded-full glow-primary" />
          <h2 className="text-sm font-black tracking-widest text-foreground uppercase">
            Matokeo: "{searchQuery}"
          </h2>
          <Link to="/" className="ml-auto text-xs text-primary font-bold hover:underline">
            Futa
          </Link>
        </div>
      )}

      {/* Category Chips */}
      {!loading && !searchQuery && categories.length > 1 && (
        <div className="flex gap-2 px-3 pb-2 overflow-x-auto no-scrollbar scroll-smooth">
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => setSelectedCategory(cat)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all duration-200 ${
                selectedCategory === cat 
                  ? 'bg-primary text-primary-foreground shadow-lg shadow-primary/20' 
                  : 'bg-muted text-muted-foreground hover:bg-muted/80'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      )}

      <div className="px-3 py-4">
        <div className="flex items-center gap-2 mb-4">
          <div className="w-1 h-5 bg-primary rounded-full glow-primary" />
          <h2 className="text-sm font-black tracking-widest text-foreground uppercase">
            {searchQuery ? `Matokeo ya Utafutaji` : selectedCategory === 'All' ? 'All Channels' : selectedCategory}
          </h2>
        </div>

        {loading ? (
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-8 gap-3 sm:gap-4 animate-pulse">
            {[1, 2, 3, 4, 5, 6, 7, 8].map(i => (
              <div key={i} className="aspect-[4/5] bg-muted rounded-xl" />
            ))}
          </div>
        ) : filteredChannels.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
            <Tv2 className="w-12 h-12 mb-3 opacity-30" />
            <p className="text-sm">Hakuna vituo bado</p>
          </div>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-8 gap-3 sm:gap-4">
            {filteredChannels.map((ch) => (
              <ChannelCard key={ch.id} ch={ch} />
            ))}
          </div>
        )}
      </div>

      {supportNumber && (
        <a
          href={`https://wa.me/${supportNumber.replace(/\D/g, '')}`}
          target="_blank"
          rel="noreferrer"
          className="fixed bottom-16 right-4 z-50 p-3 bg-green-500 text-white rounded-full shadow-xl shadow-green-500/30 hover:scale-110 transition-transform flex items-center justify-center animate-bounce"
        >
          <svg 
            xmlns="http://www.w3.org/2000/svg" 
            viewBox="0 0 24 24" 
            className="w-7 h-7"
            fill="currentColor"
          >
            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.885-9.885 9.885m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/>
          </svg>
        </a>
      )}
    </div>
  );
}
