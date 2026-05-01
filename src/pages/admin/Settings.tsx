import { useState, useEffect } from "react";
import { doc, getDoc, setDoc, updateDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useToast } from "@/components/ui/use-toast";
import { Save, AlertCircle, RefreshCw } from "lucide-react";

export default function Settings() {
  const [whatsapp, setWhatsapp] = useState("");
  const [youtube, setYoutube] = useState("");
  const [fastlipaToken, setFastlipaToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();

  useEffect(() => {
    fetchSettings();
  }, []);

  const fetchSettings = async () => {
    try {
      const docRef = doc(db, 'settings', 'general_settings');
      const docSnap = await getDoc(docRef);
      
      if (docSnap.exists()) {
        const data = docSnap.data();
        setWhatsapp(data.whatsapp_url || "");
        setYoutube(data.youtube_url || "");
        setFastlipaToken(data.fastlipa_token || "");
      }
    } catch (err: any) {
      console.error(err);
      toast({ title: 'Error', description: 'Failed to load settings', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const docRef = doc(db, 'settings', 'general_settings');
      const docSnap = await getDoc(docRef);
      
      const payload = {
        whatsapp_url: whatsapp,
        youtube_url: youtube,
        fastlipa_token: fastlipaToken,
        updated_at: new Date().toISOString()
      };

      if (docSnap.exists()) {
        await updateDoc(docRef, payload);
      } else {
        await setDoc(docRef, payload);
      }
      
      toast({ title: 'Success', description: 'Settings updated successfully.', className: 'bg-green-500 text-white' });
    } catch (err: any) {
      console.error(err);
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="p-8 flex items-center justify-center text-muted-foreground"><RefreshCw className="w-6 h-6 animate-spin mr-2" /> Loading...</div>;

  return (
    <div className="max-w-2xl">
      <div className="mb-8">
        <h1 className="text-2xl font-black text-foreground mb-2">Social Settings</h1>
        <p className="text-muted-foreground text-sm">Update the social media links shown in the user slide menu.</p>
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        <div className="bg-card w-full p-6 rounded-2xl border border-border shadow-sm">
          <h2 className="text-lg font-black text-foreground mb-4">FastLipa Auto Payment</h2>
          <div className="space-y-4">
            <div>
              <label className="text-sm font-bold text-foreground mb-1 block">FastLipa API Token</label>
              <input
                type="text"
                value={fastlipaToken}
                onChange={(e) => setFastlipaToken(e.target.value)}
                placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
                className="w-full bg-background border border-border rounded-xl px-4 py-3 text-sm text-foreground focus:border-primary outline-none transition-colors"
              />
              <p className="text-xs text-muted-foreground mt-1.5">Weka API Token yako ya FastLipa kuruhusu malipo ya moja kwa moja (USSD Push).</p>
            </div>
          </div>
        </div>

        <div className="bg-card w-full p-6 rounded-2xl border border-border shadow-sm">
          <h2 className="text-lg font-black text-foreground mb-4">Social Links</h2>
          <div className="space-y-4">
            <div>
              <label className="text-sm font-bold text-foreground mb-1 block">WhatsApp URL</label>
              <input
                type="url"
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
                placeholder="https://wa.me/message/..."
                className="w-full bg-background border border-border rounded-xl px-4 py-3 text-sm text-foreground focus:border-primary outline-none transition-colors"
              />
              <p className="text-xs text-muted-foreground mt-1.5">This link will open your WhatsApp channel.</p>
            </div>

            <div>
              <label className="text-sm font-bold text-foreground mb-1 block">YouTube Channel URL</label>
              <input
                type="url"
                value={youtube}
                onChange={(e) => setYoutube(e.target.value)}
                placeholder="https://www.youtube.com/@..."
                className="w-full bg-background border border-border rounded-xl px-4 py-3 text-sm text-foreground focus:border-primary outline-none transition-colors"
              />
              <p className="text-xs text-muted-foreground mt-1.5">Direct link to your YouTube channel.</p>
            </div>
          </div>

          <div className="bg-blue-500/10 border border-blue-500/20 text-blue-500 p-4 rounded-xl flex items-start gap-3 mt-6">
            <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
            <div className="text-xs space-y-1">
              <p className="font-bold uppercase tracking-wider">Note</p>
              <p className="opacity-80">These URLs appear instantly in the user's slide menu. Only full URLs starting with https:// are accepted.</p>
            </div>
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="w-full bg-primary text-primary-foreground font-black py-4 rounded-xl glow-primary disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
        >
          {saving ? <><RefreshCw className="w-5 h-5 animate-spin" /> SAVING...</> : <><Save className="w-5 h-5" /> SAVE SETTINGS</>}
        </button>
      </form>
    </div>
  );
}
