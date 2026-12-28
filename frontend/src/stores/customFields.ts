import { defineStore } from 'pinia'
import { ref } from 'vue'
import type {
  CustomFieldDefinition,
  CustomFieldTarget,
  CustomFieldPhase,
  WebRtcCustomFieldUpdate,
  WebRtcCustomFieldsFullSync
} from '@/types'
import {
  fetchCustomFields as apiFetchCustomFields,
  createCustomField as apiCreateCustomField,
  updateCustomField as apiUpdateCustomField,
  deleteCustomField as apiDeleteCustomField,
  hasLocalHostStorage
} from '@/services/api'
import { useConnectionStore } from './connection'
import { useEventStore } from './events'
import {
  getExistingEventCrdt,
  isCrdtTransportActive
} from 'prometheus-sync/crdt'
import {
  CRDT_TABLES,
  customFieldRowId,
  generateOrderKeyBetween,
  orderKeyFromSeq,
  readCustomFieldsFromCrdt,
  withLocalCrdtWrite,
  writeCustomFieldToCrdt
} from '@/services/scoutingSync'

const STORAGE_PREFIX = 'sp27_custom_fields_'

export const useCustomFieldsStore = defineStore('customFields', () => {
  const fieldsByEvent = ref<Record<string, CustomFieldDefinition[]>>({})
  const loading = ref<boolean>(false)
  const error = ref<string | null>(null)

  function loadFromLocalStorage(eventId: string) {
    if (!eventId) return
    try {
      const raw = localStorage.getItem(`${STORAGE_PREFIX}${eventId}`)
      if (raw) {
        fieldsByEvent.value[eventId] = JSON.parse(raw)
      }
    } catch (e) {
      console.warn('[CustomFieldsStore] Error reading localStorage:', e)
    }
  }

  function saveToLocalStorage(eventId: string) {
    if (!eventId) return
    try {
      const list = fieldsByEvent.value[eventId] || []
      localStorage.setItem(`${STORAGE_PREFIX}${eventId}`, JSON.stringify(list))
    } catch (e) {
      console.warn('[CustomFieldsStore] Error saving to localStorage:', e)
    }
  }

  function parseFieldOptions(field: CustomFieldDefinition): CustomFieldDefinition {
    if (field.optionsJson && (!field.options || field.options.length === 0)) {
      try {
        field.options = JSON.parse(field.optionsJson)
      } catch {
        field.options = []
      }
    }
    if (field.configJson && !field.config) {
      try {
        const parsed = JSON.parse(field.configJson)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          field.config = parsed
        }
      } catch {
        field.config = undefined
      }
    }
    if (!field.aggregationMode) {
      field.aggregationMode = 'avg'
    }
    if (!field.displayFormat) {
      field.displayFormat = 'number'
    }
    return field
  }

  function getFields(
    eventId: string,
    target?: CustomFieldTarget,
    phase?: CustomFieldPhase
  ): CustomFieldDefinition[] {
    if (!eventId) return []
    if (!fieldsByEvent.value[eventId]) {
      loadFromLocalStorage(eventId)
    }
    const list = fieldsByEvent.value[eventId] || []
    return list
      .map(parseFieldOptions)
      .filter((f) => {
        if (target && f.target !== target) return false
        if (phase && f.phase !== phase) return false
        return true
      })
      .sort((a, b) => a.orderSeq - b.orderSeq)
  }

  function getActiveFields(
    eventId: string,
    target: CustomFieldTarget,
    phase?: CustomFieldPhase
  ): CustomFieldDefinition[] {
    return getFields(eventId, target, phase).filter((f) => f.isActive)
  }

  async function fetchFields(eventId: string): Promise<CustomFieldDefinition[]> {
    if (!eventId) return []
    loadFromLocalStorage(eventId)
    if (!hasLocalHostStorage()) {
      return fieldsByEvent.value[eventId] || []
    }
    loading.value = true
    error.value = null

    try {
      const res = await apiFetchCustomFields(eventId)
      const parsed = res.map(parseFieldOptions)
      fieldsByEvent.value[eventId] = parsed
      saveToLocalStorage(eventId)
      return parsed
    } catch (e: any) {
      // 离线环境平滑回退至本地缓存
      error.value = e?.message || 'Failed to fetch custom fields'
      return fieldsByEvent.value[eventId] || []
    } finally {
      loading.value = false
    }
  }

  function syncFromCrdt(eventId: string) {
    if (!eventId) return
    const handle = getExistingEventCrdt(eventId)
    if (!handle) return
    fieldsByEvent.value[eventId] = readCustomFieldsFromCrdt(handle.store, eventId).map(parseFieldOptions)
    saveToLocalStorage(eventId)
  }

  function broadcastFieldUpdate(
    eventId: string,
    field: CustomFieldDefinition,
    action: 'CREATE' | 'UPDATE' | 'DELETE'
  ) {
    if (isCrdtTransportActive(eventId) || getExistingEventCrdt(eventId)) return
    const connStore = useConnectionStore()
    const eventStore = useEventStore()
    if (eventStore.isHost && connStore.rtcService) {
      const msg: WebRtcCustomFieldUpdate = {
        type: 'CUSTOM_FIELD_UPDATE',
        eventId,
        field,
        action
      }
      connStore.rtcService.sendMessage(msg)
    }
  }

  async function createField(
    eventId: string,
    def: Partial<CustomFieldDefinition>,
    broadcast = true
  ): Promise<CustomFieldDefinition> {
    const created = await apiCreateCustomField(eventId, def)
    parseFieldOptions(created)
    if (!fieldsByEvent.value[eventId]) {
      fieldsByEvent.value[eventId] = []
    }
    fieldsByEvent.value[eventId].push(created)
    saveToLocalStorage(eventId)

    const crdtHandle = getExistingEventCrdt(eventId)
    if (crdtHandle) {
      withLocalCrdtWrite(eventId, () => {
        writeCustomFieldToCrdt(crdtHandle.store, { ...created, eventId: created.eventId || eventId }, false)
      })
    }

    if (broadcast) {
      broadcastFieldUpdate(eventId, created, 'CREATE')
    }
    return created
  }

  async function updateField(
    eventId: string,
    id: string,
    def: Partial<CustomFieldDefinition>,
    broadcast = true
  ): Promise<CustomFieldDefinition> {
    const updated = await apiUpdateCustomField(eventId, id, def)
    parseFieldOptions(updated)
    const list = fieldsByEvent.value[eventId] || []
    const idx = list.findIndex((f) => f.id === id)
    if (idx !== -1) {
      list[idx] = updated
    } else {
      list.push(updated)
    }
    fieldsByEvent.value[eventId] = [...list]
    saveToLocalStorage(eventId)

    const crdtHandle = getExistingEventCrdt(eventId)
    if (crdtHandle) {
      withLocalCrdtWrite(eventId, () => {
        writeCustomFieldToCrdt(crdtHandle.store, { ...updated, eventId: updated.eventId || eventId }, false)
      })
    }

    if (broadcast) {
      broadcastFieldUpdate(eventId, updated, 'UPDATE')
    }
    return updated
  }

  async function deleteField(
    eventId: string,
    id: string,
    broadcast = true
  ): Promise<void> {
    await apiDeleteCustomField(eventId, id)
    const list = fieldsByEvent.value[eventId] || []
    const targetField = list.find((f) => f.id === id)
    fieldsByEvent.value[eventId] = list.filter((f) => f.id !== id)
    saveToLocalStorage(eventId)

    const crdtHandle = getExistingEventCrdt(eventId)
    if (crdtHandle && targetField) {
      withLocalCrdtWrite(eventId, () => {
        writeCustomFieldToCrdt(crdtHandle.store, { ...targetField, eventId: targetField.eventId || eventId }, true)
      })
    }

    if (broadcast && targetField) {
      broadcastFieldUpdate(eventId, targetField, 'DELETE')
    }
  }

  async function toggleFieldActive(
    eventId: string,
    id: string,
    broadcast = true
  ): Promise<CustomFieldDefinition | null> {
    const list = fieldsByEvent.value[eventId] || []
    const target = list.find((f) => f.id === id)
    if (!target) return null
    return updateField(eventId, id, { ...target, isActive: !target.isActive }, broadcast)
  }

  async function moveFieldOrder(
    eventId: string,
    id: string,
    direction: 'up' | 'down',
    target: CustomFieldTarget
  ): Promise<void> {
    const list = getFields(eventId, target)
    const idx = list.findIndex((f) => f.id === id)
    if (idx === -1) return

    const swapIdx = direction === 'up' ? idx - 1 : idx + 1
    if (swapIdx < 0 || swapIdx >= list.length) return

    const curr = list[idx]!
    const other = list[swapIdx]!

    const crdtHandle = getExistingEventCrdt(eventId)
    let computedOrderKey: string | undefined
    if (crdtHandle) {
      const reordered = [...list]
      reordered[idx] = other
      reordered[swapIdx] = curr
      const leftItem = swapIdx > 0 ? reordered[swapIdx - 1] : null
      const rightItem = swapIdx + 1 < reordered.length ? reordered[swapIdx + 1] : null
      const readOrderKey = (item: CustomFieldDefinition | null | undefined): string | null => {
        if (!item) return null
        const raw = crdtHandle.store.getCell(CRDT_TABLES.CUSTOM_FIELDS, customFieldRowId(item.id), 'orderKey')
        return typeof raw === 'string' && raw ? raw : orderKeyFromSeq(item.orderSeq)
      }
      computedOrderKey = generateOrderKeyBetween(readOrderKey(leftItem), readOrderKey(rightItem))
    }

    const currSeq = curr.orderSeq
    const otherSeq = other.orderSeq

    // 交换顺序
    curr.orderSeq = otherSeq
    other.orderSeq = currSeq

    await updateField(eventId, curr.id, { ...curr, orderSeq: curr.orderSeq })
    await updateField(eventId, other.id, { ...other, orderSeq: other.orderSeq })

    if (crdtHandle && computedOrderKey) {
      withLocalCrdtWrite(eventId, () => {
        writeCustomFieldToCrdt(
          crdtHandle.store,
          { ...curr, eventId: curr.eventId || eventId, orderKey: computedOrderKey },
          false
        )
      })
    }
  }

  // WebRTC 同步接入方法
  function applyFullSync(eventId: string, incomingFields: CustomFieldDefinition[]) {
    if (!eventId || !Array.isArray(incomingFields)) return
    const parsed = incomingFields.map(parseFieldOptions)
    fieldsByEvent.value[eventId] = parsed
    saveToLocalStorage(eventId)

    const crdtHandle = getExistingEventCrdt(eventId)
    if (crdtHandle) {
      withLocalCrdtWrite(eventId, () => {
        crdtHandle.store.transaction(() => {
          for (const field of parsed) {
            writeCustomFieldToCrdt(crdtHandle.store, { ...field, eventId: field.eventId || eventId }, false)
          }
        })
      })
    }
  }

  function applyRemoteUpdate(
    eventId: string,
    field: CustomFieldDefinition,
    action: 'CREATE' | 'UPDATE' | 'DELETE'
  ) {
    if (!eventId || !field) return
    parseFieldOptions(field)
    if (!fieldsByEvent.value[eventId]) {
      loadFromLocalStorage(eventId)
      if (!fieldsByEvent.value[eventId]) {
        fieldsByEvent.value[eventId] = []
      }
    }
    const list = fieldsByEvent.value[eventId]!
    const idx = list.findIndex((f) => f.id === field.id)

    if (action === 'CREATE') {
      if (idx === -1) {
        list.push(field)
      } else {
        list[idx] = field
      }
    } else if (action === 'UPDATE') {
      if (idx !== -1) {
        list[idx] = field
      } else {
        list.push(field)
      }
    } else if (action === 'DELETE') {
      if (idx !== -1) {
        list.splice(idx, 1)
      }
    }
    fieldsByEvent.value[eventId] = [...list]
    saveToLocalStorage(eventId)

    const crdtHandle = getExistingEventCrdt(eventId)
    if (crdtHandle) {
      withLocalCrdtWrite(eventId, () => {
        writeCustomFieldToCrdt(
          crdtHandle.store,
          { ...field, eventId: field.eventId || eventId },
          action === 'DELETE'
        )
      })
    }
  }

  function migrateEventId(oldId: string, newId: string) {
    if (!oldId || !newId || oldId === newId) return
    const existing = fieldsByEvent.value[oldId]
    if (existing && existing.length > 0) {
      const migrated = existing.map((f) => ({ ...f, eventId: newId }))
      fieldsByEvent.value[newId] = migrated
      delete fieldsByEvent.value[oldId]
      saveToLocalStorage(newId)
      try {
        localStorage.removeItem(`${STORAGE_PREFIX}${oldId}`)
      } catch {}
    }
  }

  function clearMemoryOnly(keepEventId?: string) {
    if (keepEventId && fieldsByEvent.value[keepEventId]) {
      fieldsByEvent.value = { [keepEventId]: fieldsByEvent.value[keepEventId] }
    } else {
      fieldsByEvent.value = {}
    }
    error.value = null
  }

  return {
    fieldsByEvent,
    loading,
    error,
    loadFromLocalStorage,
    saveToLocalStorage,
    getFields,
    getActiveFields,
    fetchFields,
    createField,
    updateField,
    deleteField,
    toggleFieldActive,
    moveFieldOrder,
    applyFullSync,
    applyRemoteUpdate,
    migrateEventId,
    syncFromCrdt,
    clearMemoryOnly
  }
})
