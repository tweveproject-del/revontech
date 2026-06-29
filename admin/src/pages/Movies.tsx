import { useEffect, useState } from 'react';
import {
  collection, query, orderBy, getDocs, addDoc, updateDoc, deleteDoc,
  doc, serverTimestamp,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import AdminLayout from '@/components/AdminLayout';
import {
  Film, Plus, Search, Edit2, Trash2, X, Save, RefreshCw, Lock, Unlock,
  Eye, EyeOff, AlertCircle, CheckCircle,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';

interface Movie {
  id?: string;
  title: string;
  slug: string;
  poster: string;
  description: string;
  drive_id: string;          // Google Drive file ID
  category: string;
  year: string;
  is_free: boolean;
  active: boolean;
  sort_order: number;
  created_at?: any;
  updated_at?: any;
}

const emptyMovie: Movie = {
  title: '',
  slug: '',
  poster: '',
  description: '',
  drive_id: '',
  category: 'General',
  year: String(new Date().getFullYear()),
  is_free: false,
  active: true,
  sort_order: 0,
};

/** Extract the Google Drive file ID from a Drive URL or just return it if it
 *  already looks like an ID. */
function extractDriveId(input: string): string {
  if (!input) return '';
  const v = input.trim();
  const match =
    v.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
    v.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return match ? match[1] : v.replace(/^https?:\/\/.*\//, '');
}

function slugify(text: string): string {
  return (text || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 80);
}

export default function AdminMovies() {
  const [movies, setMovies] = useState<Movie[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Movie | null>(null);
  const [form, setForm] = useState<Movie>(emptyMovie);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    fetchMovies();
  }, []);

  const fetchMovies = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(collection(db, 'movies'));
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Movie));
      list.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
      setMovies(list);
    } catch (e) {
      console.error('fetch movies failed', e);
      setMsg({ kind: 'err', text: 'Imeshindwa kupakua movies.' });
    }
    setLoading(false);
  };

  const openCreate = () => {
    setEditing(null);
    setForm({ ...emptyMovie, sort_order: movies.length + 1 });
    setShowForm(true);
  };

  const openEdit = (m: Movie) => {
    setEditing(m);
    setForm({ ...m });
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditing(null);
    setForm(emptyMovie);
  };

  const handleTitleBlur = () => {
    if (!form.slug && form.title) {
      setForm((f) => ({ ...f, slug: slugify(f.title) }));
    }
  };

  const validate = (): string | null => {
    if (!form.title.trim()) return 'Title inahitajika';
    if (!form.drive_id.trim()) return 'Google Drive ID/URL inahitajika';
    return null;
  };

  const handleSave = async () => {
    const err = validate();
    if (err) {
      setMsg({ kind: 'err', text: err });
      return;
    }
    setSaving(true);
    try {
      const payload: any = {
        ...form,
        slug: form.slug || slugify(form.title),
        drive_id: extractDriveId(form.drive_id),
        updated_at: serverTimestamp(),
      };

      if (editing?.id) {
        await updateDoc(doc(db, 'movies', editing.id), payload);
        setMsg({ kind: 'ok', text: 'Movie imehifadhiwa.' });
      } else {
        payload.created_at = serverTimestamp();
        await addDoc(collection(db, 'movies'), payload);
        setMsg({ kind: 'ok', text: 'Movie mpya imeongezwa!' });
      }
      closeForm();
      await fetchMovies();
    } catch (e: any) {
      console.error(e);
      setMsg({ kind: 'err', text: e?.message || 'Imeshindwa kuhifadhi.' });
    }
    setSaving(false);
    setTimeout(() => setMsg(null), 4000);
  };

  const handleDelete = async (m: Movie) => {
    if (!m.id) return;
    if (!confirm(`Futa "${m.title}"? Hatua hii haiwezi kurudishwa.`)) return;
    setDeletingId(m.id);
    try {
      await deleteDoc(doc(db, 'movies', m.id));
      setMovies((prev) => prev.filter((x) => x.id !== m.id));
      setMsg({ kind: 'ok', text: 'Imefutwa.' });
    } catch (e: any) {
      setMsg({ kind: 'err', text: 'Imeshindwa kufuta.' });
    }
    setDeletingId(null);
    setTimeout(() => setMsg(null), 4000);
  };

  const toggleActive = async (m: Movie) => {
    if (!m.id) return;
    try {
      await updateDoc(doc(db, 'movies', m.id), { active: !m.active });
      setMovies((prev) =>
        prev.map((x) => (x.id === m.id ? { ...x, active: !m.active } : x)),
      );
    } catch (e) {
      console.error(e);
    }
  };

  const toggleFree = async (m: Movie) => {
    if (!m.id) return;
    try {
      await updateDoc(doc(db, 'movies', m.id), { is_free: !m.is_free });
      setMovies((prev) =>
        prev.map((x) => (x.id === m.id ? { ...x, is_free: !m.is_free } : x)),
      );
    } catch (e) {
      console.error(e);
    }
  };

  const filtered = movies.filter(
    (m) =>
      !search ||
      m.title.toLowerCase().includes(search.toLowerCase()) ||
      m.category.toLowerCase().includes(search.toLowerCase()) ||
      m.slug.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <AdminLayout>
      <div className="max-w-5xl">
        {/* Header */}
        <div className="flex items-center gap-3 mb-6">
          <div className="p-3 bg-primary/10 rounded-2xl">
            <Film className="w-6 h-6 text-primary" />
          </div>
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-black text-foreground">Movies</h1>
            <p className="text-xs text-muted-foreground">
              Ongeza, hariri au futa movies za mwenyewe (Firestore)
            </p>
          </div>
          <Button
            onClick={openCreate}
            className="bg-primary text-primary-foreground glow-cyan font-black tracking-wider"
          >
            <Plus className="w-4 h-4 mr-2" /> ONGEZA MOVIE
          </Button>
        </div>

        {/* Toast */}
        {msg && (
          <div
            className={`mb-4 p-3 rounded-xl text-xs flex items-center gap-2 ${
              msg.kind === 'ok'
                ? 'bg-green-500/10 border border-green-500/30 text-green-400'
                : 'bg-destructive/10 border border-destructive/30 text-destructive'
            }`}
          >
            {msg.kind === 'ok' ? (
              <CheckCircle className="w-3.5 h-3.5 flex-shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
            )}
            <span>{msg.text}</span>
          </div>
        )}

        {/* Search + Refresh */}
        <div className="flex items-center gap-2 mb-4">
          <div className="flex-1 flex items-center gap-2 bg-card rounded-xl px-3 py-2 border border-border">
            <Search className="w-4 h-4 text-muted-foreground flex-shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tafuta movie..."
              className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
            />
          </div>
          <button
            onClick={fetchMovies}
            className="p-2.5 bg-card rounded-xl border border-border hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Movie list */}
        {loading ? (
          <div className="space-y-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-20 bg-muted rounded-2xl animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="bg-card border border-border rounded-2xl p-12 text-center">
            <Film className="w-12 h-12 text-muted-foreground/30 mx-auto mb-3" />
            <p className="font-bold text-muted-foreground mb-1">
              {search ? 'Hakuna movie inayolingana' : 'Hakuna movies bado'}
            </p>
            {!search && (
              <p className="text-xs text-muted-foreground mt-2 mb-4">
                Bonyeza "Ongeza Movie" kuanza
              </p>
            )}
            {!search && (
              <Button
                onClick={openCreate}
                className="bg-primary text-primary-foreground font-bold"
              >
                <Plus className="w-4 h-4 mr-2" /> Ongeza Movie ya Kwanza
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((m) => (
              <div
                key={m.id}
                className="bg-card border border-border rounded-2xl p-3 flex items-center gap-3 hover:border-primary/30 transition-colors"
              >
                {/* Poster */}
                <div className="w-14 h-20 sm:w-16 sm:h-24 rounded-lg bg-muted overflow-hidden flex-shrink-0">
                  {m.poster ? (
                    <img
                      src={m.poster}
                      alt={m.title}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display = 'none';
                      }}
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Film className="w-6 h-6 text-muted-foreground/30" />
                    </div>
                  )}
                </div>

                {/* Info */}
                <div className="flex-1 min-w-0">
                  <p className="font-black text-sm text-foreground truncate">
                    {m.title}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1">
                    {m.category && (
                      <span className="text-[10px] font-bold text-muted-foreground bg-muted px-2 py-0.5 rounded">
                        {m.category}
                      </span>
                    )}
                    {m.year && (
                      <span className="text-[10px] font-bold text-muted-foreground">
                        {m.year}
                      </span>
                    )}
                    <span
                      className={`text-[10px] font-black px-2 py-0.5 rounded flex items-center gap-1 ${
                        m.is_free
                          ? 'bg-green-500/10 text-green-400 border border-green-500/30'
                          : 'bg-yellow-500/10 text-yellow-400 border border-yellow-500/30'
                      }`}
                    >
                      {m.is_free ? (
                        <Unlock className="w-2.5 h-2.5" />
                      ) : (
                        <Lock className="w-2.5 h-2.5" />
                      )}
                      {m.is_free ? 'FREE' : 'PREMIUM'}
                    </span>
                    {!m.active && (
                      <span className="text-[10px] font-black bg-destructive/10 text-destructive border border-destructive/30 px-2 py-0.5 rounded">
                        INACTIVE
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-1 truncate font-mono">
                    {m.drive_id ? `Drive: ${m.drive_id.slice(0, 18)}...` : '⚠ Hakuna Drive ID'}
                  </p>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button
                    onClick={() => toggleFree(m)}
                    className="p-2 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                    title={m.is_free ? 'Geuza Premium' : 'Geuza Free'}
                  >
                    {m.is_free ? (
                      <Unlock className="w-3.5 h-3.5" />
                    ) : (
                      <Lock className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    onClick={() => toggleActive(m)}
                    className="p-2 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                    title={m.active ? 'Zima' : 'Wezesha'}
                  >
                    {m.active ? (
                      <Eye className="w-3.5 h-3.5" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    onClick={() => openEdit(m)}
                    className="p-2 rounded-lg hover:bg-primary/10 text-primary transition-colors"
                    title="Hariri"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => handleDelete(m)}
                    disabled={deletingId === m.id}
                    className="p-2 rounded-lg hover:bg-destructive/10 text-destructive transition-colors disabled:opacity-50"
                    title="Futa"
                  >
                    {deletingId === m.id ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Add/Edit modal */}
        {showForm && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
            <div className="bg-background border border-border rounded-t-3xl sm:rounded-2xl w-full sm:max-w-lg max-h-[92vh] overflow-y-auto">
              <div className="sticky top-0 z-10 bg-background border-b border-border px-4 py-3 flex items-center justify-between">
                <h2 className="font-black text-foreground">
                  {editing ? 'Hariri Movie' : 'Ongeza Movie'}
                </h2>
                <button
                  onClick={closeForm}
                  className="p-1 rounded-lg hover:bg-muted text-muted-foreground"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-4 space-y-4">
                <div>
                  <Label className="text-foreground text-xs mb-1.5 block">
                    Title *
                  </Label>
                  <Input
                    value={form.title}
                    onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                    onBlur={handleTitleBlur}
                    placeholder="Mfano: Forgive Us All (2025)"
                    className="bg-muted border-border"
                  />
                </div>

                <div>
                  <Label className="text-foreground text-xs mb-1.5 block">
                    Slug (URL)
                  </Label>
                  <Input
                    value={form.slug}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, slug: slugify(e.target.value) }))
                    }
                    placeholder="forgive-us-all-2025"
                    className="bg-muted border-border font-mono text-xs"
                  />
                  <p className="text-[10px] text-muted-foreground mt-1">
                    Slug itatumika kwenye URL: /movies/{form.slug || 'slug-yako'}
                  </p>
                </div>

                <div>
                  <Label className="text-foreground text-xs mb-1.5 block">
                    Google Drive URL au ID *
                  </Label>
                  <Input
                    value={form.drive_id}
                    onChange={(e) => setForm((f) => ({ ...f, drive_id: e.target.value }))}
                    placeholder="https://drive.google.com/file/d/XXX/view au XXX"
                    className="bg-muted border-border font-mono text-xs"
                  />
                  <p className="text-[10px] text-muted-foreground mt-1">
                    Weka URL nzima au ID tu. Sehemu itatolewa kiotomatiki.
                  </p>
                </div>

                <div>
                  <Label className="text-foreground text-xs mb-1.5 block">
                    Poster URL
                  </Label>
                  <Input
                    value={form.poster}
                    onChange={(e) => setForm((f) => ({ ...f, poster: e.target.value }))}
                    placeholder="https://example.com/poster.jpg"
                    className="bg-muted border-border text-xs"
                  />
                  {form.poster && (
                    <img
                      src={form.poster}
                      alt="poster preview"
                      referrerPolicy="no-referrer"
                      className="mt-2 w-24 h-36 rounded-lg object-cover border border-border"
                    />
                  )}
                </div>

                <div>
                  <Label className="text-foreground text-xs mb-1.5 block">
                    Description
                  </Label>
                  <textarea
                    value={form.description}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, description: e.target.value }))
                    }
                    placeholder="Maelezo mafupi ya movie..."
                    rows={3}
                    className="w-full bg-muted border border-border rounded-xl px-3 py-2 text-sm text-foreground outline-none focus:border-primary resize-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label className="text-foreground text-xs mb-1.5 block">
                      Category
                    </Label>
                    <Input
                      value={form.category}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, category: e.target.value }))
                      }
                      placeholder="Action / Drama"
                      className="bg-muted border-border"
                    />
                  </div>
                  <div>
                    <Label className="text-foreground text-xs mb-1.5 block">Year</Label>
                    <Input
                      value={form.year}
                      onChange={(e) => setForm((f) => ({ ...f, year: e.target.value }))}
                      placeholder="2025"
                      className="bg-muted border-border"
                    />
                  </div>
                </div>

                <div>
                  <Label className="text-foreground text-xs mb-1.5 block">
                    Sort order
                  </Label>
                  <Input
                    type="number"
                    value={form.sort_order}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        sort_order: parseInt(e.target.value) || 0,
                      }))
                    }
                    className="bg-muted border-border w-24"
                  />
                </div>

                <div className="flex items-center gap-4 pt-2 border-t border-border">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.is_free}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, is_free: e.target.checked }))
                      }
                      className="w-4 h-4"
                    />
                    <span className="text-xs font-bold text-foreground">
                      Free (haitaji subscription)
                    </span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer ml-auto">
                    <input
                      type="checkbox"
                      checked={form.active}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, active: e.target.checked }))
                      }
                      className="w-4 h-4"
                    />
                    <span className="text-xs font-bold text-foreground">Active</span>
                  </label>
                </div>
              </div>

              <div className="sticky bottom-0 bg-background border-t border-border px-4 py-3 flex items-center gap-2">
                <Button
                  onClick={closeForm}
                  variant="outline"
                  className="flex-1 border-border text-muted-foreground hover:text-foreground"
                >
                  Ghairi
                </Button>
                <Button
                  onClick={handleSave}
                  disabled={saving}
                  className="flex-1 bg-primary text-primary-foreground font-black tracking-wider glow-cyan"
                >
                  {saving ? (
                    <>
                      <RefreshCw className="w-4 h-4 mr-2 animate-spin" /> INAHIFADHI...
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4 mr-2" /> HIFADHI
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
