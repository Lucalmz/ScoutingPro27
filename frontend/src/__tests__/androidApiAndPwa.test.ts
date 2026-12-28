import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  androidBridge,
  clearPairedLanHost,
  resetPairedLanHostCacheForTesting,
  setPairedLanHost
} from '@/utils/androidBridge'
import { checkAppUpdate, isStaticCloudHost, listEvents } from '@/services/api'
import { isDesktopHost } from '@/services/photoStorage'
import { isMobileDevice } from '@/composables/useIsMobile'
import { registerPwaServiceWorker } from '@/utils/pwaUpdater'
import { triggerFileDownload } from '@/utils/offlineSync'
import { downloadCSV } from '@/utils/csvExport'

describe('Android Shell frontend adaptations (api, photoStorage, mobile, pwa, downloads)', () => {
  const origShell = window.__SP27_ANDROID_SHELL__

  beforeEach(() => {
    window.__SP27_ANDROID_SHELL__ = true
    sessionStorage.clear()
    localStorage.clear()
    resetPairedLanHostCacheForTesting()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (origShell !== undefined) window.__SP27_ANDROID_SHELL__ = origShell
    else delete window.__SP27_ANDROID_SHELL__
    resetPairedLanHostCacheForTesting()
  })

  it('forces isMobileDevice()=true and isDesktopHost()=false inside Android shell even on tablet widths', () => {
    expect(isMobileDevice()).toBe(true)
    expect(isDesktopHost()).toBe(false)
  })

  it('treats unpaired Android shell as static cloud host and switches to OkHttp relay when paired', async () => {
    expect(isStaticCloudHost()).toBe(true)
    const updateSpy = vi.spyOn(androidBridge.update, 'check').mockResolvedValue(null)
    expect(await checkAppUpdate()).toBeNull()
    expect(updateSpy).toHaveBeenCalledWith(false)

    const invokeSpy = vi.spyOn(androidBridge, 'invoke').mockResolvedValue({
      host: '192.168.1.50',
      port: 8080,
      scheme: 'http'
    })
    await setPairedLanHost({ host: '192.168.1.50', port: 8080, scheme: 'http' })
    expect(isStaticCloudHost()).toBe(false)

    localStorage.setItem('scoutingpro-user', JSON.stringify({ id: 'u1', username: 'alice', token: 'tok1' }))
    const relaySpy = vi.spyOn(androidBridge.net, 'httpRequest').mockResolvedValue({
      status: 200,
      statusText: 'OK',
      headers: {
        'content-type': 'application/json',
        'x-refreshed-token': 'tok2'
      },
      body: JSON.stringify([{ id: 'e1', name: 'Test', inviteCode: 'ABC2345', hostId: 'h1' }])
    })
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const events = await listEvents('u1')
    expect(events).toHaveLength(1)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(relaySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        path: '/api/events?userId=u1',
        headers: expect.objectContaining({ Authorization: 'Bearer tok1' })
      })
    )
    expect(JSON.parse(localStorage.getItem('scoutingpro-user')!).token).toBe('tok2')

    await clearPairedLanHost()
    expect(isStaticCloudHost()).toBe(true)
    invokeSpy.mockRestore()
  })

  it('skips registration and unregisters lingering service workers inside Android shell', async () => {
    const unregister = vi.fn().mockResolvedValue(true)
    const register = vi.fn()
    const getRegistrations = vi.fn().mockResolvedValue([{ unregister }])

    const handle = registerPwaServiceWorker({
      isDesktop: () => false,
      isAndroidShell: () => true,
      serviceWorker: {
        controller: null,
        register,
        getRegistrations,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      }
    })
    expect(handle).toBeNull()
    expect(register).not.toHaveBeenCalled()
    expect(getRegistrations).toHaveBeenCalledTimes(1)
    await Promise.resolve()
    await Promise.resolve()
    expect(unregister).toHaveBeenCalledTimes(1)
  })

  it('routes triggerFileDownload and downloadCSV to file.saveOrShare instead of blob anchors', () => {
    const saveSpy = vi.spyOn(androidBridge.file, 'saveOrShare').mockResolvedValue({ ok: true, uri: 'content://ok' })
    const appendSpy = vi.spyOn(document.body, 'appendChild')

    triggerFileDownload('sync.info', '{"ok":1}', 'application/json')
    expect(saveSpy).toHaveBeenCalledWith({
      filename: 'sync.info',
      content: '{"ok":1}',
      mimeType: 'application/json',
      mode: 'share'
    })
    expect(appendSpy).not.toHaveBeenCalled()

    downloadCSV('teams.csv', ['team', 'score'], [[27570, 120]])
    expect(saveSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        filename: 'teams.csv',
        mimeType: 'text/csv;charset=utf-8',
        mode: 'share'
      })
    )
    expect(appendSpy).not.toHaveBeenCalled()
  })
})
