import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { i18n } from '@/i18n'
import { useRecordStore } from '@/stores/records'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'
import { useEventStore } from '@/stores/events'
import { hasLocalHostStorage, syncRecords } from '@/services/api'
import {
  androidNearField,
  computeNearFieldRoomHash,
  parseNearFieldEndpointDisplayName,
  type NearFieldInboundHandlers
} from '@/services/scoutingSync/androidNearField'
import { sanitizeIncomingCrdtSyncBody } from '@/services/scoutingSync/recordSignature'
import {
  androidBridge,
  hasPairedLanHost,
  isAndroidShell,
  type AndroidReadinessStatus,
  type AndroidSystemInfo,
  type BleInboxDeviceEvent,
  type BleInboxStatusEvent,
  type NearFieldErrorEvent,
  type NearFieldMode,
  type NearFieldPeerEvent,
  type NearFieldTransferProgressEvent
} from '@/utils/androidBridge'
import {
  buildClientExportCrdtSnapshot,
  createSyncPackage,
  type SyncPackageFile
} from '@/utils/offlineSync'
import { hapticLight, hapticSuccess, hapticWarning } from '@/utils/haptics'
import { getExistingEventCrdt } from 'prometheus-sync/crdt'
import type { ScoutingRecord } from '@/types'

export type NearFieldRadioStatus = 'idle' | 'starting' | 'active'
export type NearFieldPeerState = 'discovered' | 'verifying' | 'connected'

export interface NearFieldPeerItem {
  endpointId: string
  endpointName: string
  displayName: string
  shortDeviceId?: string
  authDigits?: string | null
  engineId: string
  state: NearFieldPeerState
  discoveredAt: number
  connectedAt?: number
}

export interface NearFieldTransferState {
  endpointId: string
  payloadId: string
  bytesTransferred: number
  totalBytes: number
  status: string
}

export interface NearFieldActivityItem {
  id: string
  at: number
  kind: 'sent' | 'received' | 'info' | 'warning' | 'error'
  text: string
}

export interface NearFieldStartContext {
  eventId: string
  inviteCode: string
  eventName: string
  eventHostId?: string
  deviceId: string
  username: string
  isHost: boolean
  isLanHostConnected?: boolean
  mode?: NearFieldMode
}

const MAX_ACTIVITY_ITEMS = 20
const TRANSFER_CLEAR_DELAY_MS = 1800

function tr(key: string, params?: Record<string, unknown>): string {
  try {
    return i18n.global.t(key, params ?? {}) as string
  } catch {
    return key
  }
}

export function buildRequiredNearbyPermissions(
  sdkInt: number,
  readiness?: AndroidReadinessStatus | null,
  scope: 'all' | 'ble_only' = 'all'
): string[] {
  const perms: string[] = []
  const needBt = !readiness || !readiness.bluetoothPermissionsGranted
  const needWifi = !readiness || !readiness.nearbyWifiPermissionsGranted

  // Mirror ReadinessChecker.kt: API 31+ uses granular Bluetooth permissions;
  // API 33+ uses NEARBY_WIFI_DEVICES while API <= 32 falls back to ACCESS_FINE_LOCATION.
  // On API <= 30, BLE scanning itself also requires ACCESS_FINE_LOCATION.
  if (sdkInt >= 31) {
    if (needBt) {
      perms.push(
        'android.permission.BLUETOOTH_SCAN',
        'android.permission.BLUETOOTH_ADVERTISE',
        'android.permission.BLUETOOTH_CONNECT'
      )
    }
    if (scope === 'all' && needWifi) {
      if (sdkInt >= 33) {
        perms.push('android.permission.NEARBY_WIFI_DEVICES')
      } else {
        perms.push('android.permission.ACCESS_FINE_LOCATION')
      }
    }
  } else if ((scope === 'ble_only' && needBt) || (scope === 'all' && (needBt || needWifi))) {
    perms.push('android.permission.ACCESS_FINE_LOCATION')
  }
  return perms
}

export function isLanHostActiveFromState(
  connStatus: string,
  transportType?: string | null
): boolean {
  return hasPairedLanHost() || (connStatus === 'connected' && transportType === 'lan_p2p')
}

export const useNearbyStore = defineStore('nearby', () => {
  const status = ref<NearFieldRadioStatus>('idle')
  const mode = ref<NearFieldMode>('auto')
  const engineId = ref<string | null>(null)
  const policy = ref<string | null>(null)
  const activeEventId = ref<string | null>(null)
  const activeInviteCode = ref<string | null>(null)
  const activeContext = ref<NearFieldStartContext | null>(null)

  const systemInfo = ref<AndroidSystemInfo | null>(null)
  const readiness = ref<AndroidReadinessStatus | null>(null)
  const peers = ref<Record<string, NearFieldPeerItem>>({})
  const activeTransfer = ref<NearFieldTransferState | null>(null)
  const lastError = ref<{ code: string; message: string; at: number } | null>(null)
  const radioWarning = ref<string | null>(null)
  const activityLog = ref<NearFieldActivityItem[]>([])

  const isSyncing = ref(false)
  const isRequestingPermissions = ref(false)
  const permissionPermanentlyDenied = ref(false)
  const lastDeniedPermissions = ref<string[]>([])
  const sheetOpen = ref(false)

  // Unbonded BLE GATT Inbox (Server advertised alongside Nearby + Client scanner/sender)
  const bleInboxRunning = ref(false)
  const bleInboxScanning = ref(false)
  const bleInboxDevices = ref<BleInboxDeviceEvent[]>([])
  const bleInboxTransfer = ref<{
    address: string
    state: string
    sasDigits?: string
    bytesTransferred: number
    totalBytes: number
    message?: string
  } | null>(null)
  const bleInboxLastReceipt = ref<{
    address?: string
    sasDigits?: string
    accepted: number
    dropped: number
    at: number
  } | null>(null)

  let unsubs: Array<() => void> = []
  let bleScanUnsubs: Array<() => void> = []
  let bleStatusUnsub: (() => void) | null = null
  let transferClearTimer: ReturnType<typeof setTimeout> | null = null
  let activitySeq = 0

  const isActive = computed(() => status.value === 'active')
  const peerList = computed(() =>
    Object.values(peers.value).sort((a, b) => {
      const rank = (s: NearFieldPeerState) => (s === 'verifying' ? 0 : s === 'connected' ? 1 : 2)
      const diff = rank(a.state) - rank(b.state)
      return diff !== 0 ? diff : b.discoveredAt - a.discoveredAt
    })
  )
  const pendingPeers = computed(() => peerList.value.filter((p) => p.state === 'verifying'))
  const connectedPeers = computed(() => peerList.value.filter((p) => p.state === 'connected'))
  const discoveredPeers = computed(() => peerList.value.filter((p) => p.state === 'discovered'))

  const hasBluetoothPermissions = computed(() => {
    if (!readiness.value) return true
    return readiness.value.bluetoothPermissionsGranted
  })

  const hasNearbyPermissions = computed(() => {
    if (!readiness.value) return true
    return readiness.value.bluetoothPermissionsGranted && readiness.value.nearbyWifiPermissionsGranted
  })

  const isBluetoothDisabled = computed(() => readiness.value?.bluetoothEnabled === false)
  const isWifiDisabled = computed(() => readiness.value?.wifiEnabled === false)
  const needsLocationToggle = computed(
    () =>
      readiness.value?.locationServiceRequiredForNearby === true &&
      readiness.value?.locationEnabled === false
  )
  const oemGuidanceKey = computed(() => {
    const raw = readiness.value?.oemGuidanceKey || 'generic'
    return ['xiaomi', 'huawei', 'oppo', 'vivo', 'samsung', 'generic'].includes(raw) ? raw : 'generic'
  })

  function pushActivity(kind: NearFieldActivityItem['kind'], text: string) {
    activityLog.value = [
      { id: `nf_${++activitySeq}_${Date.now()}`, at: Date.now(), kind, text },
      ...activityLog.value
    ].slice(0, MAX_ACTIVITY_ITEMS)
  }

  function clearTransferTimer() {
    if (transferClearTimer) {
      clearTimeout(transferClearTimer)
      transferClearTimer = null
    }
  }

  function detachListeners() {
    for (const unsub of unsubs) {
      try {
        unsub()
      } catch {}
    }
    unsubs = []
  }

  function detachBleScanListeners() {
    for (const unsub of bleScanUnsubs) {
      try {
        unsub()
      } catch {}
    }
    bleScanUnsubs = []
  }

  // 为什么单独维护唯一的 bleStatusUnsub 而不重复塞进 unsubs / bleScanUnsubs：
  // 否则同时开启 Nearby 与扫描 BLE 时会双倍弹出 toast，而在停止扫描后点击投递又会丢失进度与 accepted 回执。
  function ensureBleStatusListener() {
    if (bleStatusUnsub || !isAndroidShell()) return
    bleStatusUnsub = androidBridge.on<BleInboxStatusEvent>(
      'nearby.bleInboxStatus',
      handleBleInboxStatusEvent
    )
  }

  function detachBleStatusListener() {
    if (!bleStatusUnsub) return
    try {
      bleStatusUnsub()
    } catch {}
    bleStatusUnsub = null
  }

  function handleBleInboxStatusEvent(ev: BleInboxStatusEvent) {
    if (!ev) return
    if (ev.state === 'advertising') {
      bleInboxRunning.value = true
      pushActivity('info', tr('nearby.ble_inbox_log_advertising'))
      return
    }
    if (ev.direction === 'outbound') {
      if (ev.state === 'sas' || ev.state === 'progress') {
        bleInboxTransfer.value = {
          address: ev.address || bleInboxTransfer.value?.address || '',
          state: ev.state,
          sasDigits: ev.sas || bleInboxTransfer.value?.sasDigits,
          bytesTransferred: Number(ev.bytesTransferred ?? bleInboxTransfer.value?.bytesTransferred ?? 0),
          totalBytes: Number(ev.totalBytes ?? bleInboxTransfer.value?.totalBytes ?? 0)
        }
      } else if (ev.state === 'accepted') {
        bleInboxLastReceipt.value = {
          address: ev.address,
          sasDigits: ev.sas,
          accepted: Number(ev.accepted ?? 0),
          dropped: Number(ev.dropped ?? 0),
          at: Date.now()
        }
        bleInboxTransfer.value = null
        hapticSuccess()
        pushActivity('sent', tr('nearby.ble_inbox_log_accepted', { sas: ev.sas || '----' }))
        useToastStore().showToast(tr('nearby.ble_inbox_log_accepted', { sas: ev.sas || '----' }), 'success')
      } else if (ev.state === 'rejected') {
        bleInboxTransfer.value = {
          address: ev.address || '',
          state: 'rejected',
          sasDigits: ev.sas,
          bytesTransferred: 0,
          totalBytes: 0,
          message: ev.msg || tr('nearby.err_send_failed')
        }
        hapticWarning()
        pushActivity('error', ev.msg || tr('nearby.err_send_failed'))
      }
      return
    }
    if (ev.state === 'error' && ev.code?.startsWith('ble_inbox_')) {
      bleInboxRunning.value = false
      pushActivity('warning', ev.msg || tr('nearby.ble_inbox_unavailable'))
    }
  }

  function buildExistingRecordOwners(eventId: string): Map<string, string> {
    const recordStore = useRecordStore()
    const owners = new Map<string, string>()
    for (const r of recordStore.records) {
      if (r.id && r.scoutId && (!eventId || !r.eventId || r.eventId === eventId)) {
        owners.set(r.id, r.scoutId)
      }
    }
    const existingCrdt = eventId ? getExistingEventCrdt(eventId) : undefined
    if (existingCrdt) {
      const crdtRecs = existingCrdt.store.getTable('scouting_records')
      for (const [rid, row] of Object.entries(crdtRecs)) {
        if (typeof row?.scoutId === 'string' && row.scoutId) {
          owners.set(rid, row.scoutId)
        }
      }
    }
    return owners
  }

  async function applyVerifiedSyncPackage(
    pkg: SyncPackageFile,
    verifiedRecords: ScoutingRecord[],
    droppedIds: string[],
    targetEventId: string,
    isHost: boolean,
    eventHostId?: string
  ) {
    const recordStore = useRecordStore()
    const toastStore = useToastStore()

    if (verifiedRecords.length > 0) {
      await recordStore.bulkSync(verifiedRecords)
      if (isHost && hasLocalHostStorage()) {
        await syncRecords(verifiedRecords).catch(() => {})
      }
      if (!isHost && pkg.packetType === 'HOST_BROADCAST') {
        await recordStore.markSynced(verifiedRecords.map((r) => r.id))
      }
    }

    if (!isHost && pkg.packetType === 'HOST_BROADCAST' && Array.isArray(pkg.payload.teamTags)) {
      recordStore.applyTagsFullSync(pkg.payload.teamTags, targetEventId)
    }

    // Apply CRDT snapshot with strict Host-side sanitization when receiving CLIENT_PUSH packets.
    const rawSnap = pkg.payload.crdtSnapshot
    const existingCrdt = targetEventId ? getExistingEventCrdt(targetEventId) : undefined
    if (existingCrdt && Array.isArray(rawSnap) && rawSnap.length >= 2) {
      if (isHost && pkg.packetType === 'CLIENT_PUSH') {
        // 为什么不直接信任未签名的 pkg.sender.userId 作为 boundSenderUserId：
        // 只有该数据包内至少有一条记录通过 ECDSA 验签且 scoutId 一致，才证明发送方持有对应私钥，
        // 否则置为 undefined 阻止攻击者借冒充他人 userId 覆盖他人数据或无签名行。
        const verifiedSenderProven = Boolean(
          pkg.sender?.userId && verifiedRecords.some((r) => r.scoutId === pkg.sender?.userId)
        )
        const sanitized = await sanitizeIncomingCrdtSyncBody({
          store: existingCrdt.store,
          eventId: targetEventId,
          eventHostId,
          isHostMode: true,
          senderPeerId: `nearby:${pkg.sender?.userId || 'unknown'}`,
          boundSenderUserId: verifiedSenderProven ? pkg.sender!.userId : undefined,
          localDeviceId: existingCrdt.deviceId,
          message: 3,
          body: [rawSnap[0], rawSnap[1], 1]
        })
        if (Array.isArray(sanitized.msgBody) && sanitized.msgBody.length >= 2) {
          existingCrdt.persistence.applyMergeableSnapshot(
            [sanitized.msgBody[0], sanitized.msgBody[1]],
            true
          )
        }
      } else {
        existingCrdt.persistence.applyMergeableSnapshot(rawSnap, true)
      }
      if (isHost) {
        void existingCrdt.flushNow().catch(() => {})
      }
    }

    const senderName = pkg.sender?.username || tr('nearby.peer_unknown')
    if (droppedIds.length > 0) {
      const msg = tr('nearby.log_received_partial', {
        name: senderName,
        count: verifiedRecords.length,
        dropped: droppedIds.length
      })
      pushActivity('warning', msg)
      toastStore.showToast(msg, 'warning')
    } else {
      const msg = tr('nearby.log_received', {
        name: senderName,
        count: verifiedRecords.length
      })
      pushActivity('received', msg)
      toastStore.showToast(msg, 'success')
    }
    hapticSuccess()
  }

  function resolveLiveHandlers(): NearFieldInboundHandlers {
    const eventStore = useEventStore()
    const ctx = activeContext.value
    const currentEventId = ctx?.eventId || activeEventId.value || ''
    const isHost = Boolean(ctx?.isHost ?? eventStore.isHost)
    const eventHostId = ctx?.eventHostId ?? eventStore.currentEvent?.hostId

    return {
      currentEventId,
      isHost,
      eventHostId,
      expectedHostUserId: eventHostId,
      existingRecordOwners: () => buildExistingRecordOwners(currentEventId),
      onSyncPackageAccepted: async (pkg, verifiedRecords, droppedIds) => {
        await applyVerifiedSyncPackage(
          pkg,
          verifiedRecords,
          droppedIds,
          currentEventId,
          isHost,
          eventHostId
        )
      },
      onCrdtDeltaAccepted: async (sanitizedBody) => {
        const handle = currentEventId ? getExistingEventCrdt(currentEventId) : undefined
        if (handle && Array.isArray(sanitizedBody) && sanitizedBody.length >= 2) {
          handle.persistence.applyMergeableSnapshot([sanitizedBody[0], sanitizedBody[1]], true)
          if (isHost) {
            void handle.flushNow().catch(() => {})
          }
          pushActivity('received', tr('nearby.log_crdt_delta'))
        }
      }
    }
  }

  function attachListeners() {
    detachListeners()
    const toastStore = useToastStore()

    unsubs.push(
      androidBridge.on<NearFieldPeerEvent>('nearby.peerFound', (ev) => {
        if (!ev?.endpointId) return
        const prev = peers.value[ev.endpointId]
        const parsed = parseNearFieldEndpointDisplayName(ev.endpointName, ev.endpointId)
        const hasAuthDigits = typeof ev.authDigits === 'string' && ev.authDigits.trim().length > 0

        // Never downgrade a connected peer back to discovered/verifying on delayed discovery callbacks.
        let nextState: NearFieldPeerState = prev?.state ?? 'discovered'
        if (prev?.state !== 'connected' && hasAuthDigits) {
          nextState = 'verifying'
        }
        const becameVerifying = prev?.state !== 'verifying' && nextState === 'verifying'

        peers.value = {
          ...peers.value,
          [ev.endpointId]: {
            endpointId: ev.endpointId,
            endpointName: ev.endpointName || prev?.endpointName || ev.endpointId,
            displayName:
              parsed.displayName && parsed.displayName !== ev.endpointId
                ? parsed.displayName
                : prev?.displayName || parsed.displayName,
            shortDeviceId: parsed.shortDeviceId ?? prev?.shortDeviceId,
            authDigits: hasAuthDigits ? ev.authDigits!.trim() : prev?.authDigits ?? null,
            engineId: ev.engineId || prev?.engineId || engineId.value || 'unknown',
            state: nextState,
            discoveredAt: prev?.discoveredAt ?? Date.now(),
            connectedAt: prev?.connectedAt
          }
        }

        if (becameVerifying) {
          hapticWarning()
          const peerName = peers.value[ev.endpointId]!.displayName
          pushActivity('warning', tr('nearby.log_peer_verifying', { name: peerName }))
          if (!sheetOpen.value) {
            toastStore.showToast(
              tr('nearby.toast_peer_verifying', { name: peerName }),
              'warning'
            )
          }
        }
      }),

      androidBridge.on<NearFieldPeerEvent>('nearby.connected', (ev) => {
        if (!ev?.endpointId) return
        const prev = peers.value[ev.endpointId]
        // GoogleNearbyEngine.onConnectionResult emits (endpointId, endpointId, null, engineId),
        // so preserve previously parsed displayName and authDigits instead of clobbering them.
        const incomingIsRawId = !ev.endpointName || ev.endpointName === ev.endpointId
        const parsed = incomingIsRawId
          ? null
          : parseNearFieldEndpointDisplayName(ev.endpointName, ev.endpointId)
        const displayName =
          prev?.displayName || parsed?.displayName || ev.endpointName || ev.endpointId
        const authDigits =
          typeof ev.authDigits === 'string' && ev.authDigits.trim().length > 0
            ? ev.authDigits.trim()
            : prev?.authDigits ?? null

        peers.value = {
          ...peers.value,
          [ev.endpointId]: {
            endpointId: ev.endpointId,
            endpointName: incomingIsRawId ? prev?.endpointName || ev.endpointId : ev.endpointName,
            displayName,
            shortDeviceId: parsed?.shortDeviceId ?? prev?.shortDeviceId,
            authDigits,
            engineId: ev.engineId || prev?.engineId || engineId.value || 'unknown',
            state: 'connected',
            discoveredAt: prev?.discoveredAt ?? Date.now(),
            connectedAt: Date.now()
          }
        }
        hapticSuccess()
        pushActivity('info', tr('nearby.log_peer_connected', { name: displayName }))
      }),

      androidBridge.on<{ endpointId?: string }>('nearby.peerLost', (ev) => {
        const epId = ev?.endpointId
        if (!epId) return
        const existing = peers.value[epId]
        if (!existing) return
        const nextPeers = { ...peers.value }
        delete nextPeers[epId]
        peers.value = nextPeers
        if (activeTransfer.value?.endpointId === epId) {
          clearTransferTimer()
          activeTransfer.value = null
        }
        pushActivity('info', tr('nearby.log_peer_lost', { name: existing.displayName }))
      }),

      androidBridge.on<NearFieldTransferProgressEvent>('nearby.transferProgress', (ev) => {
        if (!ev?.endpointId) return
        clearTransferTimer()
        activeTransfer.value = {
          endpointId: ev.endpointId,
          payloadId: ev.payloadId || '',
          bytesTransferred: Number(ev.bytesTransferred || 0),
          totalBytes: Number(ev.totalBytes || 0),
          status: ev.status || 'in_progress'
        }
        if (ev.status && ev.status !== 'in_progress') {
          transferClearTimer = setTimeout(() => {
            activeTransfer.value = null
            transferClearTimer = null
          }, TRANSFER_CLEAR_DELAY_MS)
        }
      }),

      androidBridge.on<NearFieldErrorEvent>('nearby.error', (ev) => {
        const code = ev?.code || 'unknown'
        const message = ev?.message || tr('nearby.err_generic')
        if (code === 'idle_timeout') {
          detachListeners()
          void androidNearField.stop()
          clearTransferTimer()
          status.value = 'idle'
          engineId.value = null
          policy.value = null
          peers.value = {}
          activeTransfer.value = null
          radioWarning.value = null
          const idleMsg = tr('nearby.err_idle_timeout')
          pushActivity('info', idleMsg)
          toastStore.showToast(idleMsg, 'info')
          return
        }
        if (code === 'radios_disabled') {
          // NearFieldRouter emits radios_disabled as a non-fatal warning and keeps listening.
          radioWarning.value = message
          pushActivity('warning', message)
          return
        }
        lastError.value = { code, message, at: Date.now() }
        pushActivity('error', message)
      })
    )
    ensureBleStatusListener()
  }

  async function refreshEnvironment(): Promise<void> {
    if (!isAndroidShell()) return
    const [infoRes, readyRes] = await Promise.allSettled([
      androidBridge.system.getInfo(),
      androidBridge.system.getReadinessStatus()
    ])
    if (infoRes.status === 'fulfilled') {
      systemInfo.value = infoRes.value
    }
    if (readyRes.status === 'fulfilled') {
      readiness.value = readyRes.value
      if (readyRes.value.bluetoothPermissionsGranted && readyRes.value.nearbyWifiPermissionsGranted) {
        permissionPermanentlyDenied.value = false
        lastDeniedPermissions.value = []
      }
    }
  }

  async function openSettingsTarget(
    target: 'app_details' | 'app_permissions' | 'bluetooth' | 'wifi' | 'location'
  ): Promise<void> {
    if (!isAndroidShell()) return
    await androidBridge.system.openAppSettings(target).catch(() => {})
  }

  async function requestPermissions(
    scope: 'all' | 'ble_only' = 'all',
    opts?: { autoOpenSettingsOnPermanentDenial?: boolean }
  ): Promise<boolean> {
    if (!isAndroidShell()) return false
    isRequestingPermissions.value = true
    try {
      await refreshEnvironment()
      const sdkInt = systemInfo.value?.sdkInt ?? 33
      const required = buildRequiredNearbyPermissions(sdkInt, readiness.value, scope)
      let permanentlyDeniedList: string[] = []
      if (required.length > 0) {
        const res = await androidBridge.system.requestPermissions(required)
        permanentlyDeniedList = Array.isArray(res?.permanentlyDenied) ? res.permanentlyDenied : []
      }
      await refreshEnvironment()
      const granted = scope === 'ble_only' ? hasBluetoothPermissions.value : hasNearbyPermissions.value
      if (granted) {
        permissionPermanentlyDenied.value = false
        lastDeniedPermissions.value = []
        lastError.value = null
        pushActivity('info', tr('nearby.log_permissions_granted'))
      } else {
        const autoOpen = opts?.autoOpenSettingsOnPermanentDenial !== false
        const isPermanent =
          permanentlyDeniedList.length > 0 || permissionPermanentlyDenied.value
        lastDeniedPermissions.value = permanentlyDeniedList.length > 0 ? permanentlyDeniedList : required
        permissionPermanentlyDenied.value = isPermanent
        lastError.value = {
          code: isPermanent ? 'permissions_permanently_denied' : 'missing_permissions',
          message: isPermanent
            ? tr('nearby.err_permissions_permanently_denied', {
                path: tr(`nearby.oem_perm_path_${oemGuidanceKey.value}`)
              })
            : tr('nearby.err_permissions_denied'),
          at: Date.now()
        }
        if (isPermanent && autoOpen) {
          // 系统已抑制权限弹窗（永久拒绝），自动跳转应用详情页并弹出路径提示，避免用户反复点击无反应。
          useToastStore().showToast(
            tr('nearby.toast_auto_open_settings', {
              path: tr(`nearby.oem_perm_path_${oemGuidanceKey.value}`)
            }),
            'warning'
          )
          await openSettingsTarget('app_details')
        }
      }
      return granted
    } catch (err: any) {
      lastError.value = {
        code: err?.code || 'permission_error',
        message: err?.message || tr('nearby.err_permissions_denied'),
        at: Date.now()
      }
      return false
    } finally {
      isRequestingPermissions.value = false
    }
  }

  async function openAppSettings(): Promise<void> {
    await openSettingsTarget('app_details')
  }

  async function start(ctx: NearFieldStartContext): Promise<boolean> {
    if (!isAndroidShell()) return false
    lastError.value = null
    radioWarning.value = null
    status.value = 'starting'
    if (ctx.mode) {
      mode.value = ctx.mode
    }
    activeContext.value = { ...ctx, mode: mode.value }
    activeEventId.value = ctx.eventId
    activeInviteCode.value = ctx.inviteCode.trim().toUpperCase()

    try {
      await refreshEnvironment()
      if (!hasNearbyPermissions.value) {
        const granted = await requestPermissions()
        if (!granted) {
          status.value = 'idle'
          return false
        }
      }

      // Attach listeners before nearby.start so immediate radios_disabled/peerFound events aren't missed.
      attachListeners()
      const res = await androidNearField.start({
        inviteCode: ctx.inviteCode,
        deviceId: ctx.deviceId,
        username: ctx.username,
        mode: mode.value,
        isLanHostConnected: Boolean(ctx.isLanHostConnected),
        handlers: () => resolveLiveHandlers()
      })

      if (!res) {
        detachListeners()
        status.value = 'idle'
        return false
      }

      engineId.value = res.engineId
      policy.value = res.policy
      bleInboxRunning.value = Boolean((res as { bleInboxRunning?: boolean }).bleInboxRunning)
      status.value = 'active'
      hapticSuccess()
      pushActivity(
        'info',
        tr('nearby.log_started', {
          engine:
            res.engineId === 'google_nearby'
              ? tr('nearby.engine_google')
              : tr('nearby.engine_aosp')
        })
      )
      return true
    } catch (err: any) {
      detachListeners()
      await androidNearField.stop()
      status.value = 'idle'
      engineId.value = null
      policy.value = null
      lastError.value = {
        code: err?.code || 'start_failed',
        message: err?.message || tr('nearby.err_generic'),
        at: Date.now()
      }
      pushActivity('error', lastError.value.message)
      hapticWarning()
      return false
    }
  }

  async function stop(): Promise<void> {
    clearTransferTimer()
    detachListeners()
    detachBleScanListeners()
    detachBleStatusListener()
    const wasActive = status.value !== 'idle'
    status.value = 'idle'
    engineId.value = null
    policy.value = null
    bleInboxRunning.value = false
    bleInboxScanning.value = false
    bleInboxDevices.value = []
    bleInboxTransfer.value = null
    peers.value = {}
    activeTransfer.value = null
    radioWarning.value = null
    activeContext.value = null
    activeEventId.value = null
    activeInviteCode.value = null
    await androidNearField.stop()
    if (wasActive) {
      hapticLight()
      pushActivity('info', tr('nearby.log_stopped'))
    }
  }

  function buildCurrentSyncPackageJson(): {
    pkgJson: string
    recordCount: number
    eventId: string
    inviteCode: string
  } | null {
    const eventStore = useEventStore()
    const recordStore = useRecordStore()
    const userStore = useUserStore()
    const ctx = activeContext.value
    const eventId = ctx?.eventId || eventStore.currentEvent?.id || ''
    if (!eventId) return null
    const inviteCode = ctx?.inviteCode || eventStore.currentEvent?.inviteCode || ''
    const isHost = Boolean(ctx?.isHost ?? eventStore.isHost)
    const eventName =
      ctx?.eventName ||
      eventStore.currentEvent?.ftcEventCode ||
      eventStore.currentEvent?.name ||
      'EVENT'
    const eventRecords = recordStore.records.filter((r) => r.eventId === eventId)
    const recordsToSend = isHost
      ? eventRecords
      : eventRecords.filter((r) => r.scoutId === userStore.userId)
    const eventTags = isHost
      ? recordStore.teamTags.filter((tg) => !tg.eventId || tg.eventId === eventId)
      : undefined
    const rawCrdt = getExistingEventCrdt(eventId)?.store.getMergeableContent()
    const crdtSnapshot = isHost
      ? rawCrdt
      : buildClientExportCrdtSnapshot(rawCrdt, userStore.userId, eventId)

    const pkgJson = createSyncPackage({
      packetType: isHost ? 'HOST_BROADCAST' : 'CLIENT_PUSH',
      eventId,
      eventName,
      sender: {
        userId: userStore.userId,
        username: userStore.username,
        role: isHost ? 'HOST' : 'SCOUT'
      },
      target: {
        recipientType: isHost ? 'ALL_SCOUTS' : 'HOST'
      },
      records: recordsToSend,
      teamTags: eventTags,
      crdtSnapshot
    })
    return { pkgJson, recordCount: recordsToSend.length, eventId, inviteCode }
  }

  async function startBleInboxScan(): Promise<boolean> {
    if (!isAndroidShell()) return false
    await refreshEnvironment()
    if (!hasBluetoothPermissions.value) {
      const granted = await requestPermissions('ble_only')
      if (!granted) return false
    }
    if (isBluetoothDisabled.value) {
      radioWarning.value = tr('nearby.warn_bluetooth_disabled')
      pushActivity('warning', radioWarning.value)
      useToastStore().showToast(radioWarning.value, 'warning')
      return false
    }
    bleInboxDevices.value = []
    detachBleScanListeners()
    ensureBleStatusListener()
    bleScanUnsubs.push(
      androidBridge.on<BleInboxDeviceEvent>('nearby.bleInboxDeviceFound', (ev) => {
        if (!ev?.address) return
        if (!bleInboxDevices.value.some((d) => d.address === ev.address)) {
          bleInboxDevices.value = [...bleInboxDevices.value, ev]
        }
      })
    )
    const res = await androidBridge.nearby.scanBleInboxes()
    bleInboxScanning.value = Boolean(res?.scanning)
    return bleInboxScanning.value
  }

  async function stopBleInboxScan(): Promise<void> {
    bleInboxScanning.value = false
    detachBleScanListeners()
    if (isAndroidShell()) {
      await androidBridge.nearby.stopBleScan().catch(() => {})
    }
  }

  async function sendCurrentEventToBleInbox(
    address: string,
    inviteCodeOverride?: string
  ): Promise<boolean> {
    if (!isAndroidShell()) return false
    if (
      bleInboxTransfer.value &&
      ['connecting', 'sas', 'progress'].includes(bleInboxTransfer.value.state)
    ) {
      return false
    }
    const built = buildCurrentSyncPackageJson()
    if (!built) return false
    const inviteCode = inviteCodeOverride || built.inviteCode
    if (!inviteCode) return false
    ensureBleStatusListener()
    const roomHash = await computeNearFieldRoomHash(inviteCode)
    const packetId = `bi_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
    bleInboxTransfer.value = {
      address,
      state: 'connecting',
      bytesTransferred: 0,
      totalBytes: 0
    }
    try {
      const res = await androidBridge.nearby.sendToBleInbox({
        address,
        roomHash,
        packetId,
        payloadType: 'sync_package',
        bytes: new TextEncoder().encode(built.pkgJson)
      })
      if (!res?.started) {
        bleInboxTransfer.value = {
          address,
          state: 'rejected',
          bytesTransferred: 0,
          totalBytes: 0,
          message: tr('nearby.err_send_failed')
        }
        return false
      }
      return true
    } catch (err: any) {
      bleInboxTransfer.value = {
        address,
        state: 'rejected',
        bytesTransferred: 0,
        totalBytes: 0,
        message: err?.message || tr('nearby.err_send_failed')
      }
      return false
    }
  }

  async function setMode(newMode: NearFieldMode, isLanConnected: boolean): Promise<void> {
    if (mode.value === newMode) return
    mode.value = newMode
    if (isActive.value && activeContext.value) {
      // NearFieldRouter.setMode only updates connection policy and does not hot-swap engines;
      // restart cleanly when switching between AUTO (GMS) and AOSP compat modes.
      const prevCtx = { ...activeContext.value, isLanHostConnected: isLanConnected, mode: newMode }
      await start(prevCtx)
      return
    }
    await androidNearField.setLanConnected(isLanConnected, newMode)
  }

  async function syncLanPolicy(isLanConnected: boolean): Promise<void> {
    if (!isAndroidShell() || !isActive.value) return
    await androidNearField.setLanConnected(isLanConnected, mode.value)
    policy.value = isLanConnected ? 'non_disruptive' : 'balanced'
    if (activeContext.value) {
      activeContext.value = { ...activeContext.value, isLanHostConnected: isLanConnected }
    }
  }

  async function acceptPeer(endpointId: string): Promise<void> {
    hapticSuccess()
    await androidNearField.acceptPeer(endpointId)
  }

  async function rejectPeer(endpointId: string): Promise<void> {
    hapticWarning()
    const nextPeers = { ...peers.value }
    const existing = nextPeers[endpointId]
    delete nextPeers[endpointId]
    peers.value = nextPeers
    await androidNearField.rejectPeer(endpointId).catch(() => {})
    if (existing) {
      pushActivity('info', tr('nearby.log_peer_rejected', { name: existing.displayName }))
    }
  }

  async function sendCurrentEventPackage(targetEndpointId?: string): Promise<boolean> {
    if (!isActive.value || connectedPeers.value.length === 0) return false
    const built = buildCurrentSyncPackageJson()
    if (!built) return false
    const toastStore = useToastStore()

    isSyncing.value = true
    try {
      const sent = await androidNearField.sendSyncPackage(built.pkgJson, targetEndpointId)
      if (sent) {
        const msg = tr('nearby.log_sent', { count: built.recordCount })
        pushActivity('sent', msg)
        toastStore.showToast(msg, 'success')
        hapticSuccess()
      } else {
        const msg = tr('nearby.err_send_failed')
        pushActivity('error', msg)
        toastStore.showToast(msg, 'warning')
        hapticWarning()
      }
      return sent
    } catch (err: any) {
      const msg = err?.message || tr('nearby.err_send_failed')
      lastError.value = { code: err?.code || 'send_failed', message: msg, at: Date.now() }
      pushActivity('error', msg)
      toastStore.showToast(msg, 'error')
      hapticWarning()
      return false
    } finally {
      isSyncing.value = false
    }
  }

  return {
    status,
    mode,
    engineId,
    policy,
    activeEventId,
    activeInviteCode,
    systemInfo,
    readiness,
    peers,
    activeTransfer,
    lastError,
    radioWarning,
    activityLog,
    isSyncing,
    isRequestingPermissions,
    permissionPermanentlyDenied,
    lastDeniedPermissions,
    sheetOpen,
    bleInboxRunning,
    bleInboxScanning,
    bleInboxDevices,
    bleInboxTransfer,
    bleInboxLastReceipt,
    isActive,
    peerList,
    pendingPeers,
    connectedPeers,
    discoveredPeers,
    hasBluetoothPermissions,
    hasNearbyPermissions,
    isBluetoothDisabled,
    isWifiDisabled,
    needsLocationToggle,
    oemGuidanceKey,
    refreshEnvironment,
    requestPermissions,
    openSettingsTarget,
    openAppSettings,
    start,
    stop,
    startBleInboxScan,
    stopBleInboxScan,
    sendCurrentEventToBleInbox,
    buildCurrentSyncPackageJson,
    setMode,
    syncLanPolicy,
    acceptPeer,
    rejectPeer,
    sendCurrentEventPackage
  }
})
