import { useEffect, useState, useCallback } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Header from '@/components/Header';
import { Film, Loader2, AlertCircle, RefreshCw, Search, ChevronRight } from 'lucide-react';

/**
 * Native Movies catalog backed by netswahili.com.
 *
 * Movies are scraped on the fly from netswahili.com via a public CORS
 * proxy (proxy.cors.sh), then rendered with native Revontech UI. Users
 * never see netswahili.com branding — only the Revontech experience.
 *
 * The proxy is needed because netswahili.com does not send
 * Access-Control-Allow-Origin headers, so browsers block direct fetches.
 */

const SOURCE_ORIGIN = 'https://netswahili.com';
const CORS_PROXY = 'https://proxy.cors.sh/';
const PROXIED = (url: string) => CORS_PROXY + url;

interface MovieCard {
  slug: string;
  title: string;
  poster: string;
  type: string;
}

/** Parse the netswahili HTML listing into a clean array of movie cards. */
function parseListing(html: string): MovieCard[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  const cards: MovieCard[] = [];
  const seenSlugs = new Set<string>();

  doc.querySelectorAll('.post-card').forEach((card) => {
    // The anchor can be EITHER an ancestor (on /all/latest) OR a child
    // (on the homepage). Handle both layouts.
    const ancestorAnchor = card.closest('a') as HTMLAnchorElement | null;
    const childAnchor = card.querySelector('a[href*="/post/"]') as HTMLAnchorElement | null;
    const linkEl = ancestorAnchor || childAnchor;
    const href = linkEl?.getAttribute('href') || '';
    const slugMatch = href.match(/\/post\/([^/?#]+)/);
    const slug = slugMatch ? slugMatch[1] : '';
    if (!slug || seenSlugs.has(slug)) return;
    seenSlugs.add(slug);

    const imgEl = card.querySelector('img');
    const titleEl = card.querySelector('.post-title');
    const typeEl = card.querySelector('.type');

    cards.push({
      slug,
      title: titleEl?.textContent?.trim() || slug.replace(/-/g, ' '),
      poster: imgEl?.getAttribute('src') || '',
      type: typeEl?.textContent?.trim() || 'Movie',
    });
  });

  return cards;
}

export default function Movies() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [movies, setMovies] = useState<MovieCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState(searchParams.get('q') || '');
  const [refreshKey, setRefreshKey] = useState(0);

  const fetchMovies = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(PROXIED(`${SOURCE_ORIGIN}/`), {
        headers: { 'x-requested-with': 'XMLHttpRequest' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      const parsed = parseListing(html);
      if (parsed.length === 0) {
        throw new Error('Could not parse any movies from the source');
      }
      setMovies(parsed);
    } catch (e: any) {
      console.error('Movies fetch failed:', e);
      setError(e?.message || 'Imeshindwa kupakua movies. Jaribu tena.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMovies();
  }, [fetchMovies, refreshKey]);

  // Filter on search
  const filtered = searchTerm.trim()
    ? movies.filter((m) =>
        m.title.toLowerCase().includes(searchTerm.toLowerCase()),
      )
    : movies;

  return (
    <div className="min-h-screen bg-background pb-24">
      <Header />

      {/* Page hero */}
      <div className="px-3 pt-4 pb-3">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-xl bg-primary/15 flex items-center justify-center">
            <Film className="w-5 h-5 text-primary" />
          </div>
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-black text-foreground leading-none">Movies</h1>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Filamu zilizotafsiriwa Kiswahili
            </p>
          </div>
          <button
            onClick={() => setRefreshKey((k) => k + 1)}
            className="p-2 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Search */}
        <div className="flex items-center gap-2 bg-muted rounded-xl px-3 py-2">
          <Search className="w-4 h-4 text-muted-foreground flex-shrink-0" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              if (e.target.value) {
                setSearchParams({ q: e.target.value });
              } else {
                setSearchParams({});
              }
            }}
            placeholder="Tafuta movie..."
            className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
          />
        </div>
      </div>

      {/* Grid */}
      <div className="px-3">
        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="aspect-[2/3] bg-muted rounded-xl animate-pulse" />
            ))}
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <AlertCircle className="w-12 h-12 text-destructive mb-3" />
            <p className="font-black text-foreground mb-1">Imeshindwa kupakua</p>
            <p className="text-xs text-muted-foreground mb-4 max-w-xs">{error}</p>
            <button
              onClick={() => setRefreshKey((k) => k + 1)}
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground font-bold text-sm glow-primary"
            >
              <RefreshCw className="w-3.5 h-3.5 inline mr-2" />
              Jaribu Tena
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <Film className="w-12 h-12 text-muted-foreground/30 mb-3" />
            <p className="font-bold text-muted-foreground">
              {searchTerm ? 'Hakuna movie inayolingana' : 'Hakuna movies'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
            {filtered.map((movie) => (
              <Link
                key={movie.slug}
                to={`/movies/${movie.slug}`}
                className="cyber-card rounded-xl overflow-hidden cursor-pointer group relative flex flex-col"
              >
                <div className="absolute top-2 right-2 z-10 text-[9px] font-black px-1.5 py-0.5 rounded-full bg-primary/90 text-primary-foreground">
                  {movie.type.toUpperCase()}
                </div>
                <div className="w-full aspect-[2/3] bg-muted/30 overflow-hidden relative">
                  {movie.poster ? (
                    <img
                      src={movie.poster}
                      alt={movie.title}
                      loading="lazy"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display = 'none';
                      }}
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Film className="w-10 h-10 text-muted-foreground opacity-40" />
                    </div>
                  )}
                </div>
                <div className="px-3 py-2.5 border-t border-border">
                  <p className="text-[12px] font-bold text-foreground leading-tight line-clamp-2">
                    {movie.title}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>

      {/* Footer credit */}
      <div className="px-4 pt-8 pb-2 text-center">
        <p className="text-[10px] text-muted-foreground">
          Movies catalog from{' '}
          <a
            href={SOURCE_ORIGIN}
            target="_blank"
            rel="noreferrer"
            className="text-primary hover:underline font-bold"
          >
            netswahili.com
          </a>
        </p>
      </div>
    </div>
  );
}
