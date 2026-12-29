<script setup lang="ts">
import { ref, computed, watch, nextTick, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion, LayoutGroup } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import LiquidModal from '@/components/common/LiquidModal.vue'
import {
  BLUR_CROSSFADE,
  EASE_LIQUID,
  INLINE_REVEAL,
  SPRING_LIQUID,
  isReducedMotionPreferred
} from '@/utils/motion'
import { useUserStore } from '@/stores/user'
import { useEventStore } from '@/stores/events'
import { useRecordStore } from '@/stores/records'
import { useConnectionStore } from '@/stores/connection'
import { useToastStore } from '@/stores/toast'
import { useScheduleStore } from '@/stores/schedule'
import { syncRecords, hasLocalHostStorage } from '@/services/api'
import { isAndroidShell } from '@/utils/androidBridge'
import { detectBleDropoffCapability } from '@/services/scoutingSync/webBluetoothInbox'
import type { ScoutingEvent, ScoutingRecord } from '@/types'
import { disposeEventCrdt, getExistingEventCrdt, getOrCreateEventCrdt } from 'prometheus-sync/crdt'
import {
  generateEventFileName,
  generateSyncFileName,
  createEventPackage,
  createSyncPackage,
  buildClientExportCrdtSnapshot,
  scanFilesAndFolders,
  extractFilesFromDataTransfer,
  executeBatchSyncImport,
  triggerFileDownload,
  type BatchScanResult
} from '@/utils/offlineSync'

const props = defineProps<{
  visible: boolean
  eventId?: string
}>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'eventImported', eventId: string): void
  (e: 'openNearField'): void
  (e: 'openBleDropoff'): void
}>()

const showAndroidNearFieldLink = computed(() => isAndroidShell() && Boolean(currentEvent.value))
const bleCapability = computed(() => detectBleDropoffCapability())
const showWebBleLink = computed(
  () =>
    !isAndroidShell() &&
    Boolean(currentEvent.value) &&
    (bleCapability.value === 'web_bluetooth' || bleCapability.value === 'unsupported_ios')
)

function handleSwitchToNearField() {
  emit('update:visible', false)
  emit('openNearField')
}

function handleSwitchToBleDropoff() {
  emit('update:visible', false)
  emit('openBleDropoff')
}

const { t } = useI18n()
const userStore = useUserStore()
const eventStore = useEventStore()
const recordStore = useRecordStore()
const connStore = useConnectionStore()
const toastStore = useToastStore()
const scheduleStore = useScheduleStore()

const currentTab = ref<'export' | 'import'>('export')

// --- Export State ---
const currentEvent = computed<ScoutingEvent | null>(() => {
  if (props.eventId) {
    return eventStore.events.find((e) => e.id === props.eventId) || eventStore.currentEvent || null
  }
  return eventStore.currentEvent || null
})

const isHost = computed(() => {
  if (!currentEvent.value) return false
  return eventStore.isHost
})

// Host Export Options
const hostTargetType = ref<'ALL' | 'SPECIFIC'>('ALL')
const hostSpecificTarget = ref('')

// Client Export Options
const clientExportMode = ref<'PENDING_ONLY' | 'ALL_MY'>('PENDING_ONLY')

const hostFilteredRecords = computed(() => {
  if (!currentEvent.value) return []
  return recordStore.records.filter((r) => r.eventId === currentEvent.value!.id)
})

const hostFilteredTags = computed(() => {
  if (!currentEvent.value) return []
  const eid = currentEvent.value.id
  return recordStore.teamTags.filter((tg) => !tg.eventId || tg.eventId === eid)
})

const hostFilteredSchedules = computed(() => {
  if (!currentEvent.value) return []
  const eid = currentEvent.value.id
  return scheduleStore.schedules.filter((s) => !s.eventId || s.eventId === eid)
})

const hostFilteredAssignments = computed(() => {
  if (!currentEvent.value) return []
  const eid = currentEvent.value.id
  return Object.values(scheduleStore.assignments).filter((a) => !a.eventId || a.eventId === eid)
})

const clientFilteredRecords = computed(() => {
  if (!currentEvent.value) return []
  const myRecs = recordStore.records.filter((r) => r.eventId === currentEvent.value!.id && r.scoutId === userStore.userId)
  return clientExportMode.value === 'PENDING_ONLY' ? myRecs.filter((r) => r.syncStatus === 'PENDING') : myRecs
})

const canHostExport = computed(() => {
  if (!currentEvent.value) return false
  return (
    hostFilteredRecords.value.length > 0 ||
    hostFilteredTags.value.length > 0 ||
    Boolean(getExistingEventCrdt(currentEvent.value.id))
  )
})

const previewFileName = computed(() => {
  if (!currentEvent.value) return ''
  if (isHost.value) {
    return generateSyncFileName({
      eventName: currentEvent.value.ftcEventCode || currentEvent.value.name,
      senderName: userStore.username,
      isHost: true,
      targetName: hostTargetType.value === 'ALL' ? 'ALL' : (hostSpecificTarget.value || 'Scout'),
      recordCount: hostFilteredRecords.value.length
    })
  } else {
    return generateSyncFileName({
      eventName: currentEvent.value.ftcEventCode || currentEvent.value.name,
      senderName: userStore.username,
      isHost: false,
      recordCount: clientFilteredRecords.value.length
    })
  }
})

// --- Import State ---
const fileInputRef = ref<HTMLInputElement | null>(null)
const folderInputRef = ref<HTMLInputElement | null>(null)
const isDragging = ref(false)
const isScanning = ref(false)
const isApplying = ref(false)
const importError = ref<string | null>(null)

const scanResult = ref<BatchScanResult | null>(null)
const selectedSourceLabel = ref<string>('')
const importProgress = ref(0)
const showProgressBar = ref(false)
const syncProgressTrackRef = ref<HTMLElement | null>(null)
let progressBounceAnim: Animation | null = null

function cancelProgressBounce() {
  if (progressBounceAnim && typeof progressBounceAnim.cancel === 'function') {
    progressBounceAnim.cancel()
  }
  progressBounceAnim = null
}

function triggerProgressCompleteBounce() {
  cancelProgressBounce()
  if (isReducedMotionPreferred()) return
  const track = syncProgressTrackRef.value
  if (!track || typeof track.animate !== 'function') return
  progressBounceAnim = track.animate(
    [
      { transform: 'scaleY(1)' },
      { transform: 'scaleY(1.6)' },
      { transform: 'scaleY(1)' }
    ],
    {
      duration: 320,
      easing: `cubic-bezier(${EASE_LIQUID.join(', ')})`,
      fill: 'none'
    }
  )
}

onUnmounted(() => {
  cancelProgressBounce()
})

watch(
  () => props.visible,
  (val) => {
    if (val) {
      currentTab.value = 'export'
      resetImport()
    }
  }
)

function resetImport() {
  selectedSourceLabel.value = ''
  scanResult.value = null
  importError.value = null
  isScanning.value = false
  isApplying.value = false
  importProgress.value = 0
  showProgressBar.value = false
  cancelProgressBounce()
  if (fileInputRef.value) fileInputRef.value.value = ''
  if (folderInputRef.value) folderInputRef.value.value = ''
}

function handleClose() {
  emit('update:visible', false)
}

// --- Export Handlers ---
function handleExportEvent() {
  if (!currentEvent.value) return
  const content = createEventPackage(
    currentEvent.value,
    {
      userId: userStore.userId,
      username: userStore.username,
      role: isHost.value ? 'HOST' : 'SCOUT'
    },
    hostFilteredSchedules.value,
    hostFilteredAssignments.value
  )
  const filename = generateEventFileName(currentEvent.value)
  triggerFileDownload(filename, content)
  toastStore.showToast(`${t('offline_sync.export_event_title')} ${t('offline_sync.export_success')}`, 'info')
}

function handleExportSync() {
  if (!currentEvent.value) return
  const records = isHost.value ? hostFilteredRecords.value : clientFilteredRecords.value
  const rawCrdt = getExistingEventCrdt(currentEvent.value.id)?.store.getMergeableContent()
  const crdtSnapshot = isHost.value
    ? rawCrdt
    : buildClientExportCrdtSnapshot(rawCrdt, userStore.userId, currentEvent.value.id)

  const content = createSyncPackage({
    packetType: isHost.value ? 'HOST_BROADCAST' : 'CLIENT_PUSH',
    eventId: currentEvent.value.id,
    eventName: currentEvent.value.ftcEventCode || currentEvent.value.name,
    sender: {
      userId: userStore.userId,
      username: userStore.username,
      role: isHost.value ? 'HOST' : 'SCOUT'
    },
    target: {
      recipientType: isHost.value ? (hostTargetType.value === 'ALL' ? 'ALL_SCOUTS' : 'SCOUT') : 'HOST',
      targetUsername: isHost.value && hostTargetType.value === 'SPECIFIC' ? hostSpecificTarget.value : undefined
    },
    records,
    teamTags: isHost.value ? hostFilteredTags.value : undefined,
    hostSessionId: undefined,
    crdtSnapshot
  })

  triggerFileDownload(previewFileName.value, content)
  toastStore.showToast(
    `${isHost.value ? t('offline_sync.btn_export_info') : t('offline_sync.btn_export_my_records')} ${t('offline_sync.export_success')}`,
    'info'
  )
}

// --- Import Handlers ---
async function handleFilesSelected(e: Event, isFolder = false) {
  const fileList = (e.target as HTMLInputElement).files
  if (fileList && fileList.length > 0) {
    const firstFile = fileList[0]
    if (firstFile) {
      if (isFolder) {
        const sample = firstFile.webkitRelativePath
        const folder = sample ? sample.split('/')[0] : 'folder'
        selectedSourceLabel.value = t('offline_sync.selected_folder', { folder, count: fileList.length })
      } else {
        selectedSourceLabel.value = fileList.length === 1 ? firstFile.name : t('offline_sync.selected_files', { count: fileList.length })
      }
    }
    await processFiles(Array.from(fileList))
  }
}

async function onDrop(e: DragEvent) {
  isDragging.value = false
  if (e.dataTransfer) {
    isScanning.value = true
    try {
      const files = await extractFilesFromDataTransfer(e.dataTransfer)
      if (files.length > 0) {
        const firstFile = files[0]
        if (firstFile) {
          selectedSourceLabel.value = files.length === 1 ? firstFile.name : t('offline_sync.drag_imported_files', { count: files.length })
        }
        await processFiles(files)
      }
    } finally {
      isScanning.value = false
    }
  }
}

async function processFiles(files: File[]) {
  importError.value = null
  isScanning.value = true
  showProgressBar.value = true
  importProgress.value = Math.min(0.45, Math.max(0.2, files.length > 0 ? 1 / (files.length + 1) : 0.25))
  try {
    const res = await scanFilesAndFolders(files, currentEvent.value?.id)
    scanResult.value = res
    importProgress.value = 1
    await nextTick()
    triggerProgressCompleteBounce()
  } catch (err: any) {
    importProgress.value = 0
    showProgressBar.value = false
    importError.value = err.message || t('offline_sync.err_parse_failed')
  } finally {
    isScanning.value = false
  }
}

async function applyImport() {
  if (!scanResult.value) return
  isApplying.value = true
  showProgressBar.value = true
  importProgress.value = 0.25
  importError.value = null

  try {
    const hostAuthoritative = isHost.value && !connStore.isStandbyHost
    const targetEid = currentEvent.value?.id || ''
    const existingRecordOwners = new Map<string, string>()
    for (const r of recordStore.records) {
      if (r.id && r.scoutId && (!targetEid || !r.eventId || r.eventId === targetEid)) {
        existingRecordOwners.set(r.id, r.scoutId)
      }
    }
    const existingCrdt = targetEid ? getExistingEventCrdt(targetEid) : undefined
    if (existingCrdt) {
      const crdtRecs = existingCrdt.store.getTable('scouting_records')
      for (const [rid, row] of Object.entries(crdtRecs)) {
        if (typeof row?.scoutId === 'string' && row.scoutId) {
          existingRecordOwners.set(rid, row.scoutId)
        }
      }
    }

    const tempForeignCrdtIds = new Set<string>()
    let res: Awaited<ReturnType<typeof executeBatchSyncImport>>
    try {
      res = await executeBatchSyncImport({
        scanResult: scanResult.value,
        targetEventId: targetEid,
        isHost: hostAuthoritative,
        events: eventStore.events,
        expectedHostUserId: currentEvent.value?.hostId,
        existingRecordOwners,
        bulkSync: recordStore.bulkSync,
        persistRecordsToDb: async (recs) => {
          importProgress.value = 0.7
          if (!hasLocalHostStorage()) return
          await syncRecords(recs)
        },
        markSynced: recordStore.markSynced,
        applyTagsFullSync: recordStore.applyTagsFullSync,
        applyScheduleFullSync: scheduleStore.applyScheduleFullSync,
        syncExternalEvent: eventStore.syncExternal,
        applyCrdtSnapshot: (snap, snapshotEventId) => {
          const eid = snapshotEventId || currentEvent.value?.id
          if (!eid) return false
          const existed = Boolean(getExistingEventCrdt(eid))
          const handle = getOrCreateEventCrdt(eid)
          if (!existed && eid !== currentEvent.value?.id) {
            tempForeignCrdtIds.add(eid)
          }
          const applied = handle.persistence.applyMergeableSnapshot(snap, true)
          if (applied && hostAuthoritative) {
            void handle.flushNow().catch(() => {})
          }
          return applied
        },
        sanitizeClientCrdtSnapshot: async (snap, senderUserId, snapshotEventId) => {
          if (!Array.isArray(snap) || snap.length < 2) return undefined
          const { sanitizeIncomingCrdtSyncBody } = await import('@/services/scoutingSync')
          const handle = getOrCreateEventCrdt(snapshotEventId)
          if (!getExistingEventCrdt(snapshotEventId) && snapshotEventId !== currentEvent.value?.id) {
            tempForeignCrdtIds.add(snapshotEventId)
          }
          const res = await sanitizeIncomingCrdtSyncBody({
            store: handle.store,
            eventId: snapshotEventId,
            eventHostId: currentEvent.value?.hostId,
            isHostMode: true,
            senderPeerId: `offline:${senderUserId}`,
            boundSenderUserId: senderUserId,
            localDeviceId: handle.deviceId,
            message: 3,
            body: [snap[0], snap[1], 1]
          })
          if (Array.isArray(res.msgBody) && res.msgBody.length >= 2) {
            return [res.msgBody[0], res.msgBody[1]]
          }
          return undefined
        }
      })
    } finally {
      for (const tempEid of tempForeignCrdtIds) {
        try {
          if (hostAuthoritative) {
            await getExistingEventCrdt(tempEid)?.flushNow().catch(() => {})
          }
          await disposeEventCrdt(tempEid)
        } catch {}
      }
    }

    if (res.totalDropped > 0) {
      toastStore.showToast(
        t('offline_sync.pill_sync_partial'),
        'warning',
        {
          detail: `${t('offline_sync.pill_sync_detail', { files: res.totalFiles, records: res.totalAccepted })} · ${t('offline_sync.pill_dropped_detail', { count: res.totalDropped })}`,
          icon: 'warning'
        }
      )
    } else {
      toastStore.showToast(
        t('offline_sync.pill_sync_success'),
        'success',
        {
          detail: t('offline_sync.pill_sync_detail', { files: res.totalFiles, records: res.totalAccepted }),
          icon: 'check_circle'
        }
      )
    }

    if (res.importedEventId) {
      emit('eventImported', res.importedEventId)
    }

    importProgress.value = 1
    triggerProgressCompleteBounce()
    resetImport()
    handleClose()
  } catch (err: any) {
    importError.value = err.message || t('offline_sync.err_apply_failed')
    toastStore.showError(err, t('offline_sync.import_failed'))
  } finally {
    isApplying.value = false
  }
}
</script>

<template>
  <LiquidModal
    :open="visible"
    size="large"
    overlay-class="offline-sync-backdrop"
    card-class="offline-sync-modal"
    max-width="540px"
    :z-index="1200"
    border-radius="18px"
    :disable-teleport-in-test="true"
    @close="handleClose"
  >
      <header class="modal-header" data-bloom-item>
        <div class="header-title-group">
          <span class="material-icons modal-icon">usb</span>
          <div>
            <h3>{{ t('offline_sync.title') }}</h3>
            <p class="modal-subtitle">{{ t('offline_sync.subtitle') }}</p>
          </div>
        </div>
        <button class="btn-close" @click="handleClose">
          <span class="material-icons">close</span>
        </button>
      </header>

      <!-- Tab Switcher -->
      <LayoutGroup id="offline-sync-tabs">
        <div class="modal-tabs" data-bloom-item>
          <button
            class="tab-btn"
            :class="{ active: currentTab === 'export' }"
            @click="currentTab = 'export'"
          >
            <span class="material-icons">upload</span>
            {{ t('offline_sync.tab_export') }}
            <motion.div
              v-if="currentTab === 'export'"
              layout-id="offline-sync-tab-indicator"
              :transition="SPRING_LIQUID"
              class="modal-tab-indicator"
            />
          </button>
          <button
            class="tab-btn"
            :class="{ active: currentTab === 'import' }"
            @click="currentTab = 'import'"
          >
            <span class="material-icons">download</span>
            {{ t('offline_sync.tab_import') }}
            <motion.div
              v-if="currentTab === 'import'"
              layout-id="offline-sync-tab-indicator"
              :transition="SPRING_LIQUID"
              class="modal-tab-indicator"
            />
          </button>
        </div>
      </LayoutGroup>

      <div v-if="showAndroidNearFieldLink" class="nearby-shortcut-banner" data-bloom-item>
        <div class="nearby-shortcut-left">
          <span class="material-icons nearby-shortcut-icon" aria-hidden="true">wifi_tethering</span>
          <span class="nearby-shortcut-text">{{ t('offline_sync.nearby_shortcut_hint') }}</span>
        </div>
        <button type="button" class="btn-nearby-shortcut" @click="handleSwitchToNearField">
          {{ t('offline_sync.nearby_shortcut_btn') }}
        </button>
      </div>
      <div
        v-else-if="showWebBleLink"
        class="nearby-shortcut-banner"
        :class="{ 'is-fallback': bleCapability === 'unsupported_ios' }"
        data-bloom-item
      >
        <div class="nearby-shortcut-left">
          <span class="material-icons nearby-shortcut-icon" aria-hidden="true">
            {{ bleCapability === 'web_bluetooth' ? 'bluetooth' : 'bluetooth_disabled' }}
          </span>
          <span class="nearby-shortcut-text">
            {{
              bleCapability === 'web_bluetooth'
                ? t('ble_dropoff.shortcut_hint')
                : t('ble_dropoff.ios_shortcut_hint')
            }}
          </span>
        </div>
        <button type="button" class="btn-nearby-shortcut" @click="handleSwitchToBleDropoff">
          {{
            bleCapability === 'web_bluetooth'
              ? t('ble_dropoff.shortcut_btn')
              : t('ble_dropoff.ios_shortcut_btn')
          }}
        </button>
      </div>

      <MotionPresence mode="popLayout">
        <!-- Tab 1: Export -->
        <motion.div
          v-if="currentTab === 'export'"
          key="export"
          :initial="BLUR_CROSSFADE.initial"
          :animate="BLUR_CROSSFADE.animate"
          :exit="BLUR_CROSSFADE.exit"
          :transition="BLUR_CROSSFADE.transition"
          class="tab-body"
        >
        <!-- Host Export Section -->
        <template v-if="isHost">
          <!-- Event Package Export -->
          <div class="export-card" data-bloom-item>
            <h4>{{ t('offline_sync.export_event_title') }}</h4>
            <p class="card-desc">{{ t('offline_sync.export_event_desc') }}</p>
            <button class="btn-action secondary" @click="handleExportEvent">
              <span class="material-icons">share</span>
              {{ t('offline_sync.btn_export_event') }}
            </button>
          </div>

          <!-- Incremental Info Package Export -->
          <div class="export-card" data-bloom-item>
            <h4>{{ t('offline_sync.export_info_title') }}</h4>
            <p class="card-desc">{{ t('offline_sync.export_info_host_desc') }}</p>

            <div class="form-row">
              <label>{{ t('offline_sync.target_recipient') }}</label>
              <div class="radio-group">
                <label class="radio-label">
                  <input type="radio" value="ALL" v-model="hostTargetType" />
                  {{ t('offline_sync.recipient_all') }}
                </label>
                <label class="radio-label">
                  <input type="radio" value="SPECIFIC" v-model="hostTargetType" />
                  {{ t('offline_sync.recipient_scout') }}
                </label>
              </div>
            </div>

            <MotionPresence>
              <motion.div
                v-if="hostTargetType === 'SPECIFIC'"
                :initial="INLINE_REVEAL.initial"
                :animate="INLINE_REVEAL.animate"
                :exit="INLINE_REVEAL.exit"
                :transition="INLINE_REVEAL.transition"
                class="form-row"
              >
                <input
                  type="text"
                  v-model="hostSpecificTarget"
                  :placeholder="t('offline_sync.scout_names_placeholder')"
                  class="text-input"
                />
              </motion.div>
            </MotionPresence>

            <div class="export-summary">
              <div>{{ t('offline_sync.records_to_export') }}: <strong>{{ hostFilteredRecords.length }}</strong></div>
              <div>{{ t('offline_sync.tags_to_export') }}: <strong>{{ hostFilteredTags.length }}</strong></div>
              <div class="filename-box">
                <span class="material-icons file-icon">description</span>
                <code>{{ previewFileName }}</code>
              </div>
            </div>

            <button
              class="btn-action primary"
              @click="handleExportSync"
              :disabled="!canHostExport"
            >
              <span class="material-icons">file_download</span>
              {{ t('offline_sync.btn_export_info') }}
            </button>
          </div>
        </template>

        <!-- Client (Scout) Export Section -->
        <template v-else>
          <div class="export-card" data-bloom-item>
            <h4>{{ t('offline_sync.export_info_title') }}</h4>
            <p class="card-desc">{{ t('offline_sync.export_info_scout_desc') }}</p>

            <div class="form-row">
              <label>{{ t('offline_sync.target_recipient') }}: <strong>{{ t('offline_sync.recipient_host') }}</strong></label>
            </div>

            <div class="export-summary">
              <div>{{ t('offline_sync.records_to_export') }}: <strong>{{ clientFilteredRecords.length }}</strong></div>
              <div class="filename-box">
                <span class="material-icons file-icon">description</span>
                <code>{{ previewFileName }}</code>
              </div>
            </div>

            <button
              class="btn-action primary"
              @click="handleExportSync"
              :disabled="clientFilteredRecords.length === 0"
            >
              <span class="material-icons">file_download</span>
              {{ t('offline_sync.btn_export_my_records') }}
            </button>
            <div v-if="clientFilteredRecords.length === 0" class="empty-hint">
              {{ t('offline_sync.no_pending_records') }}
            </div>
          </div>
        </template>
        </motion.div>

        <!-- Tab 2: Import -->
        <motion.div
          v-else
          key="import"
          :initial="BLUR_CROSSFADE.initial"
          :animate="BLUR_CROSSFADE.animate"
          :exit="BLUR_CROSSFADE.exit"
          :transition="BLUR_CROSSFADE.transition"
          class="tab-body"
        >
        <input
          ref="fileInputRef"
          type="file"
          multiple
          accept=".info,.event,.json"
          style="display: none;"
          @change="(e) => handleFilesSelected(e, false)"
        />
        <input
          ref="folderInputRef"
          type="file"
          webkitdirectory
          directory
          multiple
          style="display: none;"
          @change="(e) => handleFilesSelected(e, true)"
        />

        <!-- Dropzone -->
        <div
          class="dropzone"
          :class="{ dragging: isDragging }"
          @dragover.prevent="isDragging = true"
          @dragleave.prevent="isDragging = false"
          @drop.prevent="onDrop"
        >
          <span class="material-icons drop-icon">folder_open</span>
          <div class="drop-text">{{ selectedSourceLabel || t('offline_sync.drag_drop_hint') }}</div>
          <div class="btn-choose-group">
            <button class="btn-choose" type="button" @click.stop="fileInputRef?.click()">
              <span class="material-icons" style="font-size: 16px;">file_present</span>
              {{ t('offline_sync.choose_file') }}
            </button>
            <button class="btn-choose folder-btn" type="button" @click.stop="folderInputRef?.click()">
              <span class="material-icons" style="font-size: 16px;">folder</span>
              {{ t('offline_sync.choose_folder') }}
            </button>
          </div>
          <small class="drop-hint">{{ t('offline_sync.import_hint') }}</small>
        </div>

        <div v-if="showProgressBar" class="sync-progress-wrap">
          <div ref="syncProgressTrackRef" class="sync-progress-track">
            <!-- motion-exempt: real-time progress follow -->
            <div
              class="sync-progress-fill"
              :class="{ 'is-complete': importProgress >= 1 }"
              :style="{ transform: `scaleX(${importProgress})` }"
            ></div>
          </div>
          <span class="sync-progress-pct">{{ Math.round(importProgress * 100) }}%</span>
        </div>

        <MotionPresence>
          <motion.div
            v-if="isScanning"
            :initial="INLINE_REVEAL.initial"
            :animate="INLINE_REVEAL.animate"
            :exit="INLINE_REVEAL.exit"
            :transition="INLINE_REVEAL.transition"
            class="scanning-indicator"
          >
            <div class="scanning-spinner"></div>
            <span>{{ t('offline_sync.scanning_hint') }}</span>
          </motion.div>
        </MotionPresence>

        <MotionPresence>
          <motion.div
            v-if="importError"
            :initial="INLINE_REVEAL.initial"
            :animate="INLINE_REVEAL.animate"
            :exit="INLINE_REVEAL.exit"
            :transition="INLINE_REVEAL.transition"
            class="import-error-banner"
          >
            <span class="material-icons">error_outline</span>
            <span>{{ importError }}</span>
          </motion.div>
        </MotionPresence>

        <!-- Empty Scan Result Banner -->
        <MotionPresence>
          <motion.div
            v-if="scanResult && !isScanning && scanResult.matchedEventFiles.length === 0 && scanResult.matchedSyncFiles.length === 0"
            :initial="INLINE_REVEAL.initial"
            :animate="INLINE_REVEAL.animate"
            :exit="INLINE_REVEAL.exit"
            :transition="INLINE_REVEAL.transition"
            class="empty-scan-banner"
          >
            <span class="material-icons">info</span>
            <div>
              <strong>{{ t('offline_sync.no_files_matched') }}</strong>
              <div style="font-size: 0.76rem; opacity: 0.85; margin-top: 2px;">
                {{ t('offline_sync.scanned_total', { count: scanResult.totalScannedFiles }) }} · {{ t('offline_sync.scanned_ignored', { count: scanResult.ignoredFiles }) }}
              </div>
            </div>
          </motion.div>
        </MotionPresence>

        <!-- Matched Scan Preview Card -->
        <MotionPresence>
          <motion.div
            v-if="scanResult && !isScanning && (scanResult.matchedEventFiles.length > 0 || scanResult.matchedSyncFiles.length > 0)"
            :initial="INLINE_REVEAL.initial"
            :animate="INLINE_REVEAL.animate"
            :exit="INLINE_REVEAL.exit"
            :transition="INLINE_REVEAL.transition"
            class="preview-card"
          >
          <h4>{{ t('offline_sync.scan_summary_title') }}</h4>
          <div class="stat-pills-row">
            <span class="stat-pill muted">
              <span class="material-icons" style="font-size: 14px;">find_in_page</span>
              {{ t('offline_sync.scanned_total', { count: scanResult.totalScannedFiles }) }}
            </span>
            <span class="stat-pill warning">
              <span class="material-icons" style="font-size: 14px;">filter_alt</span>
              {{ t('offline_sync.scanned_ignored', { count: scanResult.ignoredFiles }) }}
            </span>
            <span class="stat-pill success">
              <span class="material-icons" style="font-size: 14px;">check_circle</span>
              {{ t('offline_sync.scanned_matched', { count: scanResult.matchedEventFiles.length + scanResult.matchedSyncFiles.length }) }}
            </span>
            <span class="stat-pill success">
              <span class="material-icons" style="font-size: 14px;">dataset</span>
              {{ t('offline_sync.scanned_records', { count: scanResult.totalRecords }) }}
            </span>
            <span v-if="scanResult.totalTags > 0" class="stat-pill success">
              <span class="material-icons" style="font-size: 14px;">label</span>
              {{ t('offline_sync.scanned_tags', { count: scanResult.totalTags }) }}
            </span>
          </div>

          <div class="matched-files-list">
            <div v-for="(item, idx) in scanResult.matchedEventFiles" :key="'evt-' + idx" class="matched-file-item">
              <div class="matched-file-left">
                <span class="file-badge event">EVENT</span>
                <span class="matched-file-name">{{ item.file.name }}</span>
              </div>
              <span class="matched-file-meta">{{ item.eventPkg?.event.name }}</span>
            </div>
            <div v-for="(item, idx) in scanResult.matchedSyncFiles" :key="'sync-' + idx" class="matched-file-item">
              <div class="matched-file-left">
                <span class="file-badge info">INFO</span>
                <span class="matched-file-name">{{ item.file.name }}</span>
              </div>
              <span class="matched-file-meta">
                {{ item.scoutName || 'Scout' }} · {{ t('offline_sync.records_count', { count: item.recordCount }) }}
              </span>
            </div>
          </div>

          <button
            class="btn-action primary apply-btn"
            @click="applyImport"
            :disabled="isApplying"
          >
            <span class="material-icons">sync</span>
            {{ isApplying ? t('offline_sync.btn_processing') : `${t('offline_sync.btn_apply_import')} (${t('offline_sync.files_count', { count: scanResult.matchedEventFiles.length + scanResult.matchedSyncFiles.length })} / ${t('offline_sync.records_count', { count: scanResult.totalRecords })})` }}
          </button>
          </motion.div>
        </MotionPresence>
        </motion.div>
      </MotionPresence>
  </LiquidModal>
</template>

<style scoped src="./OfflineSyncModal.css"></style>
