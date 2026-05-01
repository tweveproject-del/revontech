import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { collection, query, getDocs } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { Tv2, AlertCircle } from 'lucide-react';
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

  useEffect(() => { fetchChannels(); }, []);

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

  const filteredChannels = selectedCategory === 'All' 
    ? channels 
    : channels.filter(ch => (ch.category || 'General') === selectedCategory);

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
      <ChannelSlider />

      {/* Category Chips */}
      {!loading && categories.length > 1 && (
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
            {selectedCategory === 'All' ? 'All Channels' : selectedCategory}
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
    </div>
  );
}
