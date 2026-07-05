import { useState, useEffect, useRef } from 'react';
import { collection, query, orderBy, getDocs, addDoc, updateDoc, deleteDoc, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { uploadToImgBB } from '@/lib/imgbb';
import AdminLayout from '@/components/AdminLayout';
import { Plus, Trash2, Edit2, X, Upload, Tv, Globe, LayoutGrid, Check, Info, FileJson, FileText, Lock, Unlock, Zap } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';

interface Channel {
  id: string;
  name: string;
  url: string;
  img_url: string | null;
  category: string;
  type: string; // hls or dash
  kid: string | null;
  key: string | null;
  is_free: boolean;
  sort_order: number;
  active: boolean;
}

const emptyForm = {
  name: '', url: '', img_url: '', category: 'General',
  type: 'hls', kid: '', key: '', is_free: false, sort_order: 0,
  description: '', schedule: '', hero_img_url: ''
};

export default function AdminChannels() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [showBulk, setShowBulk] = useState(false);
  const [editing, setEditing] = useState<Channel | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Bulk Add States
  const [bulkInput, setBulkInput] = useState('');
  const [apiUrl, setApiUrl] = useState('');
  const [bulkPreview, setBulkPreview] = useState<Partial<Channel>[]>([]);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [fetching, setFetching] = useState(false);

  useEffect(() => { fetchChannels(); }, []);

  const fetchChannels = async () => {
    try {
      const q = query(collection(db, 'channels'), orderBy('sort_order'));
      const snap = await getDocs(q);
      const data = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Channel));
      setChannels(data);
    } catch (error) {
      console.error("Error fetching channels:", error);
    }
  };

  const handleFetchFromApi = async () => {
    if (!apiUrl.trim()) return;
    setFetching(true);
    try {
      const res = await fetch(apiUrl);
      const data = await res.text();
      setBulkInput(data);
      alert("Data fetched successfully! Review it below.");
    } catch (err) {
      alert("Failed to fetch. Ensure the URL is valid and CORS is enabled.");
    }
    setFetching(false);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadToImgBB(file);
      setForm((f) => ({ ...f, img_url: url }));
    } catch (error) {
      console.error("Error uploading logo:", error);
    }
    setUploading(false);
  };

  const handleSave = async () => {
    setLoading(true);
    const payload = { ...form, updated_at: serverTimestamp(), active: true };
    try {
      if (editing) { await updateDoc(doc(db, 'channels', editing.id), payload); } 
      else { await addDoc(collection(db, 'channels'), { ...payload, created_at: serverTimestamp() }); }
      await fetchChannels(); setShowForm(false); setForm(emptyForm); setEditing(null);
    } catch (error) { console.error("Error saving channel:", error); }
    setLoading(false);
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Futa kituo hiki?')) return;
    try { await deleteDoc(doc(db, 'channels', id)); await fetchChannels(); } 
    catch (error) { console.error("Error deleting channel:", error); }
  };

  const openEdit = (ch: Channel) => {
    setEditing(ch);
    const anyCh = ch as any;
    setForm({
      name: ch.name, url: ch.url, img_url: ch.img_url || '',
      category: ch.category || 'General', type: ch.type || 'hls',
      kid: ch.kid || '', key: ch.key || '', is_free: ch.is_free || false,
      sort_order: ch.sort_order || 0,
      description: anyCh.description || '',
      schedule: anyCh.schedule || '',
      hero_img_url: anyCh.hero_img_url || ''
    });
    setShowForm(true);
  };

  // SMART PARSER
  const handleParseBulk = () => {
    try {
      const raw = bulkInput.trim();
      let items: any[] = [];

      if (raw.startsWith('[') || raw.startsWith('{')) {
        // 1. JSON (with Deep Search)
        const parsed = JSON.parse(raw);
        
        const findArray = (obj: any): any[] => {
          if (Array.isArray(obj)) return obj;
          if (typeof obj === 'object' && obj !== null) {
            for (const key in obj) {
              const res = findArray(obj[key]);
              if (res.length > 0) return res;
            }
          }
          return [];
        };

        items = findArray(parsed);
      } else if (raw.includes('#EXTM3U')) {
        // 2. M3U / IPTV
        const lines = raw.split('\n');
        let currentItem: any = {};
        lines.forEach(line => {
          if (line.startsWith('#EXTINF')) {
            const name = line.split(',').pop()?.trim() || 'Unknown';
            const logoMatch = line.match(/tvg-logo="([^"]+)"/);
            const groupMatch = line.match(/group-title="([^"]+)"/);
            currentItem = { name, img_url: logoMatch?.[1] || '', category: groupMatch?.[1] || 'General' };
          } else if (line.startsWith('http')) {
            currentItem.url = line.trim();
            items.push({ ...currentItem });
            currentItem = {};
          }
        });
      } else {
        // 3. Simple CSV / Comma Separated
        const lines = raw.split('\n').filter(l => l.trim());
        items = lines.map(line => {
          const parts = line.split(',').map(p => p.trim());
          return { name: parts[0], url: parts[1], img_url: parts[2], category: parts[3] };
        });
      }

      const clean = items.map((item, i) => {
        const urlValue = item.url || item.link || item.stream || item.streamUrl || item.stream_url || '';
        return {
          name: item.name || item.title || item.label || 'Kituo ' + (i + 1),
          url: urlValue,
          img_url: item.img_url || item.logo || item.image || item.thumbnail || '',
          category: item.category || item.group || 'General',
          type: item.type || (urlValue.includes('.mpd') ? 'dash' : 'hls'),
          kid: item.kid || '',
          key: item.key || '',
          is_free: item.isFree !== undefined ? item.isFree : (item.is_free !== undefined ? item.is_free : false),
          sort_order: channels.length + i,
          active: true
        };
      }).filter(i => i.url && i.url.startsWith('http'));

      if (clean.length === 0) alert("Hakuna vituo vilivyopatikana. Hakikisha format ni sahihi.");
      setBulkPreview(clean);
    } catch (err) {
      alert("Error parsing data. Please check format.");
    }
  };

  const toggleBulkFree = (index: number) => {
    setBulkPreview(prev => {
      const copy = [...prev];
      copy[index] = { ...copy[index], is_free: !copy[index].is_free };
      return copy;
    });
  };

  const handleSaveBulk = async () => {
    if (bulkPreview.length === 0) return;
    setBulkLoading(true);
    try {
      const items = [...bulkPreview];
      const chunkSize = 400;
      let count = 0;
      for (let i = 0; i < items.length; i += chunkSize) {
        const chunk = items.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        chunk.forEach((ch) => {
          const ref = doc(collection(db, 'channels'));
          batch.set(ref, { ...ch, created_at: serverTimestamp(), updated_at: serverTimestamp() });
          count++;
        });
        await batch.commit();
      }
      await fetchChannels(); setShowBulk(false); setBulkPreview([]); setBulkInput('');
      alert(`Hongera! Vituo ${count} vimeongezwa kikamilifu!`);
    } catch (error: any) { alert("Imeshindwa: " + (error.message || "Unknown error")); }
    setBulkLoading(false);
  };

  return (
    <AdminLayout>
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-lg font-black text-foreground">Simamia Vitue</h1>
        <div className="flex gap-2">
          <Button onClick={() => setShowBulk(true)} variant="outline" className="text-xs border-primary text-primary h-auto py-2">
            <LayoutGrid className="w-3.5 h-3.5 mr-1" /> Bulk Add
          </Button>
          <Button onClick={() => { setEditing(null); setForm(emptyForm); setShowForm(true); }} className="bg-primary text-primary-foreground text-xs px-3 py-2 h-auto glow-cyan">
            <Plus className="w-3.5 h-3.5 mr-1" /> Ongeza
          </Button>
        </div>
      </div>

      <div className="space-y-2">
        {channels.map((ch) => (
          <div key={ch.id} className="cyber-card rounded-xl p-3 flex items-center gap-3">
            <div className="w-12 h-12 rounded-lg bg-muted flex items-center justify-center overflow-hidden flex-shrink-0 border border-border">
              {ch.img_url ? <img src={ch.img_url} alt="" className="w-full h-full object-contain" /> : <Tv className="w-6 h-6 text-muted-foreground" />}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <p className="text-sm font-bold text-foreground truncate">{ch.name}</p>
                {ch.is_free && <span className="text-[10px] bg-primary/20 text-primary px-1.5 rounded-full font-black">FREE</span>}
              </div>
              <p className="text-xs text-muted-foreground truncate">{ch.type.toUpperCase()} • {ch.category}</p>
            </div>
            <div className="flex items-center gap-1">
              <button onClick={() => openEdit(ch)} className="p-2 rounded-lg hover:bg-muted"><Edit2 className="w-4 h-4 text-primary" /></button>
              <button onClick={() => handleDelete(ch.id)} className="p-2 rounded-lg hover:bg-destructive/10"><Trash2 className="w-4 h-4 text-destructive" /></button>
            </div>
          </div>
        ))}
      </div>

      {showForm && (
        <div className="fixed inset-0 bg-black/80 z-50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-card border border-border rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between p-4 border-b border-border sticky top-0 bg-card">
              <h2 className="font-black text-foreground">{editing ? 'Hariri Kituo' : 'Ongeza Kituo'}</h2>
              <button onClick={() => setShowForm(false)} className="p-1.5 rounded-lg hover:bg-muted"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 space-y-4">
              <div className="flex flex-col items-center gap-3">
                <div className="w-24 h-24 rounded-2xl bg-muted border-2 border-dashed border-border flex items-center justify-center overflow-hidden">
                  {form.img_url ? <img src={form.img_url} alt="" className="w-full h-full object-contain" /> : <Upload className="w-8 h-8 text-muted-foreground" />}
                </div>
                <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
                  {uploading ? 'Inapakia...' : 'Badili Logo'}
                </Button>
                <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />
              </div>
              <div className="grid grid-cols-1 gap-3">
                <div><Label className="text-xs mb-1 block">Jina la Kituo</Label><Input value={form.name} onChange={(e) => setForm({...form, name: e.target.value})} placeholder="Azam Sport 1" className="bg-muted" /></div>
                <div><Label className="text-xs mb-1 block">M3U8 / MPD URL</Label><Input value={form.url} onChange={(e) => setForm({...form, url: e.target.value})} placeholder="https://..." className="bg-muted" /></div>
                <div className="grid grid-cols-2 gap-3">
                  <div><Label className="text-xs mb-1 block">Category</Label><Input value={form.category} onChange={(e) => setForm({...form, category: e.target.value})} placeholder="Sports" className="bg-muted" /></div>
                  <div><Label className="text-xs mb-1 block">Aina (Type)</Label>
                    <select value={form.type} onChange={(e) => setForm({...form, type: e.target.value})} className="w-full bg-muted border border-border rounded-md px-3 py-2 text-sm">
                      <option value="hls">HLS (M3U8)</option><option value="dash">DASH (MPD)</option>
                    </select>
                  </div>
                </div>
                {form.type === 'dash' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div><Label className="text-xs mb-1 block">KID</Label><Input value={form.kid} onChange={(e) => setForm({...form, kid: e.target.value})} className="bg-muted font-mono text-xs" /></div>
                    <div><Label className="text-xs mb-1 block">KEY</Label><Input value={form.key} onChange={(e) => setForm({...form, key: e.target.value})} className="bg-muted font-mono text-xs" /></div>
                  </div>
                )}
                <div className="flex items-center justify-between p-3 bg-muted rounded-xl">
                  <div className="flex items-center gap-2"><Globe className="w-4 h-4 text-primary" /><span className="text-sm font-bold">Free</span></div>
                  <input type="checkbox" checked={form.is_free} onChange={(e) => setForm({...form, is_free: e.target.checked})} className="w-5 h-5 accent-primary" />
                </div>

                {/* --- Optional fields for user site redesign --- */}
                <div className="pt-2 border-t border-border">
                  <p className="text-[10px] font-black uppercase tracking-wider text-primary mb-3">Ziada (Optional)</p>
                  <div className="space-y-3">
                    <div>
                      <Label className="text-xs mb-1 block">Maelezo ya Kituo (Description)</Label>
                      <textarea
                        value={form.description}
                        onChange={(e) => setForm({ ...form, description: e.target.value })}
                        placeholder="Kituo cha michezo ya moja kwa moja..."
                        rows={3}
                        className="w-full bg-muted border border-border rounded-md px-3 py-2 text-sm resize-none"
                      />
                    </div>
                    <div>
                      <Label className="text-xs mb-1 block">Ratiba / Schedule</Label>
                      <textarea
                        value={form.schedule}
                        onChange={(e) => setForm({ ...form, schedule: e.target.value })}
                        placeholder="09:00 - Habari&#10;12:00 - Michezo Live&#10;..."
                        rows={3}
                        className="w-full bg-muted border border-border rounded-md px-3 py-2 text-sm resize-none font-mono"
                      />
                    </div>
                    <div>
                      <Label className="text-xs mb-1 block">Hero Background Image URL</Label>
                      <Input
                        value={form.hero_img_url}
                        onChange={(e) => setForm({ ...form, hero_img_url: e.target.value })}
                        placeholder="https://... (used in homepage hero slider)"
                        className="bg-muted"
                      />
                      <p className="text-[10px] text-muted-foreground mt-1">Picha kubwa itakayotumika kwenye hero slider ya homepage.</p>
                    </div>
                  </div>
                </div>
              </div>
              <Button onClick={handleSave} disabled={loading || !form.name || !form.url} className="w-full bg-primary text-primary-foreground glow-cyan h-12">
                {loading ? 'INAHIFADHI...' : editing ? 'HIFADHI MABADILIKO' : 'ONGEZA KITUO'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {showBulk && (
        <div className="fixed inset-0 bg-black/90 z-[60] flex items-center justify-center p-4">
          <div className="bg-card border border-border rounded-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between p-4 border-b border-border bg-muted/30">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-primary/10 rounded-xl"><LayoutGrid className="w-5 h-5 text-primary" /></div>
                <div><h2 className="font-black text-foreground uppercase tracking-widest text-sm leading-none mb-1">Bulk Add</h2><p className="text-[10px] text-muted-foreground font-bold italic">M3U / IPTV / JSON / CSV SUPPORT</p></div>
              </div>
              <button onClick={() => setShowBulk(false)} className="p-2 rounded-lg hover:bg-muted"><X className="w-5 h-5" /></button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 lg:col-span-12 lg:grid-cols-12 gap-8">
              <div className="lg:col-span-5 space-y-4">
                <div className="bg-muted/50 rounded-2xl p-4 border border-border">
                  <div className="flex items-center gap-2 mb-3"><Globe className="w-4 h-4 text-primary" /><span className="text-[10px] font-black uppercase">Paste API Link</span></div>
                  <div className="flex gap-2">
                    <Input value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} placeholder="https://..." className="bg-background h-11" />
                    <Button onClick={handleFetchFromApi} disabled={fetching} className="bg-primary h-11 px-6 font-black text-xs">{fetching ? '...' : 'LOAD'}</Button>
                  </div>
                </div>
                <div className="bg-muted/50 rounded-2xl p-4 border border-border flex-1">
                  <div className="flex items-center gap-2 mb-3"><FileText className="w-4 h-4 text-primary" /><span className="text-[10px] font-black uppercase tracking-wider">Raw Content</span></div>
                  <textarea value={bulkInput} onChange={(e) => setBulkInput(e.target.value)} placeholder='Paste M3U content or CSV here...' className="w-full h-80 bg-background border border-border rounded-xl p-4 text-xs font-mono outline-none" />
                  <Button onClick={handleParseBulk} className="w-full mt-4 bg-secondary text-secondary-foreground font-black h-12 text-sm">
                    <Zap className="w-4 h-4 mr-2" /> GENERATE PREVIEW
                  </Button>
                </div>
              </div>
              <div className="lg:col-span-7 flex flex-col min-h-[400px]">
                <div className="flex items-center justify-between mb-4 px-2">
                  <span className="text-[10px] font-black uppercase tracking-wider text-primary">Preview ({bulkPreview.length})</span>
                  <div className="flex items-center gap-4 text-[10px] font-bold text-muted-foreground">
                    <span className="flex items-center gap-1"><Unlock className="w-3 h-3 text-green-500" /> FREE</span>
                    <span className="flex items-center gap-1"><Lock className="w-3 h-3 text-yellow-500" /> PAY</span>
                  </div>
                </div>
                <div className="flex-1 bg-background border border-border rounded-2xl overflow-y-auto max-h-[550px] p-2">
                  {bulkPreview.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-muted-foreground p-10 text-center opacity-50">
                      <Tv className="w-12 h-12 mb-4" /><p className="text-xs">No channels generated yet.</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {bulkPreview.map((p, i) => (
                        <div key={i} className="bg-muted/40 border border-border rounded-xl p-3 flex items-center gap-3">
                          <div className="w-10 h-10 rounded-lg bg-background flex items-center justify-center overflow-hidden border border-border flex-shrink-0">
                            {p.img_url ? <img src={p.img_url} alt="" className="w-full h-full object-contain" /> : <Tv className="w-5 h-5 opacity-30" />}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-black truncate uppercase">{p.name}</p>
                            <p className="text-[9px] text-muted-foreground font-bold truncate uppercase">{p.category}</p>
                          </div>
                          <div className="flex flex-col items-center gap-1">
                            <span className={`text-[8px] font-black ${p.is_free ? 'text-green-500' : 'text-yellow-500'}`}>{p.is_free ? 'FREE' : 'PAY'}</span>
                            <Checkbox checked={p.is_free} onCheckedChange={() => toggleBulkFree(i)} className="w-5 h-5 border-border" />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <Button onClick={handleSaveBulk} disabled={bulkPreview.length === 0 || bulkLoading} className="w-full mt-6 bg-primary text-primary-foreground glow-primary h-14 font-black text-lg">
                  {bulkLoading ? 'PUBLISHING...' : `PUBLISH ${bulkPreview.length} CHANNELS`}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
