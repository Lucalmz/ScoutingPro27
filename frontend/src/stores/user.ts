import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { login as apiLogin } from '@/services/api'
import { useToastStore } from '@/stores/toast'
import type { User } from '@/types'
import { i18n } from '@/i18n'

const beforeLogoutHooks = new Set<() => void | Promise<void>>()

/**
 * 注册登出前置清理/落盘钩子（例如在清理 JWT 前先 Flush CRDT 状态到共享 H2）。
 * 返回取消注册函数。
 */
export function registerBeforeLogoutHook(hook: () => void | Promise<void>): () => void {
  beforeLogoutHooks.add(hook)
  return () => {
    beforeLogoutHooks.delete(hook)
  }
}

export function clearBeforeLogoutHooksForTesting(): void {
  beforeLogoutHooks.clear()
}

export const useUserStore = defineStore('user', () => {
  const user = ref<User | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)

  const isLoggedIn = computed(() => user.value !== null)
  const userId = computed(() => user.value?.id ?? '')
  const username = computed(() => user.value?.username ?? '')
  const token = computed(() => user.value?.token ?? '')

  // Try to restore from localStorage
  function restoreFromCache() {
    const cached = localStorage.getItem('scoutingpro-user')
    if (cached) {
      try {
        user.value = JSON.parse(cached) as User
      } catch {
        localStorage.removeItem('scoutingpro-user')
      }
    }
  }

  // Eager restore on store initialization
  if (typeof window !== 'undefined') {
    restoreFromCache()
  }

  function isStandalonePwaMode(): boolean {
    if (typeof window === 'undefined') return false
    const host = window.location.hostname
    return (
      host.includes('github.io') ||
      host.includes('pages.dev') ||
      host.includes('vercel.app') ||
      host.includes('netlify.app') ||
      host.includes('gitlab.io')
    )
  }

  async function login(usernameInput: string, passwordInput: string): Promise<boolean> {
    loading.value = true
    error.value = null
    try {
      const u = await apiLogin({ username: usernameInput, password: passwordInput })
      user.value = u
      localStorage.setItem('scoutingpro-user', JSON.stringify(u))
      return true
    } catch (e: any) {
      if (isStandalonePwaMode() || e?.name === 'TypeError' || e?.message?.includes('Failed to fetch') || e?.status === 404) {
        const clientUser: User = {
          id: 'scout-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
          username: usernameInput,
          token: 'pwa-' + Date.now().toString(36)
        }
        user.value = clientUser
        localStorage.setItem('scoutingpro-user', JSON.stringify(clientUser))
        return true
      }
      const msg = e.message ?? 'Login failed'
      error.value = msg
      useToastStore().showError(e, i18n.global.t('toast.login_failed'))
      return false
    } finally {
      loading.value = false
    }
  }

  async function register(usernameInput: string, passwordInput: string): Promise<boolean> {
    loading.value = true
    error.value = null
    try {
      const { register: apiRegister } = await import('@/services/api')
      const u = await apiRegister({ username: usernameInput, password: passwordInput })
      user.value = u
      localStorage.setItem('scoutingpro-user', JSON.stringify(u))
      return true
    } catch (e: any) {
      if (isStandalonePwaMode() || e?.name === 'TypeError' || e?.message?.includes('Failed to fetch') || e?.status === 404) {
        const clientUser: User = {
          id: 'scout-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
          username: usernameInput,
          token: 'pwa-' + Date.now().toString(36)
        }
        user.value = clientUser
        localStorage.setItem('scoutingpro-user', JSON.stringify(clientUser))
        return true
      }
      const msg = e.message ?? 'Registration failed'
      error.value = msg
      useToastStore().showError(e, i18n.global.t('toast.register_failed'))
      return false
    } finally {
      loading.value = false
    }
  }

  async function rename(
    optionsOrName: string | { newUsername?: string; oldPassword?: string; newPassword?: string },
    legacyPassword?: string
  ): Promise<{ success: boolean; oldId: string; newId: string; newUsername: string; error?: string }> {
    if (!user.value) {
      return { success: false, oldId: '', newId: '', newUsername: '', error: 'Not logged in' }
    }
    error.value = null
    const oldId = user.value.id
    const currentUsername = user.value.username

    let targetUsername = currentUsername
    let oldPassword = ''
    let newPassword = ''

    if (typeof optionsOrName === 'string') {
      targetUsername = optionsOrName.trim() || currentUsername
      newPassword = legacyPassword || ''
    } else {
      targetUsername = optionsOrName.newUsername?.trim() || currentUsername
      oldPassword = optionsOrName.oldPassword || ''
      newPassword = optionsOrName.newPassword || ''
    }

    try {
      const { renameUser: apiRenameUser } = await import('@/services/api')
      const res = await apiRenameUser({
        newUsername: targetUsername,
        oldPassword: oldPassword || undefined,
        newPassword: newPassword || undefined
      })
      const immutableId = oldId || res.id
      user.value = {
        ...user.value,
        id: immutableId,
        username: res.username,
        token: res.token || user.value.token
      }
      localStorage.setItem('scoutingpro-user', JSON.stringify(user.value))

      const [{ useRecordStore }, { useScheduleStore }, { usePitScoutStore }] = await Promise.all([
        import('@/stores/records'),
        import('@/stores/schedule'),
        import('@/stores/pitScout')
      ])
      useRecordStore().migrateScoutId(oldId, user.value.id, res.username)
      useScheduleStore().migrateScoutId(oldId, user.value.id, res.username)
      usePitScoutStore().migrateScoutId(oldId, user.value.id, res.username)

      return { success: true, oldId, newId: user.value.id, newUsername: res.username }
    } catch (e: any) {
      const errMsg = e?.message || ''
      const isHttpError = /failed \(\d+\)/.test(errMsg)
      if (isHttpError) {
        error.value = errMsg
        return { success: false, oldId, newId: oldId, newUsername: currentUsername, error: errMsg }
      }
      console.warn('Backend unreachable, updating local state offline:', e)
      user.value = {
        ...user.value,
        id: oldId,
        username: targetUsername
      }
      localStorage.setItem('scoutingpro-user', JSON.stringify(user.value))

      const [{ useRecordStore }, { useScheduleStore }, { usePitScoutStore }] = await Promise.all([
        import('@/stores/records'),
        import('@/stores/schedule'),
        import('@/stores/pitScout')
      ])
      useRecordStore().migrateScoutId(oldId, oldId, targetUsername)
      useScheduleStore().migrateScoutId(oldId, oldId, targetUsername)
      usePitScoutStore().migrateScoutId(oldId, oldId, targetUsername)

      return { success: true, oldId, newId: oldId, newUsername: targetUsername }
    }
  }

  function updateNickname(newUsername: string, _password?: string) {
    if (!newUsername || !newUsername.trim()) return
    const trimmed = newUsername.trim()
    const oldId = user.value?.id || ''
    if (user.value) {
      user.value = {
        ...user.value,
        username: trimmed
      }
      localStorage.setItem('scoutingpro-user', JSON.stringify(user.value))
    }
    if (oldId) {
      Promise.all([
        import('@/stores/records'),
        import('@/stores/schedule'),
        import('@/stores/pitScout')
      ])
        .then(([{ useRecordStore }, { useScheduleStore }, { usePitScoutStore }]) => {
          useRecordStore().migrateScoutId(oldId, oldId, trimmed)
          useScheduleStore().migrateScoutId(oldId, oldId, trimmed)
          usePitScoutStore().migrateScoutId(oldId, oldId, trimmed)
        })
        .catch((e) => {
          console.warn('[userStore] Error propagating nickname update to stores:', e)
        })
    }
  }

  async function mergeAccount(
    targetUsername: string,
    targetPassword: string
  ): Promise<{ success: boolean; oldId: string; newId: string; newUsername: string; error?: string }> {
    if (!user.value) {
      return { success: false, oldId: '', newId: '', newUsername: '', error: 'Not logged in' }
    }
    const oldId = user.value.id
    const currentUsername = user.value.username

    loading.value = true
    error.value = null

    try {
      const { useConnectionStore } = await import('@/stores/connection')
      const { useEventStore } = await import('@/stores/events')
      const connStore = useConnectionStore()
      const eventStore = useEventStore()

      const cleanTargetUser = targetUsername.trim()
      // Preserve exact password whitespace per CONTRACT.md §1
      const rawTargetPwd = targetPassword ?? ''
      let res: { id: string; username: string; token?: string }

      const isRemoteClient = Boolean(
        connStore.rtcService && (!connStore.rtcService.isHostMode() || connStore.sessionConflict)
      )

      if (isRemoteClient && connStore.rtcService) {
        try {
          const mergeResult = await connStore.rtcService.requestAccountMerge(
            cleanTargetUser,
            rawTargetPwd,
            oldId,
            currentUsername
          )
          if (!mergeResult.success || !mergeResult.newId) {
            throw new Error(mergeResult.error || 'Failed to merge account via Host')
          }
          res = {
            id: mergeResult.newId,
            username: mergeResult.newUsername || cleanTargetUser,
            token: mergeResult.token
          }
        } catch (webrtcErr: any) {
          const msg = webrtcErr?.message || ''
          if (msg.includes('credentials') || msg.includes('password') || msg.includes('401')) {
            throw webrtcErr
          }
          const { mergeUser: apiMergeUser } = await import('@/services/api')
          res = await apiMergeUser({
            targetUsername: cleanTargetUser,
            targetPassword: rawTargetPwd
          })
        }
      } else {
        const { mergeUser: apiMergeUser } = await import('@/services/api')
        const apiRes = await apiMergeUser({
          targetUsername: cleanTargetUser,
          targetPassword: rawTargetPwd
        })
        if (!apiRes || !apiRes.id) {
          throw new Error('Invalid response from merge API')
        }
        res = apiRes
      }

      const targetId = res.id
      const targetName = res.username

      // Update user state to target user
      user.value = {
        id: targetId,
        username: targetName,
        token: res.token || user.value.token
      }
      localStorage.setItem('scoutingpro-user', JSON.stringify(user.value))

      // Migrate records, schedules, and pit scouting locally
      const [{ useRecordStore }, { useScheduleStore }, { usePitScoutStore }] = await Promise.all([
        import('@/stores/records'),
        import('@/stores/schedule'),
        import('@/stores/pitScout')
      ])
      useRecordStore().migrateScoutId(oldId, targetId, targetName)
      useScheduleStore().migrateScoutId(oldId, targetId, targetName)
      usePitScoutStore().migrateScoutId(oldId, targetId, targetName)

      // Broadcast identity migration via WebRTC if connected
      const currentEventId = eventStore.currentEvent?.id
      if (currentEventId && connStore.rtcService) {
        connStore.rtcService.sendIdentityMigration(currentEventId, oldId, targetId, targetName)
      }

      useToastStore().showToast(i18n.global.t('toast.account_merged_success', { name: targetName }), 'success')
      return { success: true, oldId, newId: targetId, newUsername: targetName }
    } catch (e: any) {
      const errMsg = e?.message || i18n.global.t('toast.account_merge_failed')
      error.value = errMsg
      useToastStore().showError(e, i18n.global.t('toast.account_merge_failed'))
      return { success: false, oldId, newId: oldId, newUsername: currentUsername, error: errMsg }
    } finally {
      loading.value = false
    }
  }

  async function logout() {
    // 1. Run pre-logout hooks (e.g., CRDT flush to shared local H2) BEFORE clearing JWT credentials
    if (beforeLogoutHooks.size > 0) {
      const hookPromises = Array.from(beforeLogoutHooks).map(async (hook) => {
        try {
          await hook()
        } catch (err) {
          console.warn('[userStore] beforeLogout hook error:', err)
        }
      })
      await Promise.race([
        Promise.allSettled(hookPromises),
        new Promise<void>((resolve) => setTimeout(resolve, 2000))
      ])
    }

    const prevUserId = user.value?.id
    user.value = null
    try {
      localStorage.removeItem('scoutingpro-user')
      if (prevUserId) {
        localStorage.removeItem(`inbox-messages-${prevUserId}`)
        localStorage.removeItem(`inbox-outbox-${prevUserId}`)
      }
    } catch {}

    // 2. Disconnect WebRTC and reset connection store
    try {
      const { useConnectionStore } = await import('@/stores/connection')
      const connStore = useConnectionStore()
      connStore.rtcService?.disconnect()
      connStore.setRtcService(null)
      connStore.status = 'offline'
      connStore.clearConnectedScouts()
      connStore.setPendingSas(null)
      connStore.clearSessionConflict()
      connStore.clearTakeoverPrompt()
    } catch (e) {
      console.warn('[userStore] Error disconnecting WebRTC on logout:', e)
    }

    // 3. Clear ONLY user-scoped in-memory/UI session caches; preserve event-scoped shared caches
    // (H2, sp27_epoch_*, sp27_clock_anchor_*, IndexedDB identity keys, and offline cached photos)
    // so switching accounts on a shared standby/teammate laptop preserves offline work seamlessly.
    try {
      const [
        { useRecordStore },
        { useEventStore },
        { useInboxStore },
        { usePitScoutStore },
        { useScheduleStore },
        { useAiStore },
        { usePitBoxStore },
        { usePlayoffStore },
        { useCustomFieldsStore },
        { useNavigationStore },
        { evictMobilePhotoMemoryCache },
        { evictTrustedPeersMemoryCache },
        { clearPhotoChunkBuffers },
        { clearAllCalibratedClocks }
      ] = await Promise.all([
        import('@/stores/records'),
        import('@/stores/events'),
        import('@/stores/inbox'),
        import('@/stores/pitScout'),
        import('@/stores/schedule'),
        import('@/stores/ai'),
        import('@/stores/pitBox'),
        import('@/stores/playoff'),
        import('@/stores/customFields'),
        import('@/stores/navigation'),
        import('@/services/mobilePhotoCache'),
        import('@/utils/identityStore'),
        import('@/services/scoutingSync/photoChannelPlugin'),
        import('prometheus-sync/clock')
      ])

      useRecordStore().clearMemoryOnly()
      useEventStore().clearUserSessionCache()
      useInboxStore().clearAllMessages()
      usePitScoutStore().clearLocalCache()
      useScheduleStore().clearLocalCache()
      useAiStore().resetUserSession()
      usePitBoxStore().resetMemoryState()
      usePlayoffStore().resetMemoryState()
      useCustomFieldsStore().clearMemoryOnly()
      useNavigationStore().clearAllPositions()
      evictMobilePhotoMemoryCache()
      evictTrustedPeersMemoryCache()
      clearPhotoChunkBuffers()
      clearAllCalibratedClocks()
    } catch (e) {
      console.warn('[userStore] Error clearing user session caches on logout:', e)
    }
  }

  // Handle automatic logout on 401
  window.addEventListener('auth-unauthorized', () => {
    void logout().catch(() => {})
  })

  return { user, loading, error, isLoggedIn, userId, username, token, restoreFromCache, login, register, rename, updateNickname, mergeAccount, logout }
})
