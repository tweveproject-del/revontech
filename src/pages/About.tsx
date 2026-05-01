import { useState, useEffect } from "react";
import Header from "@/components/Header";
import { collection, getDocs, limit, query } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { MessageCircle, Youtube } from "lucide-react";

export default function About() {
  const [settings, setSettings] = useState<{ whatsapp_url: string; youtube_url: string } | null>(null);

  useEffect(() => {
    const fetchSettings = async () => {
      try {
        const q = query(collection(db, 'settings'), limit(1));
        const snap = await getDocs(q);
        if (!snap.empty) {
          setSettings(snap.docs[0].data() as any);
        }
      } catch (error) {
        console.error("Error fetching settings:", error);
      }
    };
    fetchSettings();
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground pb-20">
      <Header />
      <div className="max-w-2xl mx-auto px-6 py-12">
        {/* Header Section */}
        <div className="text-center mb-12">
          <div className="w-20 h-20 mx-auto rounded-3xl bg-primary flex items-center justify-center glow-primary overflow-hidden mb-6 shadow-2xl">
            <img src="/logo.jpg" alt="RT Logo" className="w-full h-full object-cover" />
          </div>
          <h1 className="text-4xl font-black tracking-widest text-primary text-glow-primary mb-2 uppercase">REVONTECH TV</h1>
          <p className="text-muted-foreground uppercase tracking-widest text-sm font-bold">Premium Entertainment Hub</p>
        </div>

        {/* Content Section */}
        <div className="cyber-card rounded-3xl p-8 space-y-6">
          <div>
            <h2 className="text-xl font-black text-foreground mb-3 uppercase tracking-wider glow-cyan">Our Mission</h2>
            <p className="text-muted-foreground leading-relaxed text-sm">
              REVONTECH TV is dedicated to providing high-quality, uninterrupted live entertainment. We bring the best local and international channels directly to your screen, ensuring you never miss a moment of your favorite shows, sports, and news.
            </p>
          </div>

          <div className="h-px bg-border/50 w-full" />

          <div>
            <h2 className="text-xl font-black text-foreground mb-3 uppercase tracking-wider glow-cyan">Why Choose Us?</h2>
            <ul className="space-y-3">
              {[
                "Crystal clear HD streaming",
                "Affordable and flexible data plans",
                "Instant M-Pesa & mobile money payments",
                "Watch seamlessly across any device",
              ].map((item, i) => (
                <li key={i} className="flex items-center gap-3 text-sm text-muted-foreground">
                  <div className="w-2 h-2 rounded-full bg-primary shadow-[0_0_10px_rgba(var(--primary),0.8)]" />
                  {item}
                </li>
              ))}
            </ul>
          </div>

          <div className="h-px bg-border/50 w-full" />

          <div>
            <h2 className="text-xl font-black text-foreground mb-3 uppercase tracking-wider glow-cyan">Contact</h2>
            <p className="text-muted-foreground leading-relaxed text-sm mb-6">
              For any issues or support queries, feel free to contact us through our WhatsApp or YouTube channels. We are available 24/7 to ensure your entertainment never stops.
            </p>

            <div className="space-y-3 mt-4">
              {settings?.whatsapp_url && (
                <a href={settings.whatsapp_url} target="_blank" rel="noreferrer" className="flex items-center gap-3 w-full py-4 px-5 rounded-2xl bg-green-500/10 hover:bg-green-500/20 text-green-500 font-bold transition-colors border border-green-500/20 shadow-lg">
                  <MessageCircle className="w-6 h-6" /> 
                  <span className="flex-1">Join our WhatsApp Channel</span>
                  <span className="text-sm opacity-60">→</span>
                </a>
              )}
              {settings?.youtube_url && (
                <a href={settings.youtube_url} target="_blank" rel="noreferrer" className="flex items-center gap-3 w-full py-4 px-5 rounded-2xl bg-red-500/10 hover:bg-red-500/20 text-red-500 font-bold transition-colors border border-red-500/20 shadow-lg">
                  <Youtube className="w-6 h-6" /> 
                  <span className="flex-1">Subscribe to our YouTube</span>
                  <span className="text-sm opacity-60">→</span>
                </a>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="mt-12 text-center text-xs text-muted-foreground/60">
          <p>© {new Date().getFullYear()} REVONTECH TV. All rights reserved.</p>
          <p className="mt-1">Version 2.0.0</p>
        </div>
      </div>
    </div>
  );
}
