<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useNavigationStore } from '@/stores/navigation';
import { useAiStore } from '../shims/demoAiStore';
import { DEMO_EVENT_ID } from '../providers/demoSeedData';
import { DEMO_GUIDE_STEPS, type DemoGuideStep, type GuideLocalizedText } from '../guide/demoGuideSteps';
import {
  demoGuideState,
  setDemoGuideStep,
  stopDemoGuide,
} from '../guide/demoGuideState';

interface BoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const supportsPopover =
  typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover');

const route = useRoute();
const router = useRouter();
const { locale } = useI18n();
const navStore = useNavigationStore();
const aiStore = useAiStore();

const isZh = computed(() => String(locale.value || 'zh').toLowerCase().startsWith('zh'));
const totalSteps = DEMO_GUIDE_STEPS.length;
const safeIndex = computed(() =>
  Math.max(0, Math.min(totalSteps - 1, demoGuideState.stepIndex)),
);
const currentStep = computed<DemoGuideStep>(() => DEMO_GUIDE_STEPS[safeIndex.value]!);
const isFirst = computed(() => safeIndex.value === 0);
const isLast = computed(() => safeIndex.value === totalSteps - 1);

const coachRef = ref<HTMLElement | null>(null);
const nextBtnRef = ref<HTMLButtonElement | null>(null);
const expandBtnRef = ref<HTMLButtonElement | null>(null);

const isCollapsed = ref(false);
const holeRect = ref<BoxRect | null>(null);
const coachPos = ref<{ x: number; y: number; width: number }>({
  x: 16,
  y: 96,
  width: 376,
});

let lastTargetEl: HTMLElement | null = null;
let scrolledStepId: string | null = null;
let openedDockByGuide = false;
let rafId: number | null = null;
let settleTimers: number[] = [];
let mutationObserver: MutationObserver | null = null;

function pickText(text: GuideLocalizedText): string {
  return isZh.value ? text.zh : text.en;
}

function findVisibleTarget(selectors: readonly string[]): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  for (const selector of selectors) {
    const candidates = document.querySelectorAll<HTMLElement>(selector);
    for (const el of candidates) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 4 && rect.height > 4) {
        return el;
      }
    }
  }
  return null;
}

function clearSettleTimers(): void {
  for (const id of settleTimers) {
    window.clearTimeout(id);
  }
  settleTimers = [];
}

function syncPopoverVisibility(open: boolean): void {
  const el = coachRef.value as (HTMLElement & {
    showPopover?: () => void;
    hidePopover?: () => void;
    matches?: (s: string) => boolean;
  }) | null;
  if (!el || !supportsPopover) return;
  try {
    const isCurrentlyOpen = Boolean(el.matches?.(':popover-open'));
    if (open && !isCurrentlyOpen) {
      el.showPopover?.();
    } else if (!open && isCurrentlyOpen) {
      el.hidePopover?.();
    }
  } catch {
    // Ignore transient DOM detachment errors
  }
}

function recomputeLayout(allowScroll = false): void {
  if (typeof window === 'undefined' || !demoGuideState.active) return;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cardW = isCollapsed.value
    ? Math.min(340, Math.max(248, vw - 24))
    : Math.min(392, Math.max(268, vw - 24));
  const measuredH = coachRef.value?.offsetHeight || (isCollapsed.value ? 54 : 264);

  const target = findVisibleTarget(currentStep.value.targetSelectors);
  lastTargetEl = target;

  if (target && allowScroll && scrolledStepId !== currentStep.value.id) {
    const rPre = target.getBoundingClientRect();
    const needsScroll =
      rPre.height < vh * 0.78
        ? rPre.top < 54 || rPre.bottom > vh - 36
        : rPre.top < 46 || rPre.top > vh * 0.55;
    scrolledStepId = currentStep.value.id;
    if (needsScroll) {
      const prefersReduced =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block: 'nearest',
        inline: 'nearest',
      });
    }
  }

  if (!target) {
    holeRect.value = null;
    coachPos.value = {
      x: Math.max(12, Math.round((vw - cardW) / 2)),
      y: Math.max(56, Math.round((vh - measuredH) / 2)),
      width: cardW,
    };
    return;
  }

  const r = target.getBoundingClientRect();
  const pad = 6;
  const rawX = Math.max(8, r.left - pad);
  const rawY = Math.max(8, r.top - pad);
  const rawRight = Math.min(vw - 8, r.right + pad);
  const rawBottom = Math.min(vh - 8, r.bottom + pad);
  const hole: BoxRect = {
    x: Math.round(rawX),
    y: Math.round(rawY),
    width: Math.max(24, Math.round(rawRight - rawX)),
    height: Math.max(24, Math.round(rawBottom - rawY)),
  };
  holeRect.value = hole;

  if (isCollapsed.value) {
    coachPos.value = {
      x: Math.max(12, Math.round(vw - cardW - 14)),
      y: Math.max(12, Math.round(vh - measuredH - 14)),
      width: cardW,
    };
    return;
  }

  const gap = 14;
  const edgePad = 12;
  const spaceBelow = vh - (hole.y + hole.height) - gap - edgePad;
  const spaceAbove = hole.y - gap - edgePad;
  const spaceRight = vw - (hole.x + hole.width) - gap - edgePad;
  const spaceLeft = hole.x - gap - edgePad;

  let tipX = Math.max(edgePad, Math.min(vw - cardW - edgePad, hole.x));
  let tipY = Math.max(edgePad, vh - measuredH - edgePad);

  if (spaceBelow >= measuredH) {
    tipY = hole.y + hole.height + gap;
  } else if (spaceAbove >= measuredH) {
    tipY = hole.y - measuredH - gap;
  } else if (vw >= 760 && spaceRight >= cardW) {
    tipX = hole.x + hole.width + gap;
    tipY = Math.max(edgePad, Math.min(vh - measuredH - edgePad, hole.y));
  } else if (vw >= 760 && spaceLeft >= cardW) {
    tipX = hole.x - cardW - gap;
    tipY = Math.max(edgePad, Math.min(vh - measuredH - edgePad, hole.y));
  } else if (vw >= 640) {
    // Dock cleanly in bottom-right corner inside viewport when target fills screen
    tipX = vw - cardW - edgePad;
    tipY = vh - measuredH - edgePad;
  } else {
    // Mobile: center horizontally at bottom edge
    tipX = Math.round((vw - cardW) / 2);
    tipY = vh - measuredH - edgePad;
  }

  coachPos.value = {
    x: Math.round(Math.max(edgePad, Math.min(vw - cardW - edgePad, tipX))),
    y: Math.round(Math.max(edgePad, Math.min(vh - measuredH - edgePad, tipY))),
    width: cardW,
  };
}

function scheduleLayoutRefresh(allowScroll = false): void {
  if (typeof window === 'undefined' || !demoGuideState.active) return;
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId);
  }
  rafId = window.requestAnimationFrame(() => {
    rafId = null;
    recomputeLayout(allowScroll);
  });
}

async function prepareStep(step: DemoGuideStep): Promise<void> {
  scrolledStepId = null;
  const currentTab = route.query.tab as string | undefined;
  const eventIdParam = (route.params.eventId as string | undefined) || DEMO_EVENT_ID;

  if (route.name !== 'event') {
    navStore.clearEventPosition(eventIdParam);
  }
  if (route.name === 'team-detail' || route.name !== 'event' || currentTab !== step.tab) {
    await router.replace({
      path: `/event/${eventIdParam}`,
      query: { tab: step.tab },
    });
  }

  const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 769;
  if (step.openAiDock && isDesktop) {
    if (!aiStore.isDockOpen) {
      openedDockByGuide = true;
    }
    aiStore.setDockOpen(true);
  } else if (openedDockByGuide) {
    openedDockByGuide = false;
    aiStore.setDockOpen(false);
  }

  clearSettleTimers();
  await nextTick();
  scheduleLayoutRefresh(true);

  for (const delayMs of [100, 320, 620, 950]) {
    const timer = window.setTimeout(() => {
      scheduleLayoutRefresh(true);
    }, delayMs);
    settleTimers.push(timer);
  }

  if (demoGuideState.triggeredByUser) {
    await nextTick();
    if (isCollapsed.value) {
      expandBtnRef.value?.focus({ preventScroll: true });
    } else {
      nextBtnRef.value?.focus({ preventScroll: true });
    }
  }
}

function attachObservers(): void {
  if (typeof window === 'undefined') return;
  if (!mutationObserver) {
    const appRoot = document.getElementById('app') || document.body;
    mutationObserver = new MutationObserver(() => {
      scheduleLayoutRefresh(false);
    });
    // Why: Exclude inline `style` from MutationObserver so 60fps WAAPI/motion-v frames don't trigger per-frame layout reads.
    mutationObserver.observe(appRoot, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });
  }
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('scroll', onViewportChange, true);
  window.addEventListener('keydown', onKeyDown);
}

function detachObservers(): void {
  if (typeof window === 'undefined') return;
  mutationObserver?.disconnect();
  mutationObserver = null;
  window.removeEventListener('resize', onViewportChange);
  window.removeEventListener('scroll', onViewportChange, true);
  window.removeEventListener('keydown', onKeyDown);
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId);
    rafId = null;
  }
  clearSettleTimers();
}

function onViewportChange(): void {
  scheduleLayoutRefresh(false);
}

function onKeyDown(e: KeyboardEvent): void {
  if (!demoGuideState.active) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    handleExit();
    return;
  }
  const tag = (e.target as HTMLElement | null)?.tagName;
  const isEditable = (e.target as HTMLElement | null)?.isContentEditable;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || isEditable) return;

  if (e.key === 'ArrowRight' && !isLast.value) {
    e.preventDefault();
    setDemoGuideStep(safeIndex.value + 1, true);
  } else if (e.key === 'ArrowLeft' && !isFirst.value) {
    e.preventDefault();
    setDemoGuideStep(safeIndex.value - 1, true);
  }
}

function handlePrev(): void {
  if (!isFirst.value) {
    setDemoGuideStep(safeIndex.value - 1, true);
  }
}

function handleNext(): void {
  if (isLast.value) {
    handleExit();
  } else {
    setDemoGuideStep(safeIndex.value + 1, true);
  }
}

function handleSelectStep(idx: number): void {
  setDemoGuideStep(idx, true);
}

function handleToggleCollapse(): void {
  isCollapsed.value = !isCollapsed.value;
  void nextTick(() => {
    scheduleLayoutRefresh(false);
  });
}

function handleExit(): void {
  const targetToFocus = lastTargetEl;
  if (openedDockByGuide) {
    openedDockByGuide = false;
    aiStore.setDockOpen(false);
  }
  stopDemoGuide();
  void nextTick(() => {
    if (targetToFocus && targetToFocus.isConnected) {
      const focusable = targetToFocus.matches('button,a,input,select,textarea,[tabindex]')
        ? targetToFocus
        : targetToFocus.querySelector<HTMLElement>('button,a,input,select,textarea,[tabindex]');
      focusable?.focus({ preventScroll: true });
    }
  });
}

watch(
  () => demoGuideState.active,
  async (active) => {
    if (active) {
      isCollapsed.value = false;
      await nextTick();
      syncPopoverVisibility(true);
      attachObservers();
      await prepareStep(currentStep.value);
    } else {
      detachObservers();
      syncPopoverVisibility(false);
      holeRect.value = null;
      if (openedDockByGuide) {
        openedDockByGuide = false;
        aiStore.setDockOpen(false);
      }
    }
  },
  { immediate: true },
);

watch(
  () => demoGuideState.stepIndex,
  async () => {
    if (!demoGuideState.active) return;
    await prepareStep(currentStep.value);
  },
);

watch(isZh, () => {
  if (demoGuideState.active) {
    void nextTick(() => scheduleLayoutRefresh(false));
  }
});

onMounted(() => {
  if (demoGuideState.active) {
    syncPopoverVisibility(true);
    attachObservers();
    void prepareStep(currentStep.value);
  }
});

onBeforeUnmount(() => {
  detachObservers();
  syncPopoverVisibility(false);
});

const ribbonInsideTop = computed(() => (holeRect.value ? holeRect.value.y < 38 : false));
const progressScale = computed(() => (safeIndex.value + 1) / totalSteps);
</script>

<template>
  <!-- Non-blocking Spotlight Frame & Scanning Highlight Strip -->
  <div v-if="demoGuideState.active" class="demo-guide-spotlight-backdrop" aria-hidden="true">
    <div v-if="!holeRect" class="demo-guide-fallback-scrim" />
    <div
      v-else
      class="demo-guide-hole"
      :style="{
        width: `${holeRect.width}px`,
        height: `${holeRect.height}px`,
        transform: `translate3d(${holeRect.x}px, ${holeRect.y}px, 0)`,
      }"
    >
      <div class="demo-guide-hole-scanbar" />
      <div
        class="demo-guide-target-ribbon"
        :class="{ 'is-inside': ribbonInsideTop }"
      >
        <span class="demo-guide-ribbon-dot" />
        <span>{{ pickText(currentStep.calloutTag) }}</span>
      </div>
    </div>
  </div>

  <!-- Persistent Top-Layer Non-Modal Coach Card (popover="manual") -->
  <section
    ref="coachRef"
    role="dialog"
    aria-modal="false"
    aria-labelledby="demo-guide-step-title"
    aria-describedby="demo-guide-step-desc"
    class="demo-guide-coach-card"
    :class="{ 'is-collapsed': isCollapsed, 'is-fallback-open': !supportsPopover && demoGuideState.active }"
    :popover="supportsPopover ? 'manual' : undefined"
    :style="{
      width: `${coachPos.width}px`,
      transform: `translate3d(${coachPos.x}px, ${coachPos.y}px, 0)`,
    }"
  >
    <template v-if="demoGuideState.active">
      <!-- Top Signal Progress Highlight Bar -->
      <div class="demo-guide-progress-track" aria-hidden="true">
        <div
          class="demo-guide-progress-fill"
          :style="{ transform: `scaleX(${progressScale})` }"
        />
      </div>

      <div v-if="isCollapsed" class="demo-guide-collapsed-bar">
        <div class="demo-guide-collapsed-left">
          <span class="demo-guide-step-pill">
            {{ safeIndex + 1 }}/{{ totalSteps }}
          </span>
          <span id="demo-guide-step-title" class="demo-guide-collapsed-title">
            {{ pickText(currentStep.calloutTag) }}
          </span>
        </div>
        <div class="demo-guide-collapsed-actions">
          <button
            ref="expandBtnRef"
            type="button"
            class="demo-guide-mini-btn"
            @click="handleToggleCollapse"
          >
            <span class="material-icons">unfold_more</span>
            <span>{{ isZh ? '展开' : 'Expand' }}</span>
          </button>
          <button
            type="button"
            class="demo-guide-mini-btn is-exit"
            @click="handleExit"
          >
            <span class="material-icons">close</span>
          </button>
        </div>
      </div>

      <div v-else class="demo-guide-card-inner">
        <div class="demo-guide-card-head">
          <span class="demo-guide-badge">
            <span class="material-icons demo-guide-badge-icon" aria-hidden="true">explore</span>
            <span>{{ pickText(currentStep.badge) }}</span>
          </span>

          <div class="demo-guide-head-actions">
            <button
              type="button"
              class="demo-guide-icon-action"
              :title="isZh ? '收起为迷你提示条' : 'Collapse to mini bar'"
              @click="handleToggleCollapse"
            >
              <span class="material-icons">unfold_less</span>
            </button>
            <button
              type="button"
              class="demo-guide-exit-btn"
              data-testid="demo-guide-exit-btn"
              @click="handleExit"
            >
              <span class="material-icons">close</span>
              <span>{{ isZh ? '退出' : 'Exit' }}</span>
            </button>
          </div>
        </div>

        <h3 id="demo-guide-step-title" class="demo-guide-title">
          {{ pickText(currentStep.title) }}
        </h3>

        <p id="demo-guide-step-desc" class="demo-guide-desc">
          {{ pickText(currentStep.instruction) }}
        </p>

        <!-- Prominent Left-Accented Action Highlight Bar ("该干啥") -->
        <div class="demo-guide-action-bar" data-testid="demo-guide-action-bar">
          <span class="material-icons demo-guide-action-icon" aria-hidden="true">bolt</span>
          <div class="demo-guide-action-copy">
            <span class="demo-guide-action-kicker">
              {{ isZh ? '现在试试这样做' : 'TRY THIS NOW' }}
            </span>
            <span class="demo-guide-action-text">
              {{ pickText(currentStep.actionHint) }}
            </span>
          </div>
        </div>

        <!-- Clickable 10-Step Progress Dots -->
        <div
          class="demo-guide-step-dots"
          role="tablist"
          :aria-label="isZh ? '引导步骤进度' : 'Guide step progress'"
        >
          <button
            v-for="(step, idx) in DEMO_GUIDE_STEPS"
            :key="step.id"
            type="button"
            role="tab"
            :aria-selected="idx === safeIndex"
            :aria-label="`${idx + 1}. ${pickText(step.title)}`"
            class="demo-guide-dot"
            :class="{ 'is-active': idx === safeIndex, 'is-done': idx < safeIndex }"
            @click="handleSelectStep(idx)"
          />
        </div>

        <div class="demo-guide-footer">
          <button
            type="button"
            class="demo-guide-btn-prev"
            data-testid="demo-guide-prev-btn"
            :disabled="isFirst"
            @click="handlePrev"
          >
            <span class="material-icons">arrow_back</span>
            <span>{{ isZh ? '上一步' : 'Prev' }}</span>
          </button>

          <span class="demo-guide-counter">
            {{ safeIndex + 1 }} / {{ totalSteps }}
          </span>

          <button
            ref="nextBtnRef"
            type="button"
            class="demo-guide-btn-next"
            data-testid="demo-guide-next-btn"
            @click="handleNext"
          >
            <span>
              {{
                isLast
                  ? isZh
                    ? '完成引导'
                    : 'Finish Tour'
                  : isZh
                    ? '下一步'
                    : 'Next'
              }}
            </span>
            <span class="material-icons">{{ isLast ? 'check' : 'arrow_forward' }}</span>
          </button>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.demo-guide-spotlight-backdrop {
  position: fixed;
  inset: 0;
  z-index: 99980;
  overflow: hidden;
  pointer-events: none;
}

.demo-guide-fallback-scrim {
  position: fixed;
  inset: 0;
  background: rgba(4, 7, 10, 0.45);
  pointer-events: none;
}

.demo-guide-hole {
  position: fixed;
  top: 0;
  left: 0;
  border-radius: 12px;
  border: 2px solid #39ff14;
  box-shadow: 0 0 0 9999px rgba(4, 7, 10, 0.72);
  pointer-events: none;
  overflow: visible;
  transition-property: transform, opacity;
  transition-duration: 260ms;
  transition-timing-function: cubic-bezier(0.16, 1, 0.3, 1);
}

.demo-guide-hole-scanbar {
  position: absolute;
  top: 0;
  left: 8px;
  right: 8px;
  height: 3px;
  border-radius: 9999px;
  overflow: hidden;
  background: rgba(57, 255, 20, 0.22);
}

.demo-guide-hole-scanbar::after {
  content: '';
  position: absolute;
  inset: 0;
  width: 42%;
  border-radius: 9999px;
  background: #39ff14;
  animation: demo-guide-scan-sweep 2400ms cubic-bezier(0.4, 0, 0.2, 1) infinite;
}

@keyframes demo-guide-scan-sweep {
  0% {
    transform: translateX(-100%);
  }
  100% {
    transform: translateX(250%);
  }
}

.demo-guide-target-ribbon {
  position: absolute;
  top: -30px;
  left: 0;
  max-width: min(360px, calc(100vw - 24px));
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 6px;
  background: #39ff14;
  color: #07090a;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.03em;
  line-height: 1.25;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.48);
}

.demo-guide-target-ribbon.is-inside {
  top: 8px;
  left: 8px;
}

.demo-guide-ribbon-dot {
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  background: #07090a;
  flex-shrink: 0;
}

.demo-guide-coach-card {
  position: fixed;
  inset: auto;
  top: 0;
  left: 0;
  margin: 0;
  padding: 0;
  max-width: none;
  max-height: none;
  z-index: 99990;
  pointer-events: auto;
  border-radius: 14px;
  border: 1px solid #2b353e;
  background: #11161b;
  color: #e6ebee;
  box-shadow: 0 22px 52px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  overflow: hidden;
  transition-property: transform, opacity;
  transition-duration: 240ms;
  transition-timing-function: cubic-bezier(0.16, 1, 0.3, 1);
}

.demo-guide-coach-card:not(:popover-open):not(.is-fallback-open) {
  display: none;
}

.demo-guide-coach-card:popover-open,
.demo-guide-coach-card.is-fallback-open {
  display: block;
}

.demo-guide-progress-track {
  width: 100%;
  height: 3px;
  background: #1d252c;
  overflow: hidden;
}

.demo-guide-progress-fill {
  width: 100%;
  height: 100%;
  background: #39ff14;
  transform-origin: left center;
  transition-property: transform;
  transition-duration: 260ms;
  transition-timing-function: cubic-bezier(0.16, 1, 0.3, 1);
}

.demo-guide-collapsed-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
}

.demo-guide-collapsed-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.demo-guide-step-pill {
  flex-shrink: 0;
  padding: 2px 7px;
  border-radius: 9999px;
  background: rgba(57, 255, 20, 0.14);
  border: 1px solid rgba(57, 255, 20, 0.42);
  color: #8df56e;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 700;
}

.demo-guide-collapsed-title {
  font-size: 12px;
  font-weight: 600;
  color: #e6ebee;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.demo-guide-collapsed-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.demo-guide-mini-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid #2b353e;
  background: #182026;
  color: #e6ebee;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.demo-guide-mini-btn .material-icons {
  font-size: 15px;
}

.demo-guide-card-inner {
  padding: 14px 16px 15px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.demo-guide-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.demo-guide-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: #8df56e;
}

.demo-guide-badge-icon {
  font-size: 14px;
  color: #39ff14;
}

.demo-guide-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.demo-guide-icon-action,
.demo-guide-exit-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid #28313a;
  background: #182026;
  color: #b4bfc7;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 220ms ease, color 220ms ease, background-color 220ms ease;
}

.demo-guide-icon-action {
  padding: 0 6px;
}

.demo-guide-icon-action .material-icons,
.demo-guide-exit-btn .material-icons {
  font-size: 14px;
}

.demo-guide-icon-action:hover,
.demo-guide-exit-btn:hover {
  border-color: #485662;
  color: #ffffff;
}

.demo-guide-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.35;
  color: #f3f6f8;
}

.demo-guide-desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: #b9c3cb;
}

.demo-guide-action-bar {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 11px;
  border-radius: 8px;
  border: 1px solid rgba(57, 255, 20, 0.36);
  border-left: 3px solid #39ff14;
  background: rgba(57, 255, 20, 0.09);
}

.demo-guide-action-icon {
  font-size: 16px;
  color: #39ff14;
  margin-top: 1px;
  flex-shrink: 0;
}

.demo-guide-action-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.demo-guide-action-kicker {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #8df56e;
}

.demo-guide-action-text {
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  color: #edf5ef;
}

.demo-guide-step-dots {
  display: flex;
  align-items: center;
  gap: 5px;
  padding-top: 2px;
}

.demo-guide-dot {
  flex: 1;
  height: 5px;
  border: 0;
  border-radius: 9999px;
  background: #252e36;
  padding: 0;
  cursor: pointer;
  transition: background-color 220ms ease, transform 220ms ease;
}

.demo-guide-dot.is-done {
  background: rgba(57, 255, 20, 0.45);
}

.demo-guide-dot.is-active {
  background: #39ff14;
}

.demo-guide-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 2px;
}

.demo-guide-counter {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  color: #8f9ca6;
}

.demo-guide-btn-prev,
.demo-guide-btn-next {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 34px;
  padding: 0 12px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 220ms ease, border-color 220ms ease, opacity 220ms ease;
}

.demo-guide-btn-prev {
  border: 1px solid #2b353e;
  background: #182026;
  color: #e6ebee;
}

.demo-guide-btn-prev:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.demo-guide-btn-next {
  border: 1px solid #39ff14;
  background: #39ff14;
  color: #07090a;
  font-weight: 700;
}

.demo-guide-btn-prev .material-icons,
.demo-guide-btn-next .material-icons {
  font-size: 15px;
}

/* motion-exempt: @media (prefers-reduced-motion: reduce) degradation per AGENTS.md §5 #1 */
@media (prefers-reduced-motion: reduce) {
  .demo-guide-hole,
  .demo-guide-coach-card,
  .demo-guide-progress-fill,
  .demo-guide-dot,
  .demo-guide-btn-prev,
  .demo-guide-btn-next,
  .demo-guide-icon-action,
  .demo-guide-exit-btn {
    transition-duration: 0ms;
  }

  .demo-guide-hole-scanbar::after {
    animation: none;
    width: 100%;
    transform: none;
  }
}
</style>
