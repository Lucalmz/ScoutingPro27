import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import InboxWidget from '../components/common/InboxWidget.vue'
import { useInboxStore } from '../stores/inbox'
import { useUserStore } from '../stores/user'
import { useToastStore } from '../stores/toast'

const pushMock = vi.fn()
const mockRoute: { name: string; params: Record<string, any> } = {
  name: 'dashboard',
  params: {}
}

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: pushMock }),
  useRoute: () => mockRoute
}))

describe('InboxWidget.vue', () => {
  const wrappers: VueWrapper<any>[] = []
  const track = <T extends VueWrapper<any>>(w: T): T => {
    wrappers.push(w)
    return w
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    pushMock.mockReset()
    mockRoute.name = 'dashboard'
    mockRoute.params = {}
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
    localStorage.clear()
  })

  it('hides widget when logged out or on login route, and shows when logged in on dashboard', () => {
    const userStore = useUserStore()
    userStore.user = null
    const w = track(mount(InboxWidget))
    expect((w.find('.inbox-widget').element as HTMLElement).style.display).toBe('none')

    userStore.user = { id: 'u1', username: 'Alice', token: 'tok' }
    mockRoute.name = 'login'
    const wLogin = track(mount(InboxWidget))
    expect((wLogin.find('.inbox-widget').element as HTMLElement).style.display).toBe('none')

    mockRoute.name = 'dashboard'
    const wDash = track(mount(InboxWidget))
    expect((wDash.find('.inbox-widget').element as HTMLElement).style.display).not.toBe('none')
  })

  it('opens dropdown, marks individual/all messages read, deletes, and navigates on conflict click', async () => {
    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'Alice', token: 'tok' }
    const inboxStore = useInboxStore()
    const toastStore = useToastStore()
    const toastSpy = vi.spyOn(toastStore, 'showToast')

    inboxStore.addMessage({
      id: 'm1',
      title: 'Conflict M1',
      body: 'Check match 1',
      type: 'conflict',
      conflictMatchNumber: 1,
      conflictTeamNumber: 27570,
      conflictTournamentLevel: 'QUALIFICATION',
      eventId: 'evt-99'
    })
    inboxStore.addMessage({
      id: 'm2',
      title: 'Conflict No Event',
      body: 'No eventId',
      type: 'conflict',
      conflictMatchNumber: 2,
      conflictTeamNumber: 118
    })

    const wrapper = track(mount(InboxWidget))
    expect(wrapper.find('.badge').text()).toBe('2')

    // Open dropdown
    await wrapper.find('.inbox-morph-container').trigger('click')
    expect(inboxStore.isOpen).toBe(true)
    expect(wrapper.findAll('.inbox-item')).toHaveLength(2)

    // Clicking conflict without eventId warns via toast
    const items = wrapper.findAll('.inbox-item')
    const noEventItem = items.find((item) => item.text().includes('Conflict No Event'))!
    await noEventItem.trigger('click')
    expect(toastSpy).toHaveBeenCalledWith(expect.any(String), 'warning')

    // Clicking conflict with eventId navigates and closes dropdown
    const eventItem = items.find((item) => item.text().includes('Conflict M1'))!
    await eventItem.trigger('click')
    expect(pushMock).toHaveBeenCalledWith('/event/evt-99?tab=history&highlightMatch=1&highlightTeam=27570&highlightLevel=QUALIFICATION')
    expect(inboxStore.isOpen).toBe(false)

    // Re-open, mark one read, mark all read, delete, clear all
    await wrapper.find('.inbox-morph-container').trigger('click')
    await wrapper.find('.mark-read').trigger('click')
    expect(inboxStore.unreadCount).toBe(1)

    await wrapper.find('.action-btn').trigger('click')
    expect(inboxStore.unreadCount).toBe(0)

    await wrapper.find('.delete-msg-btn').trigger('click')
    expect(inboxStore.messages).toHaveLength(1)

    await wrapper.find('.clear-all-btn').trigger('click')
    expect(inboxStore.messages).toHaveLength(0)
    expect(wrapper.find('.empty').exists()).toBe(true)
  })

  it('uses shared --motion-morph-* tokens for direct circular-to-panel CSS morph without motion-v LayoutGroup or blur crossfade', async () => {
    const testDir = path.dirname(fileURLToPath(import.meta.url))
    const vueSrc = fs.readFileSync(path.resolve(testDir, '../components/common/InboxWidget.vue'), 'utf-8')
    const mainCss = fs.readFileSync(path.resolve(testDir, '../assets/main.css'), 'utf-8')

    // Shared box-morph CSS variables in main.css match InboxWidget's original bloom timing
    expect(mainCss).toContain('--motion-morph-duration: 480ms')
    expect(mainCss).toContain('--motion-morph-ease: var(--motion-ease-bloom)')

    // Direct CSS morph rules consume shared tokens without spring overshoot
    expect(vueSrc).toContain('width var(--motion-morph-duration) var(--motion-morph-ease)')
    expect(vueSrc).toContain('height var(--motion-morph-duration) var(--motion-morph-ease)')
    expect(vueSrc).toContain('border-radius var(--motion-morph-duration) var(--motion-morph-ease)')
    expect(vueSrc).not.toContain('--motion-ease-spring-card')
    expect(vueSrc).not.toContain('LIQUID_BUD')
    expect(vueSrc).not.toContain('ICON_SWAP')
    expect(vueSrc).toContain('<transition name="fade">')
    expect(vueSrc).toContain('<transition name="fade-delay">')
    // True retirement of LayoutGroup / layout-morph / blur crossfade on outer morph container
    expect(vueSrc).not.toContain('LayoutGroup')
    expect(vueSrc).not.toContain('BLUR_CROSSFADE')
    expect(vueSrc).not.toMatch(/<motion\.div[^>]*inbox-morph-container/)

    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'Alice', token: 'tok' }
    const inboxStore = useInboxStore()
    inboxStore.addMessage({ id: 'm1', title: 'Msg', body: 'Hello', type: 'direct' })

    const wrapper = track(mount(InboxWidget))
    const root = wrapper.find('.inbox-widget')
    const morphBox = wrapper.find('.inbox-morph-container')
    expect(root.exists()).toBe(true)
    expect(morphBox.exists()).toBe(true)
    expect(root.classes()).not.toContain('is-open')

    await morphBox.trigger('click')
    expect(root.classes()).toContain('is-open')
    expect(wrapper.find('.inbox-dropdown-content').exists()).toBe(true)

    await wrapper.find('.close-btn').trigger('click')
    expect(root.classes()).not.toContain('is-open')
  })
})
