import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Compass, X } from 'lucide-react';
import '@/components/guide/demo.css';
import {
  SPOTLIGHT_GUIDE_STEPS,
  type SpotlightGuideStepSpec,
} from '@/data/portalContent';
import { pickLocalized, type PortalLocale } from '@/types/portal';

export interface GuideSpotlightOverlayProps {
  readonly active: boolean;
  readonly locale: PortalLocale;
  readonly stepIndex: number;
  readonly onStepChange: (nextIndex: number) => void;
  readonly onExit: () => void;
  readonly onPrepareStep: (step: SpotlightGuideStepSpec) => void;
}

interface BoxRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function findVisibleTarget(selectors: readonly string[]): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  for (const key of selectors) {
    const candidates = document.querySelectorAll<HTMLElement>(`[data-guide-target="${key}"]`);
    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return el;
      }
    }
  }
  return null;
}

/**
 * 8-step Viewport-Clamped Spotlight Coach Overlay.
 * Frames target controls cleanly via `box-shadow` cutout while keeping targets clickable.
 */
export function GuideSpotlightOverlay({
  active,
  locale,
  stepIndex,
  onStepChange,
  onExit,
  onPrepareStep,
}: GuideSpotlightOverlayProps) {
  const isZh = locale === 'zh';
  const totalSteps = SPOTLIGHT_GUIDE_STEPS.length;
  const safeIndex = Math.max(0, Math.min(totalSteps - 1, stepIndex));
  const currentStep = SPOTLIGHT_GUIDE_STEPS[safeIndex]!;

  const tooltipRef = useRef<HTMLDivElement>(null);
  const [holeRect, setHoleRect] = useState<BoxRect | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number; width: number }>({
    x: 16,
    y: 96,
    width: 360,
  });

  const recomputeLayout = useCallback(() => {
    if (typeof window === 'undefined' || !active) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const tooltipW = Math.min(384, Math.max(260, vw - 24));
    const measuredH = tooltipRef.current?.offsetHeight ?? 230;

    const target = findVisibleTarget(currentStep.targetSelectors);
    if (!target) {
      setHoleRect(null);
      setTooltipPos({
        x: Math.max(12, Math.round((vw - tooltipW) / 2)),
        y: Math.max(76, Math.round((vh - measuredH) / 2)),
        width: tooltipW,
      });
      return;
    }

    const r = target.getBoundingClientRect();
    const pad = 6;
    const rawX = Math.max(8, r.left - pad);
    const rawY = Math.max(8, r.top - pad);
    const rawRight = Math.min(vw - 8, r.right + pad);
    const rawBottom = Math.min(vh - 8, r.bottom + pad);
    const clampedHole: BoxRect = {
      x: Math.round(rawX),
      y: Math.round(rawY),
      width: Math.max(24, Math.round(rawRight - rawX)),
      height: Math.max(24, Math.round(rawBottom - rawY)),
    };
    setHoleRect(clampedHole);

    // Choose best vertical placement: below hole -> above hole -> bottom pinned inside viewport
    const gap = 14;
    const spaceBelow = vh - (clampedHole.y + clampedHole.height) - gap - 12;
    const spaceAbove = clampedHole.y - gap - 12;

    let tipY: number;
    if (spaceBelow >= measuredH) {
      tipY = clampedHole.y + clampedHole.height + gap;
    } else if (spaceAbove >= measuredH) {
      tipY = clampedHole.y - measuredH - gap;
    } else if (spaceBelow >= spaceAbove) {
      tipY = Math.max(12, vh - measuredH - 12);
    } else {
      tipY = 12;
    }

    const preferredX = clampedHole.x;
    const tipX = Math.max(12, Math.min(vw - tooltipW - 12, preferredX));

    setTooltipPos({
      x: Math.round(tipX),
      y: Math.round(Math.max(12, Math.min(vh - measuredH - 12, tipY))),
      width: tooltipW,
    });
  }, [active, currentStep]);

  // Switch active Demo tab / AI Dock whenever step becomes active or index changes
  useEffect(() => {
    if (!active) return;
    onPrepareStep(currentStep);

    let cancelled = false;
    const settleTimer = window.setTimeout(() => {
      if (cancelled) return;
      const target = findVisibleTarget(currentStep.targetSelectors);
      if (target) {
        const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        target.scrollIntoView({
          behavior: prefersReduced ? 'auto' : 'smooth',
          block: 'center',
          inline: 'nearest',
        });
      }
      window.requestAnimationFrame(() => {
        if (!cancelled) recomputeLayout();
      });
    }, 90);

    return () => {
      cancelled = true;
      window.clearTimeout(settleTimer);
    };
  }, [active, currentStep, onPrepareStep, recomputeLayout]);

  useLayoutEffect(() => {
    if (!active) return;
    recomputeLayout();

    const onScrollOrResize = () => {
      recomputeLayout();
    };
    window.addEventListener('scroll', onScrollOrResize, { capture: true, passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });

    const target = findVisibleTarget(currentStep.targetSelectors);
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            recomputeLayout();
          })
        : null;
    if (target) ro?.observe(target);
    if (tooltipRef.current) ro?.observe(tooltipRef.current);

    return () => {
      window.removeEventListener('scroll', onScrollOrResize, { capture: true });
      window.removeEventListener('resize', onScrollOrResize);
      ro?.disconnect();
    };
  }, [active, currentStep, recomputeLayout]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onExit();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowRight' && safeIndex < totalSteps - 1) {
        onStepChange(safeIndex + 1);
      } else if (e.key === 'ArrowLeft' && safeIndex > 0) {
        onStepChange(safeIndex - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, safeIndex, totalSteps, onStepChange, onExit]);

  if (!active) return null;

  const isFirst = safeIndex === 0;
  const isLast = safeIndex === totalSteps - 1;

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label={isZh ? '交互式操作聚光灯引导' : 'Interactive spotlight walkthrough'}
      className="demo-spotlight-layer"
    >
      {/* Cutout Spotlight Ring */}
      {holeRect ? (
        <div
          aria-hidden="true"
          className="demo-spotlight-hole"
          style={{
            top: 0,
            left: 0,
            width: `${holeRect.width}px`,
            height: `${holeRect.height}px`,
            transform: `translate3d(${holeRect.x}px, ${holeRect.y}px, 0)`,
          }}
        />
      ) : null}

      {/* Viewport-Clamped Coach Tooltip Card */}
      <div
        ref={tooltipRef}
        className="demo-spotlight-tooltip rounded-2xl p-4 sm:p-5 space-y-3"
        style={{
          top: 0,
          left: 0,
          width: `${tooltipPos.width}px`,
          transform: `translate3d(${tooltipPos.x}px, ${tooltipPos.y}px, 0)`,
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 mono-micro-label text-[var(--signal-live-ink)]">
            <Compass className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              STEP {safeIndex + 1} / {totalSteps}
            </span>
          </span>

          <button
            type="button"
            onClick={onExit}
            aria-label={isZh ? '退出引导' : 'Exit Guide'}
            className="guide-action-btn inline-flex items-center gap-1 min-h-7 px-2 rounded-md border border-[var(--sp-border)] bg-[var(--secondary)] font-mono text-[11px] text-[var(--text-secondary)] hover:text-[var(--foreground)] cursor-pointer"
          >
            <X className="h-3 w-3" aria-hidden="true" />
            <span>{isZh ? '退出引导' : 'Exit Guide'}</span>
          </button>
        </div>

        <div>
          <h3 className="text-sm sm:text-[15px] font-semibold text-[var(--foreground)] m-0 leading-snug">
            {pickLocalized(currentStep.title, locale)}
          </h3>
          <p className="mt-1.5 text-xs sm:text-[13px] leading-relaxed text-[var(--text-body)] m-0">
            {pickLocalized(currentStep.instruction, locale)}
          </p>
        </div>

        <div
          style={{
            borderColor: 'var(--signal-live-border)',
            backgroundColor: 'var(--signal-live-bg)',
          }}
          className="rounded-lg border px-2.5 py-1.5 text-[11px] font-mono text-[var(--foreground)]"
        >
          {pickLocalized(currentStep.actionHint, locale)}
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            disabled={isFirst}
            onClick={() => onStepChange(Math.max(0, safeIndex - 1))}
            className={`guide-action-btn inline-flex items-center gap-1 min-h-9 px-3 rounded-lg border text-xs font-medium cursor-pointer ${
              isFirst
                ? 'border-[var(--sp-border-subtle)] bg-[var(--secondary)] text-[var(--muted-foreground)] opacity-50 cursor-not-allowed'
                : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--foreground)] hover:border-[var(--sp-border-strong)]'
            }`}
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isZh ? '上一步' : 'Prev'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (isLast) {
                onExit();
              } else {
                onStepChange(safeIndex + 1);
              }
            }}
            className="guide-action-btn inline-flex items-center gap-1.5 min-h-9 px-4 rounded-lg border border-[#00c758]/60 bg-[#00c758] text-xs font-semibold text-[#000101] hover:brightness-105 cursor-pointer"
          >
            <span>
              {isLast
                ? isZh
                  ? '完成引导'
                  : 'Finish Tour'
                : isZh
                  ? '下一步'
                  : 'Next'}
            </span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
