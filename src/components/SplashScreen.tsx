import { useEffect, useRef, useState } from 'react';

const SPLASH_AUTO_DISMISS_MS = 5800;
const SPLASH_STATIC_DISMISS_MS = 1400;
const SPLASH_LOAD_WATCHDOG_MS = 5000;
const SPLASH_FADE_MS = 300;

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function SplashScreen() {
  const [reducedMotion] = useState(prefersReducedMotion);
  const [mounted, setMounted] = useState(true);
  const [fading, setFading] = useState(false);
  const [frameLoaded, setFrameLoaded] = useState(false);
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  // Auto-dismiss: full animation normally, a short static brand card for reduced motion.
  // The rest of the app loads underneath in parallel, so the splash never delays it.
  useEffect(() => {
    if (!mounted) return;
    const timer = window.setTimeout(
      () => setFading(true),
      reducedMotion ? SPLASH_STATIC_DISMISS_MS : SPLASH_AUTO_DISMISS_MS
    );
    return () => window.clearTimeout(timer);
  }, [mounted, reducedMotion]);

  // Watchdog: never leave the user stuck on the splash if the animation cannot load.
  // It re-checks the iframe content first, so a slow-but-working load is not cut short.
  useEffect(() => {
    if (!mounted || reducedMotion || frameLoaded) return;
    const timer = window.setTimeout(() => {
      try {
        if (frameRef.current?.contentDocument?.querySelector('svg')) return;
      } catch {
        // cross-document access failed; treat as not loaded
      }
      setFading(true);
    }, SPLASH_LOAD_WATCHDOG_MS);
    return () => window.clearTimeout(timer);
  }, [mounted, reducedMotion, frameLoaded]);

  // Unmount after the fade completes.
  useEffect(() => {
    if (!fading) return;
    const timer = window.setTimeout(() => setMounted(false), SPLASH_FADE_MS + 50);
    return () => window.clearTimeout(timer);
  }, [fading]);

  if (!mounted) return null;

  return (
    <div
      className={`fixed inset-0 z-[100] bg-white transition-opacity duration-300 ${
        fading ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
      role="dialog"
      aria-label="VyaparMitra intro"
    >
      {!reducedMotion && (
        <>
          {/* Static brand fallback shown until the animation document is ready */}
          <div className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
            <img src="/brand/vyaparmitra-icon.png" alt="" className="h-24 w-auto" />
          </div>
          <iframe
            ref={frameRef}
            src="/brand/splash.html"
            title="VyaparMitra logo animation"
            onLoad={() => setFrameLoaded(true)}
            onError={() => setFading(true)}
            className={`relative h-full w-full border-0 transition-opacity duration-300 ${
              frameLoaded ? 'opacity-100' : 'opacity-0'
            }`}
            tabIndex={-1}
          />
        </>
      )}
      {reducedMotion && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4">
          <img src="/brand/vyaparmitra-icon.png" alt="VyaparMitra" className="h-24 w-auto" />
          <img src="/brand/vyaparmitra-wordmark.png" alt="" className="h-7 w-auto" />
        </div>
      )}
      <button
        type="button"
        onClick={() => setFading(true)}
        className="absolute right-4 top-4 z-10 inline-flex min-h-[40px] items-center rounded-full border border-[#201d4d]/20 bg-white/90 px-4 text-[13px] font-medium text-[#201d4d] shadow-sm backdrop-blur transition-colors hover:bg-[#201d4d] hover:text-white cursor-pointer"
      >
        Skip
      </button>
    </div>
  );
}
