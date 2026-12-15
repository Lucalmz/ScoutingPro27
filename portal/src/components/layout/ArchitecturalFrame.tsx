import type { ReactNode } from 'react';

export interface ArchitecturalFrameProps {
  readonly children: ReactNode;
  readonly className?: string;
}

/**
 * Layer 1 Architectural Frame:
 * Centered 1344px structural container bounded by 4 vertical 1px reference rails.
 */
export function ArchitecturalFrame({ children, className = '' }: ArchitecturalFrameProps) {
  return (
    <div
      className={`relative mx-auto w-[calc(100%-1rem)] sm:w-[calc(100%-2rem)] lg:w-[calc(100%-3.5rem)] max-w-[1344px] min-h-dvh ${className}`}
    >
      {/* 4 vertical 1px structural reference tracks */}
      <div className="pointer-events-none absolute inset-y-0 inset-x-0 z-30" aria-hidden="true">
        <span className="absolute inset-y-0 left-0 w-px bg-white/15 mix-blend-difference" />
        <span className="hidden lg:block absolute inset-y-0 left-6 w-px bg-white/15 mix-blend-difference" />
        <span className="hidden lg:block absolute inset-y-0 right-6 w-px bg-white/15 mix-blend-difference" />
        <span className="absolute inset-y-0 right-0 w-px bg-white/15 mix-blend-difference" />
      </div>

      <div className="relative z-10">{children}</div>
    </div>
  );
}
