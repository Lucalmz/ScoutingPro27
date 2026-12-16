export const scoutingPhotoChannelPlugin = {
  name: 'demo-noop-photo-channel',
  canHandle: () => false,
  handle: () => false,
};

export function clearPhotoChunkBuffers(): void {
  // No-op in Demo mode
}
