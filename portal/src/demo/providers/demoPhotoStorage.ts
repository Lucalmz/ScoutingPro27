import { isMobileDevice } from '@sp27/composables/useIsMobile';

const demoPhotoMap = new Map<string, string>();

/**
 * In Demo mode, desktop viewports always act as Host (even on GitHub Pages / custom domains),
 * while mobile viewports (<768px) switch to the mobile client wizard UI cleanly.
 */
export function isDesktopHost(): boolean {
  if (typeof window === 'undefined') return true;
  return !isMobileDevice();
}

export async function uploadPhotoViaWebRtcChunks(
  _eventId: string,
  _key: string,
  _dataUrl: string,
): Promise<boolean> {
  return false;
}

export async function savePhoto(key: string, dataUrl: string, _eventId: string): Promise<string> {
  demoPhotoMap.set(key, dataUrl);
  return key;
}

export async function getPhotoUrl(key: string, _eventId: string): Promise<string | null> {
  return demoPhotoMap.get(key) ?? null;
}

export async function deletePhoto(key: string, _eventId: string): Promise<void> {
  demoPhotoMap.delete(key);
}

export async function flushOfflinePhotos(_eventId: string): Promise<number> {
  return 0;
}

export function clearDemoPhotos(): void {
  demoPhotoMap.clear();
}
