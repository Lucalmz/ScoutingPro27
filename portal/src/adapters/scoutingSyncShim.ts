export * from '@sp27/services/scoutingSync/crdtSchema';
export * from '@sp27/services/scoutingSync/recordSignature';

export function withLocalCrdtWrite<T>(_eventId: string | null | undefined, fn: () => T): T {
  return fn();
}

export function getLocalCrdtWriteDepth(_eventId: string): number {
  return 0;
}

export const scoutingPhotoChannelPlugin = {
  name: 'demo-noop-photo-channel',
  canHandle: () => false,
  handle: () => false,
};

export function clearPhotoChunkBuffers(): void {
  // No-op in Demo mode
}
