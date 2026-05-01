import { useState, useEffect, useRef } from 'react';
import { collection, query, where, orderBy, getDocs } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface SliderImage {
  id: string;
  img_url: string;
  caption: string | null;
}

export default function ChannelSlider() {
  const [slides, setSlides] = useState<SliderImage[]>([]);
  const [current, setCurrent] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    fetchSlides();
  }, []);

  useEffect(() => {
    if (slides.length === 0) return;
    timerRef.current = setInterval(() => setCurrent((c) => (c + 1) % slides.length), 4000);
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [slides]);

  const fetchSlides = async () => {
    try {
      const q = query(collection(db, 'slider_images'));
      const querySnapshot = await getDocs(q);
      const fetchedSlides: SliderImage[] = [];
      querySnapshot.forEach((doc) => {
        const data = doc.data();
        if (data.active !== false) {
          fetchedSlides.push({ id: doc.id, ...data } as SliderImage);
        }
      });
      // Sort in JS
      fetchedSlides.sort((a: any, b: any) => (a.sort_order || 0) - (b.sort_order || 0));
      if (fetchedSlides.length > 0) setSlides(fetchedSlides);
    } catch (error) {
      console.error("Error fetching slides:", error);
    }
  };

  if (slides.length === 0) return null;

  const total = slides.length;

  const prev = () => { if (timerRef.current) clearInterval(timerRef.current); setCurrent((c) => (c - 1 + total) % total); };
  const next = () => { if (timerRef.current) clearInterval(timerRef.current); setCurrent((c) => (c + 1) % total); };

  return (
    <div className="relative w-full h-44 overflow-hidden rounded-none bg-muted">
      {/* Slides */}
      {slides.map((slide, i) => (
        <div
          key={slide.id}
          className="absolute inset-0 transition-opacity duration-700"
          style={{ opacity: i === current ? 1 : 0 }}
        >
          <img src={slide.img_url} alt={slide.caption || ''} className="w-full h-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-background/80 via-transparent to-transparent" />
          {slide.caption && (
            <div className="absolute bottom-4 left-4">
              <span className="text-lg font-black text-foreground text-glow-cyan tracking-wide">{slide.caption}</span>
            </div>
          )}
        </div>
      ))}

      {/* Controls */}
      <button onClick={prev} className="absolute left-2 top-1/2 -translate-y-1/2 bg-background/60 hover:bg-primary/30 p-1.5 rounded-full transition-colors">
        <ChevronLeft className="w-4 h-4 text-foreground" />
      </button>
      <button onClick={next} className="absolute right-2 top-1/2 -translate-y-1/2 bg-background/60 hover:bg-primary/30 p-1.5 rounded-full transition-colors">
        <ChevronRight className="w-4 h-4 text-foreground" />
      </button>

      {/* Dots */}
      <div className="absolute bottom-2 right-4 flex gap-1.5">
        {slides.map((_, i) => (
          <button key={i} onClick={() => setCurrent(i)} className={`w-1.5 h-1.5 rounded-full transition-all ${i === current ? 'bg-primary w-4' : 'bg-foreground/40'}`} />
        ))}
      </div>
    </div>
  );
}
