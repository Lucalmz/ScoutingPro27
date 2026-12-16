export interface CalibratedClock {
  now: () => number;
  isCalibrated: () => boolean;
  offsetMs: () => number;
}

const demoClock: CalibratedClock = {
  now: () => Date.now(),
  isCalibrated: () => true,
  offsetMs: () => 0,
};

export function getCalibratedClockForEvent(_eventId: string): CalibratedClock {
  return demoClock;
}

export function releaseCalibratedClock(_eventId: string): void {
  // No-op in Demo mode
}

export function clearAllCalibratedClocks(): void {
  // No-op in Demo mode
}

export function migrateClockAnchor(_oldEventId: string, _newEventId: string): void {
  // No-op in Demo mode
}
