import { useState, useEffect } from "react";
import { doc, getDoc, setDoc, updateDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useToast } from "@/components/ui/use-toast";
import { Save, AlertCircle, RefreshCw } from "lucide-react";

export default function Settings() {
  const [whatsapp, setWhatsapp] = useState("");
  const [youtube, setYoutube] = useState("");
  const [supportNumber, setSupportNumber] = useState("");
  const [fastlipaToken, setFastlipaToken] = useState("");
  const [palmpesaToken, setPalmpesaToken] = useState("");
  const [palmpesaUserId, setPalmpesaUserId] = useState("");
  const [sonicpesaApiKey, setSonicpesaApiKey] = useState("");
  const [sonicpesaSecretKey, setSonicpesaSecretKey] = useState("");
  const [activeGateway, setActiveGateway] = useState("fastlipa");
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
        setSupportNumber(data.support_number || "");
        setFastlipaToken(data.fastlipa_token || "");
        setPalmpesaToken(data.palmpesa_token || "");
        setPalmpesaUserId(data.palmpesa_user_id || "");
        setSonicpesaApiKey(data.sonicpesa_api_key || "");
        setSonicpesaSecretKey(data.sonicpesa_secret_key || "");
        setActiveGateway(data.active_gateway || "fastlipa");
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
        support_number: supportNumber,
        fastlipa_token: fastlipaToken,
        palmpesa_token: palmpesaToken,
        palmpesa_user_id: palmpesaUserId,
        sonicpesa_api_key: sonicpesaApiKey,
        sonicpesa_secret_key: sonicpesaSecretKey,
        active_gateway: activeGateway,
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
        <h1 className="text-2xl font-black text-foreground mb-2">Social & Payment Settings</h1>
        <p className="text-muted-foreground text-sm">Update social media links and configure your active payment gateway.</p>
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        <div className="bg-card w-full p-6 rounded-2xl border border-border shadow-sm space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-border">
            <div>
              <h2 className="text-lg font-black text-foreground">Active Payment Gateway</h2>
              <p className="text-xs text-muted-foreground">Select the payment gateway for processing USSD Push payments.</p>
            </div>
            <select
              value={activeGateway}
              onChange={(e) => setActiveGateway(e.target.value)}
              className="bg-background border border-border rounded-xl px-3 py-2 text-sm font-bold text-foreground focus:border-primary outline-none min-w-[150px]"
            >
              <option value="fastlipa">FastLipa</option>
              <option value="palmpesa">PalmPesa</option>
              <option value="sonicpesa">SonicPesa</option>
            </select>
          </div>

          {activeGateway === 'fastlipa' && (
            <div className="space-y-4">
              <h3 className="text-sm font-black text-primary uppercase tracking-wider">FastLipa API Configuration</h3>
              <div>
                <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1 block">FastLipa API Token</label>
                <input
                  type="text"
                  value={fastlipaToken}
                  onChange={(e) => setFastlipaToken(e.target.value)}
                  placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
                  className="w-full bg-background border border-border rounded-xl px-4 py-3 text-sm text-foreground focus:border-primary outline-none transition-colors font-mono"
                />
                <p className="text-xs text-muted-foreground mt-1.5">Weka API Token yako ya FastLipa kuruhusu malipo ya moja kwa moja (USSD Push).</p>
              </div>
            </div>
          )}

          {activeGateway === 'palmpesa' && (
            <div className="space-y-4">
              <h3 className="text-sm font-black text-primary uppercase tracking-wider">PalmPesa API Configuration</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1 block font-bold">PalmPesa API Token</label>
                  <input
                    type="text"
                    value={palmpesaToken}
                    onChange={(e) => setPalmpesaToken(e.target.value)}
                    placeholder="Weka Bearer token hapa..."
                    className="w-full bg-background border border-border rounded-xl px-4 py-3 text-sm text-foreground focus:border-primary outline-none transition-colors font-mono"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1 block font-bold">PalmPesa User ID</label>
                  <input
                    type="text"
                    value={palmpesaUserId}
                    onChange={(e) => setPalmpesaUserId(e.target.value)}
                    placeholder="Mfano: 25"
                    className="w-full bg-background border border-border rounded-xl px-4 py-3 text-sm text-foreground focus:border-primary outline-none transition-colors font-mono"
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground mt-1.5">Sanidi Token na User ID kutoka kwenye akaunti yako ya PalmPesa (https://palmpesa.drmlelwa.co.tz/).</p>
            </div>
          )}

          {activeGateway === 'sonicpesa' && (
            <div className="space-y-4">
              <h3 className="text-sm font-black text-primary uppercase tracking-wider">SonicPesa API Configuration</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1 block font-bold">SonicPesa API Key (X-API-KEY)</label>
                  <input
                    type="text"
                    value={sonicpesaApiKey}
                    onChange={(e) => setSonicpesaApiKey(e.target.value)}
                    placeholder="Weka API Key..."
                    className="w-full bg-background border border-border rounded-xl px-4 py-3 text-sm text-foreground focus:border-primary outline-none transition-colors font-mono"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1 block font-bold">SonicPesa Secret Key</label>
                  <input
                    type="text"
                    value={sonicpesaSecretKey}
                    onChange={(e) => setSonicpesaSecretKey(e.target.value)}
                    placeholder="Weka Secret Key..."
                    className="w-full bg-background border border-border rounded-xl px-4 py-3 text-sm text-foreground focus:border-primary outline-none transition-colors font-mono"
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground mt-1.5">Sanidi API Key na Secret Key kutoka kwenye Dashboard ya SonicPesa (https://sonicpesa.com/).</p>
            </div>
          )}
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
              <label className="text-sm font-bold text-foreground mb-1 block">WhatsApp Support Number</label>
              <input
                type="tel"
                value={supportNumber}
                onChange={(e) => setSupportNumber(e.target.value)}
                placeholder="255..."
                className="w-full bg-background border border-border rounded-xl px-4 py-3 text-sm text-foreground focus:border-primary outline-none transition-colors"
              />
              <p className="text-xs text-muted-foreground mt-1.5">Enter the WhatsApp number for customer support (include country code without +, e.g., 255...).</p>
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
