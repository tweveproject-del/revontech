import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/components/ui/use-toast";
import { Save, AlertCircle, RefreshCw } from "lucide-react";

export default function Settings() {
  const [whatsapp, setWhatsapp] = useState("");
  const [youtube, setYoutube] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();

  useEffect(() => {
    fetchSettings();
  }, []);

  const fetchSettings = async () => {
    try {
      // @ts-ignore
      const { data, error }: { data: any, error: any } = await supabase.from('settings').select('*').single();
      if (error) throw error;
      if (data) {
        setWhatsapp(data.whatsapp_url || "");
        setYoutube(data.youtube_url || "");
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
      // @ts-ignore
      const { error } = await supabase.from('settings').update({
        whatsapp_url: whatsapp,
        youtube_url: youtube,
      }).eq('id', 1);
      if (error) throw error;
      toast({ title: 'Success', description: 'Settings updated successfully. Menu links have been updated.', className: 'bg-green-500 text-white' });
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

      <div className="bg-card w-full p-6 rounded-2xl border border-border shadow-sm">
        <form onSubmit={handleSave} className="space-y-6">
          
          <div className="space-y-4">
            <div>
              <label className="text-sm font-bold text-foreground mb-1 block">WhatsApp URL</label>
              <input
                type="url"
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
                placeholder="https://wa.me/message/..."
                className="w-full bg-background border border-border rounded-xl px-4 py-3 text-sm text-foreground focus:border-primary outline-none transition-colors"
                required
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
                required
              />
              <p className="text-xs text-muted-foreground mt-1.5">Direct link to your YouTube channel.</p>
            </div>
          </div>

          <div className="bg-blue-500/10 border border-blue-500/20 text-blue-500 p-4 rounded-xl flex items-start gap-3">
            <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
            <div className="text-xs space-y-1">
              <p className="font-bold uppercase tracking-wider">Note</p>
              <p className="opacity-80">These URLs appear instantly in the user's slide menu. Only full URLs starting with https:// are accepted.</p>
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
    </div>
  );
}
