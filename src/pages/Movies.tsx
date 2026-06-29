import { useState, useRef, useEffect } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import Header from '@/components/Header';
import { Film, ExternalLink, RefreshCw, ChevronLeft, AlertCircle } from 'lucide-react';

const NETSWAHILI_BASE = 'https://netswahili.com';

/**
 * Movies page — embeds netswahili.com inside the Revontech shell so users
 * can browse and watch translated Swahili movies without leaving the app.
 *
 * Movies are served by netswahili.com (https://netswahili.com), which:
 *  - Has no X-Frame-Options or CSP that would block embedding
 *  - Allows direct iframe load of any of its pages
 *  - Uses Google Drive for video playback (already iframe-compatible)
 *
 * A specific movie can be deep-linked via `/movies?slug=the-movie-slug`
 * which loads `https://netswahili.com/post/the-movie-slug` in the iframe.
 */
export default function Movies() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const slug = searchParams.get('slug') || '';
  const initialUrl = slug ? `${NETSWAHILI_BASE}/post/${slug}` : NETSWAHILI_BASE;

  const [iframeKey, setIframeKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  // Reset loading state when slug changes
  useEffect(() => {
    setLoading(true);
    setLoadError(false);
  }, [slug]);

  const reload = () => {
    setLoading(true);
    setLoadError(false);
    setIframeKey((k) => k + 1);
  };

  const goHome = () => {
    setSearchParams({});
    setIframeKey((k) => k + 1);
  };

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Header />

      {/* Sub-header for Movies */}
      <div className="sticky top-[61px] z-30 bg-card/95 backdrop-blur-sm border-b border-border px-3 py-2 flex items-center gap-2">
        <button
          onClick={() => navigate(-1)}
          className="p-1.5 rounded-full hover:bg-muted transition-colors text-muted-foreground"
          title="Back"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2 flex-1 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
            <Film className="w-4 h-4 text-primary" />
          </div>
          <div className="min-w-0">
            <p className="font-black text-sm text-foreground leading-none">Movies</p>
            <p className="text-[10px] text-muted-foreground mt-0.5 truncate">
              Filamu zilizotafsiriwa Kiswahili
            </p>
          </div>
        </div>

        <button
          onClick={goHome}
          className="px-2.5 py-1.5 rounded-lg hover:bg-muted text-[11px] font-bold text-muted-foreground hover:text-foreground transition-colors hidden sm:inline-flex"
          title="Movies home"
        >
          Mwanzo
        </button>

        <button
          onClick={reload}
          className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
          title="Reload"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>

        <a
          href={initialUrl}
          target="_blank"
          rel="noreferrer"
          className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
          title="Open on netswahili.com"
        >
          <ExternalLink className="w-4 h-4" />
        </a>
      </div>

      {/* Embedded site */}
      <div className="relative flex-1 bg-black min-h-[calc(100vh-120px)]">
        {loading && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-background/90 backdrop-blur-sm">
            <div className="w-12 h-12 rounded-full border-4 border-primary/20 border-t-primary animate-spin mb-3" />
            <p className="text-sm font-bold text-muted-foreground">Inapakua movies...</p>
          </div>
        )}

        {loadError && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-background p-6 text-center">
            <AlertCircle className="w-12 h-12 text-destructive mb-3" />
            <p className="font-black text-foreground mb-1">Imeshindwa kupakia movies</p>
            <p className="text-xs text-muted-foreground mb-4 max-w-xs">
              Tatizo la mtandao au tovuti haipatikani kwa sasa. Jaribu tena.
            </p>
            <button
              onClick={reload}
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground font-bold text-sm glow-primary"
            >
              <RefreshCw className="w-3.5 h-3.5 inline mr-2" />
              Jaribu Tena
            </button>
          </div>
        )}

        <iframe
          key={iframeKey}
          ref={iframeRef}
          src={initialUrl}
          title="Netswahili Movies"
          className="w-full h-full border-0 bg-black"
          style={{ minHeight: 'calc(100vh - 120px)' }}
          referrerPolicy="no-referrer"
          allow="autoplay; fullscreen; picture-in-picture"
          onLoad={() => setLoading(false)}
          onError={() => {
            setLoading(false);
            setLoadError(true);
          }}
        />
      </div>

      {/* Footer credit */}
      <div className="bg-card border-t border-border px-4 py-2 text-center">
        <p className="text-[10px] text-muted-foreground">
          Movies provided by{' '}
          <a
            href={NETSWAHILI_BASE}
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
