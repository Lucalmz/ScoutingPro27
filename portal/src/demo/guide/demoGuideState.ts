import { reactive } from 'vue';
import { DEMO_GUIDE_STEPS } from './demoGuideSteps';

export interface DemoGuideState {
  active: boolean;
  stepIndex: number;
  triggeredByUser: boolean;
}

export const demoGuideState = reactive<DemoGuideState>({
  active: false,
  stepIndex: 0,
  triggeredByUser: false,
});

export function clampGuideStepIndex(index: number): number {
  const maxIdx = Math.max(0, DEMO_GUIDE_STEPS.length - 1);
  if (!Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(maxIdx, Math.trunc(index)));
}

export function startDemoGuide(stepIndex = 0, triggeredByUser = true): void {
  demoGuideState.stepIndex = clampGuideStepIndex(stepIndex);
  demoGuideState.triggeredByUser = triggeredByUser;
  demoGuideState.active = true;
}

export function stopDemoGuide(): void {
  demoGuideState.active = false;
  demoGuideState.triggeredByUser = false;
}

export function setDemoGuideStep(index: number, triggeredByUser = true): void {
  demoGuideState.stepIndex = clampGuideStepIndex(index);
  demoGuideState.triggeredByUser = triggeredByUser;
}
