import { useEffect, useState, useCallback } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import Header from '@/components/Header';
import { ChevronLeft, Play, Film, AlertCircle, Loader2, RefreshCw, ExternalLink } from 'lucide-react';

const SOURCE_ORIGIN = 'https://netswahili.com';
const CORS_PROXY = 'https://proxy.cors.sh/';
const PROXIED = (url: string) => CORS_PROXY + url;

interface Episode {
  title: string;
  driveId: string;
}

interface MovieDetailData {
  title: string;
  poster: string;
  description: string;
  episodes: Episode[];
  related: Array<{ slug: string; title: string; poster: string }>;
}

/** Parse a netswahili movie page (HTML) into structured data. */
function parseMoviePage(html: string): MovieDetailData {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  const title =
    doc.querySelector('.movie-details h1')?.textContent?.trim() ||
    doc.querySelector('h1')?.textContent?.trim() ||
    'Movie';

  const poster =
    doc.querySelector('.details-image img')?.getAttribute('src') ||
    doc.querySelector('img')?.getAttribute('src') ||
    '';

  const description =
    doc.querySelector('.details-description')?.textContent?.trim() || '';

  // Episodes are inside .list-epsode divs with onclick="startDownload('DRIVE_URL', 'Episode N')"
  const episodes: Episode[] = [];
  doc.querySelectorAll('.list-epsode').forEach((el) => {
    const onclick = el.getAttribute('onclick') || '';
    const driveMatch = onclick.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
    const titleMatch = onclick.match(/,\s*['"]([^'"]+)['"]/);
    if (driveMatch) {
      episodes.push({
        title:
          titleMatch?.[1] ||
          el.querySelector('.epsodes-number')?.textContent?.trim() ||
          `Episode ${episodes.length + 1}`,
        driveId: driveMatch[1],
      });
    }
  });

  // Related movies (other cards on the page) — handle both anchor layouts
  const related: MovieDetailData['related'] = [];
  const seenRelated = new Set<string>();
  doc.querySelectorAll('.latest-grid .post-card').forEach((card) => {
    const ancestorAnchor = card.closest('a') as HTMLAnchorElement | null;
    const childAnchor = card.querySelector('a[href*="/post/"]') as HTMLAnchorElement | null;
    const link = ancestorAnchor || childAnchor;
    const href = link?.getAttribute('href') || '';
    const slugMatch = href.match(/\/post\/([^/?#]+)/);
    const slug = slugMatch?.[1];
    if (!slug || seenRelated.has(slug)) return;
    seenRelated.add(slug);
    related.push({
      slug,
      title: card.querySelector('.post-title')?.textContent?.trim() || slug,
      poster: card.querySelector('img')?.getAttribute('src') || '',
    });
  });

  return { title, poster, description, episodes, related };
}

export default function MovieDetail() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();

  const [data, setData] = useState<MovieDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedEpisode, setSelectedEpisode] = useState<Episode | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const fetchMovie = useCallback(async () => {
    if (!slug) return;
    setLoading(true);
    setError(null);
    setSelectedEpisode(null);
    try {
      const res = await fetch(PROXIED(`${SOURCE_ORIGIN}/post/${slug}`), {
        headers: { 'x-requested-with': 'XMLHttpRequest' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      const parsed = parseMoviePage(html);
      setData(parsed);
      // Auto-select first episode for instant playback
      if (parsed.episodes.length > 0) {
        setSelectedEpisode(parsed.episodes[0]);
      }
    } catch (e: any) {
      console.error('Movie fetch failed:', e);
      setError(e?.message || 'Imeshindwa kupakua movie.');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    fetchMovie();
  }, [fetchMovie, refreshKey]);

  return (
    <div className="min-h-screen bg-background pb-24">
      <Header />

      <div className="max-w-5xl mx-auto">
        {/* Top bar */}
        <div className="sticky top-[61px] z-30 bg-background/95 backdrop-blur-sm border-b border-border px-3 py-2 flex items-center gap-2">
          <button
            onClick={() => navigate('/movies')}
            className="p-1.5 rounded-full hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <span className="text-xs font-bold text-muted-foreground">Rudi kwa Movies</span>
          <div className="flex-1" />
          {data && (
            <a
              href={`${SOURCE_ORIGIN}/post/${slug}`}
              target="_blank"
              rel="noreferrer"
              className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
              title="Source"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
          )}
        </div>

        {loading ? (
          <div className="px-4 pt-6">
            <div className="aspect-video bg-muted rounded-2xl animate-pulse mb-4" />
            <div className="h-6 bg-muted rounded-md w-3/4 mb-2 animate-pulse" />
            <div className="h-4 bg-muted rounded-md w-1/2 animate-pulse" />
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-20 text-center px-4">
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
        ) : data ? (
          <>
            {/* Video player */}
            <div className="bg-black">
              {selectedEpisode ? (
                <div className="relative w-full aspect-video">
                  <iframe
                    key={selectedEpisode.driveId}
                    src={`https://drive.google.com/file/d/${selectedEpisode.driveId}/preview`}
                    title={selectedEpisode.title}
                    className="absolute inset-0 w-full h-full"
                    allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                    allowFullScreen
                    referrerPolicy="no-referrer"
                  />
                </div>
              ) : (
                <div
                  className="relative w-full aspect-video flex items-center justify-center bg-cover bg-center"
                  style={data.poster ? { backgroundImage: `url(${data.poster})` } : undefined}
                >
                  <div className="absolute inset-0 bg-black/60" />
                  <p className="relative text-muted-foreground text-sm">Hakuna episode</p>
                </div>
              )}
            </div>

            {/* Info */}
            <div className="px-4 py-5">
              <h1 className="text-lg sm:text-xl font-black text-foreground leading-tight mb-1">
                {data.title}
              </h1>
              {selectedEpisode && (
                <p className="text-xs text-primary font-bold mb-3">
                  Inacheza: {selectedEpisode.title}
                </p>
              )}
              {data.description && (
                <p className="text-sm text-muted-foreground leading-relaxed mb-4">
                  {data.description}
                </p>
              )}

              {/* Episode list */}
              {data.episodes.length > 0 && (
                <div className="mb-6">
                  <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest mb-2">
                    Episodes ({data.episodes.length})
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2">
                    {data.episodes.map((ep) => {
                      const active = selectedEpisode?.driveId === ep.driveId;
                      return (
                        <button
                          key={ep.driveId}
                          onClick={() => setSelectedEpisode(ep)}
                          className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold transition-colors text-left ${
                            active
                              ? 'bg-primary text-primary-foreground glow-primary'
                              : 'bg-muted hover:bg-muted/70 text-foreground'
                          }`}
                        >
                          <Play className={`w-3.5 h-3.5 flex-shrink-0 ${active ? '' : 'text-primary'}`} />
                          <span className="truncate flex-1">{ep.title}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Related */}
              {data.related.length > 0 && (
                <div>
                  <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest mb-2">
                    Movies Nyingine
                  </p>
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
                    {data.related.slice(0, 10).map((r) => (
                      <Link
                        key={r.slug}
                        to={`/movies/${r.slug}`}
                        className="cyber-card rounded-xl overflow-hidden cursor-pointer group flex flex-col"
                      >
                        <div className="w-full aspect-[2/3] bg-muted/30 overflow-hidden">
                          {r.poster && (
                            <img
                              src={r.poster}
                              alt={r.title}
                              loading="lazy"
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                            />
                          )}
                        </div>
                        <div className="px-2 py-1.5 border-t border-border">
                          <p className="text-[11px] font-bold text-foreground line-clamp-2 leading-tight">
                            {r.title}
                          </p>
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
