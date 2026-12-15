import { useEffect, useState, type RefObject } from 'react';

export interface SliceVisibilityState {
  readonly isNearViewport: boolean;
  readonly prefersReducedMotion: boolean;
  readonly isAnimationActive: boolean;
}

/**
 * Lazy-starts coded slice timers and continuous CSS animations only when the
 * host section is within 120px of the viewport and reduced motion is off.
 */
export function useSliceVisibility(targetRef: RefObject<HTMLElement | null>): SliceVisibilityState {
  const [isNearViewport, setIsNearViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return typeof IntersectionObserver === 'undefined';
  });

  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const syncMotionPreference = () => {
      setPrefersReducedMotion(mediaQuery.matches);
    };
    syncMotionPreference();
    mediaQuery.addEventListener('change', syncMotionPreference);
    return () => mediaQuery.removeEventListener('change', syncMotionPreference);
  }, []);

  useEffect(() => {
    const el = targetRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsNearViewport(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target === el) {
            setIsNearViewport(entry.isIntersecting);
          }
        }
      },
      { rootMargin: '120px 0px 120px 0px', threshold: 0.01 },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [targetRef]);

  return {
    isNearViewport,
    prefersReducedMotion,
    isAnimationActive: isNearViewport && !prefersReducedMotion,
  };
}
