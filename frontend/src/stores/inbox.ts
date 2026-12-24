import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import type { SystemMessage, DirectMessageOutboxItem, MessageDeliveryStatus } from '@/types'
import { useUserStore } from '@/stores/user'
import { safeJsonParse } from 'prometheus-sync/utils/json'

const MAX_INBOX_MESSAGES = 200
const MAX_OUTBOX_ITEMS = 100

export const useInboxStore = defineStore('inbox', () => {
  const messages = ref<SystemMessage[]>([])
  const outbox = ref<DirectMessageOutboxItem[]>([])
  const isOpen = ref(false)

  function trimMessages() {
    if (messages.value.length > MAX_INBOX_MESSAGES) {
      messages.value = messages.value.slice(0, MAX_INBOX_MESSAGES)
    }
  }

  function trimOutbox() {
    if (outbox.value.length <= MAX_OUTBOX_ITEMS) return
    const active: DirectMessageOutboxItem[] = []
    const completed: DirectMessageOutboxItem[] = []
    for (const item of outbox.value) {
      if (item.status === 'PENDING_DELIVERY' || item.status === 'DELIVERING') {
        active.push(item)
      } else {
        completed.push(item)
      }
    }
    const completedBudget = Math.max(0, MAX_OUTBOX_ITEMS - active.length)
    outbox.value = [...active, ...completed.slice(0, completedBudget)]
  }

  function toggleOpen() {
    isOpen.value = !isOpen.value
  }

  function setOpen(val: boolean) {
    isOpen.value = val
  }
  
  const unreadCount = computed(() => messages.value.filter(m => !m.read).length)
  const pendingOutboxCount = computed(() => outbox.value.filter(m => m.status === 'PENDING_DELIVERY' || m.status === 'DELIVERING').length)
  
  const userStore = useUserStore()

  function getInboxStorageKey() {
    return userStore.userId ? `inbox-messages-${userStore.userId}` : null
  }

  function getOutboxStorageKey() {
    return userStore.userId ? `inbox-outbox-${userStore.userId}` : null
  }

  function loadMessages() {
    const inboxKey = getInboxStorageKey()
    if (inboxKey) {
      const stored = localStorage.getItem(inboxKey)
      if (stored) {
        messages.value = safeJsonParse<SystemMessage[]>(stored) || []
      } else {
        messages.value = []
      }
    } else {
      messages.value = []
    }
    trimMessages()

    const outboxKey = getOutboxStorageKey()
    if (outboxKey) {
      const stored = localStorage.getItem(outboxKey)
      if (stored) {
        outbox.value = safeJsonParse<DirectMessageOutboxItem[]>(stored) || []
      } else {
        outbox.value = []
      }
    } else {
      outbox.value = []
    }
    trimOutbox()
  }

  function saveMessages() {
    if (!userStore.userId) return
    const inboxKey = getInboxStorageKey()
    if (inboxKey) {
      localStorage.setItem(inboxKey, JSON.stringify(messages.value))
    }
    const outboxKey = getOutboxStorageKey()
    if (outboxKey) {
      localStorage.setItem(outboxKey, JSON.stringify(outbox.value))
    }
  }

  watch(() => userStore.userId, () => {
    loadMessages()
  }, { immediate: true })

  watch([messages, outbox], () => {
    saveMessages()
  }, { deep: true })

  function addMessage(msg: Omit<SystemMessage, 'id' | 'read' | 'timestamp'> & { id?: string }) {
    const id = msg.id || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `msg-${Date.now()}`)
    // 幂等去重：若已存在相同 messageId，不重复压栈
    if (messages.value.some((m) => m.id === id)) {
      return
    }
    messages.value.unshift({
      ...msg,
      id,
      read: false,
      timestamp: new Date().toISOString()
    })
    trimMessages()
  }

  function markRead(id: string) {
    const msg = messages.value.find(m => m.id === id)
    if (msg) {
      msg.read = true
    }
  }

  function markAllRead() {
    for (const msg of messages.value) {
      msg.read = true
    }
  }

  function deleteMessage(id: string) {
    messages.value = messages.value.filter(m => m.id !== id)
  }

  function clearAllMessages() {
    const inboxKey = getInboxStorageKey()
    const outboxKey = getOutboxStorageKey()
    messages.value = []
    outbox.value = []
    if (typeof localStorage !== 'undefined') {
      try {
        if (inboxKey) localStorage.removeItem(inboxKey)
        if (outboxKey) localStorage.removeItem(outboxKey)
      } catch {}
    }
  }

  async function sendDirectMessage(
    payload: { targetId: string; targetName?: string; title: string; body: string },
    rtcSender?: { sendDirectMessage: (p: any) => Promise<boolean> }
  ): Promise<DirectMessageOutboxItem> {
    const id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `outbox-${Date.now()}`
    const item: DirectMessageOutboxItem = {
      id,
      targetId: payload.targetId,
      targetName: payload.targetName,
      senderId: userStore.userId,
      senderName: userStore.username,
      title: payload.title,
      body: payload.body,
      status: 'PENDING_DELIVERY',
      createdAt: new Date().toISOString(),
      retryCount: 0
    }

    outbox.value.unshift(item)
    // Why: Vue wraps `item` inside a reactive Proxy when inserted into `outbox.value`.
    // Mutating the raw `item` reference across an `await` misses Vue's deep watcher after an
    // earlier flush (e.g. `isSending = true`), leaving localStorage stuck at `'DELIVERING'`.
    const reactiveItem = outbox.value[0] ?? item

    if (rtcSender) {
      reactiveItem.status = 'DELIVERING'
      try {
        const success = await rtcSender.sendDirectMessage({
          messageId: reactiveItem.id,
          targetId: reactiveItem.targetId,
          targetName: reactiveItem.targetName,
          senderId: reactiveItem.senderId,
          senderName: reactiveItem.senderName,
          title: reactiveItem.title,
          body: reactiveItem.body
        })
        if (success) {
          reactiveItem.status = 'DELIVERED'
          reactiveItem.deliveredAt = new Date().toISOString()
        } else {
          reactiveItem.status = 'PENDING_DELIVERY'
        }
      } catch (err) {
        console.warn('[Outbox] Failed to send direct message, queued for retry:', err)
        reactiveItem.status = 'PENDING_DELIVERY'
        reactiveItem.retryCount++
      }
    }
    trimOutbox()
    saveMessages()

    return reactiveItem
  }

  function updateDeliveryStatus(id: string, status: MessageDeliveryStatus, deliveredAt?: string) {
    const item = outbox.value.find(o => o.id === id)
    if (item) {
      item.status = status
      if (deliveredAt) {
        item.deliveredAt = deliveredAt
      } else if (status === 'DELIVERED' && !item.deliveredAt) {
        item.deliveredAt = new Date().toISOString()
      }
      trimOutbox()
      saveMessages()
    }
  }

  async function flushOutbox(
    rtcSender: { sendDirectMessage: (p: any) => Promise<boolean> },
    targetId?: string
  ): Promise<void> {
    const pendingItems = outbox.value.filter(
      item => (item.status === 'PENDING_DELIVERY' || item.status === 'FAILED') &&
              (!targetId || item.targetId === targetId)
    )

    for (const item of pendingItems) {
      item.status = 'DELIVERING'
      try {
        const success = await rtcSender.sendDirectMessage({
          messageId: item.id,
          targetId: item.targetId,
          targetName: item.targetName,
          senderId: item.senderId,
          senderName: item.senderName,
          title: item.title,
          body: item.body
        })
        if (success) {
          item.status = 'DELIVERED'
          item.deliveredAt = new Date().toISOString()
        } else {
          item.status = 'PENDING_DELIVERY'
        }
      } catch {
        item.status = 'PENDING_DELIVERY'
        item.retryCount++
      }
    }
    trimOutbox()
    saveMessages()
  }

  return {
    messages,
    outbox,
    isOpen,
    toggleOpen,
    setOpen,
    unreadCount,
    pendingOutboxCount,
    addMessage,
    markRead,
    markAllRead,
    deleteMessage,
    clearAllMessages,
    sendDirectMessage,
    updateDeliveryStatus,
    flushOutbox,
    loadMessages
  }
})
