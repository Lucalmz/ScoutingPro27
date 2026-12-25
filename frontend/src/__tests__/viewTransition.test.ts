import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  animateVtPseudo,
  canUseViewTransition,
  claimGlobalVtEpoch,
  clampMotionMs,
  getGlobalVtEpoch,
  liquidDragFrames,
  rectFrame,
  registerExternalLocalVtSkip,
  runLocalViewTransition,
  skipActiveLocalViewTransition,
  type LocalTransitionType
} from '@/utils/viewTransition'

describe('utils/viewTransition', () => {
  const docAny = document as Document & { startViewTransition?: any }
  const origStartVT = docAny.startViewTransition
  const origMatchMedia = window.matchMedia

  beforeEach(() => {
    delete document.documentElement.dataset.transitionType
    delete document.documentElement.dataset.vtScope
    delete document.documentElement.dataset.tabDirection
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
  })

  afterEach(() => {
    if (origStartVT === undefined) {
      delete docAny.startViewTransition
    } else {
      docAny.startViewTransition = origStartVT
    }
    window.matchMedia = origMatchMedia
    delete document.documentElement.dataset.transitionType
    delete document.documentElement.dataset.vtScope
    delete document.documentElement.dataset.tabDirection
    vi.restoreAllMocks()
  })

  it('clamps durations below 200ms up to 200ms', () => {
    expect(clampMotionMs(120)).toBe(200)
    expect(clampMotionMs(0)).toBe(200)
    expect(clampMotionMs(380)).toBe(380)
  })

  it('falls back to running update directly when startViewTransition is unavailable', async () => {
    delete docAny.startViewTransition
    expect(canUseViewTransition()).toBe(false)

    const update = vi.fn()
    const onReady = vi.fn()
    await runLocalViewTransition({
      type: 'liquid-split',
      update,
      onReady
    })

    expect(update).toHaveBeenCalledTimes(1)
    expect(onReady).not.toHaveBeenCalled()
    expect(document.documentElement.hasAttribute('data-transition-type')).toBe(false)
    expect(document.documentElement.hasAttribute('data-vt-scope')).toBe(false)
  })

  it('skips startViewTransition when prefers-reduced-motion is reduce', async () => {
    docAny.startViewTransition = vi.fn()
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))

    expect(canUseViewTransition()).toBe(false)
    const update = vi.fn()
    await runLocalViewTransition({ type: 'liquid-split', update })

    expect(docAny.startViewTransition).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('sets dataset attributes during local VT, invokes onReady, and cleans up after finished', async () => {
    let resolveReady!: () => void
    let resolveFinished!: () => void

    docAny.startViewTransition = vi.fn((cb: () => Promise<void> | void) => {
      const updateDone = Promise.resolve(cb())
      return {
        ready: new Promise<void>((r) => { resolveReady = r }),
        updateCallbackDone: updateDone,
        finished: new Promise<void>((r) => { resolveFinished = r }),
        skipTransition: vi.fn()
      }
    })

    const update = vi.fn()
    const onReady = vi.fn()
    const onFinish = vi.fn()

    await runLocalViewTransition({
      type: 'liquid-split',
      dataset: { tabDirection: 'forward' },
      update,
      onReady,
      onFinish
    })

    expect(docAny.startViewTransition).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledTimes(1)
    expect(document.documentElement.dataset.transitionType).toBe('liquid-split')
    expect(document.documentElement.dataset.vtScope).toBe('local')
    expect(document.documentElement.dataset.tabDirection).toBe('forward')

    resolveReady()
    await Promise.resolve()
    await Promise.resolve()
    expect(onReady).toHaveBeenCalledTimes(1)

    resolveFinished()
    await Promise.resolve()
    await Promise.resolve()
    expect(onFinish).toHaveBeenCalledTimes(1)
    expect(document.documentElement.hasAttribute('data-transition-type')).toBe(false)
    expect(document.documentElement.hasAttribute('data-vt-scope')).toBe(false)
    expect(document.documentElement.hasAttribute('data-tab-direction')).toBe(false)
  })

  it('calls skipTransition on the active local VT when interrupted by a consecutive call', async () => {
    const skipFirst = vi.fn()
    let finishFirst!: () => void
    let finishSecond!: () => void

    let callIndex = 0
    docAny.startViewTransition = vi.fn((cb: () => Promise<void> | void) => {
      callIndex++
      const idx = callIndex
      const updateDone = Promise.resolve(cb())
      return {
        ready: Promise.resolve(),
        updateCallbackDone: updateDone,
        finished: new Promise<void>((r) => {
          if (idx === 1) finishFirst = r
          else finishSecond = r
        }),
        skipTransition: idx === 1 ? skipFirst : vi.fn()
      }
    })

    await runLocalViewTransition({ type: 'liquid-split', update: vi.fn() })
    await runLocalViewTransition({ type: 'liquid-split', update: vi.fn() })

    expect(skipFirst).toHaveBeenCalledTimes(1)

    // Resolving first VT late must not clear the second VT's attributes
    finishFirst()
    await Promise.resolve()
    await Promise.resolve()
    expect(document.documentElement.dataset.transitionType).toBe('liquid-split')

    finishSecond()
    await Promise.resolve()
    await Promise.resolve()
    expect(document.documentElement.hasAttribute('data-transition-type')).toBe(false)
  })

  it('does not start a local VT when an external transition is already active', async () => {
    docAny.startViewTransition = vi.fn()
    document.documentElement.dataset.transitionType = 'user-profile'

    const update = vi.fn()
    await runLocalViewTransition({ type: 'liquid-expand', update })

    expect(docAny.startViewTransition).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledTimes(1)
    expect(document.documentElement.dataset.transitionType).toBe('user-profile')
  })

  it('clamps duration in animateVtPseudo and formats DOMRect via rectFrame', () => {
    const animateSpy = vi.fn().mockReturnValue({} as Animation)
    document.documentElement.animate = animateSpy

    animateVtPseudo('::view-transition-group(event-tab-pill)', [{ opacity: 0 }, { opacity: 1 }], {
      duration: 90
    })

    expect(animateSpy).toHaveBeenCalledWith(
      [{ opacity: 0 }, { opacity: 1 }],
      expect.objectContaining({
        duration: 200,
        pseudoElement: '::view-transition-group(event-tab-pill)',
        fill: 'both'
      })
    )

    const rect = { left: 10, top: 20, width: 100, height: 32 } as DOMRect
    expect(rectFrame(rect, { borderRadius: '8px' })).toEqual({
      transform: 'translate(10px, 20px)',
      width: '100px',
      height: '32px',
      borderRadius: '8px'
    })
  })

  it('builds 4-keyframe liquidDragFrames for rightward and leftward drags with lead-edge-first and overshoot', () => {
    const leftTab = { left: 100, top: 50, width: 80, height: 2 } as DOMRect
    const rightTab = { left: 300, top: 50, width: 100, height: 2 } as DOMRect

    const forward = liquidDragFrames(leftTab, rightTab)
    expect(forward).toHaveLength(4)
    expect(forward.map((f) => f.offset)).toEqual([0, 0.42, 0.82, 1])

    // Frame 0: oldRect + scaleY(1), segment easing EASE_LIQUID_LEAD
    expect(forward[0]).toEqual({
      offset: 0,
      transform: 'translate(100px, 50px) scaleY(1)',
      width: '80px',
      height: '2px',
      easing: 'cubic-bezier(0.2, 0.9, 0.1, 1)'
    })

    // Frame 1 (0.42): trailing edge advances 18% (100 + 200*0.18 = 136), lead edge reaches R1=400 -> width 264, scaleY(1.5)
    expect(forward[1]).toEqual({
      offset: 0.42,
      transform: 'translate(136px, 50px) scaleY(1.5)',
      width: '264px',
      height: '2px',
      easing: 'cubic-bezier(0.65, 0, 0.35, 1)'
    })

    // Frame 2 (0.82): 2px symmetric overshoot (L1-2 = 298, W1+4 = 104), scaleY(1.1)
    expect(forward[2]).toEqual({
      offset: 0.82,
      transform: 'translate(298px, 50px) scaleY(1.1)',
      width: '104px',
      height: '2px',
      easing: 'cubic-bezier(0.23, 1, 0.32, 1)'
    })

    // Frame 3 (1.0): settled newRect, scaleY(1)
    expect(forward[3]).toEqual({
      offset: 1,
      transform: 'translate(300px, 50px) scaleY(1)',
      width: '100px',
      height: '2px'
    })

    // Leftward drag is symmetric: left edge leads to L1=100, right edge trails to 400 + (180-400)*0.18 = 360.4 -> width 260.4
    const backward = liquidDragFrames(rightTab, leftTab)
    expect(backward).toHaveLength(4)
    expect(backward[1]).toMatchObject({
      offset: 0.42,
      transform: 'translate(100px, 50px) scaleY(1.5)',
      width: '260.4px'
    })
    expect(backward[2]).toMatchObject({
      offset: 0.82,
      transform: 'translate(98px, 50px) scaleY(1.1)',
      width: '84px'
    })
    expect(backward[3]).toMatchObject({
      offset: 1,
      transform: 'translate(100px, 50px) scaleY(1)',
      width: '80px'
    })
  })

  it('elongates trailing lag in liquidDragFrames based on crossedCount and respects baseOrigin', () => {
    const oldRect = { left: 120, top: 60, width: 80, height: 2 } as DOMRect
    const newRect = { left: 320, top: 60, width: 100, height: 2 } as DOMRect

    // crossedCount = 4 -> trailRatio = 0.18 - 0.02 * 3 = 0.12 -> L = 120 + 200*0.12 = 144, W = 420 - 144 = 276
    const cross4 = liquidDragFrames(oldRect, newRect, { crossedCount: 4 })
    expect(cross4[1]).toMatchObject({
      transform: 'translate(144px, 60px) scaleY(1.5)',
      width: '276px'
    })

    // crossedCount = 10 -> clamped at 0.08 -> L = 120 + 200*0.08 = 136, W = 420 - 136 = 284
    const cross10 = liquidDragFrames(oldRect, newRect, { crossedCount: 10 })
    expect(cross10[1]).toMatchObject({
      transform: 'translate(136px, 60px) scaleY(1.5)',
      width: '284px'
    })

    // baseOrigin shifts coordinates relative to container
    const relative = liquidDragFrames(oldRect, newRect, { baseOrigin: { left: 20, top: 10 } })
    expect(relative[0]).toMatchObject({ transform: 'translate(100px, 50px) scaleY(1)' })
    expect(relative[3]).toMatchObject({ transform: 'translate(300px, 50px) scaleY(1)' })
  })

  it.each<LocalTransitionType>([
    'liquid-split',
    'liquid-merge',
    'image-zoom',
    'liquid-modal-open',
    'liquid-modal-close'
  ])(
    'supports new LocalTransitionType %s in runLocalViewTransition dataset lifecycle',
    async (transitionType) => {
      let resolveFinished!: () => void
      docAny.startViewTransition = vi.fn((cb: () => Promise<void> | void) => {
        const updateDone = Promise.resolve(cb())
        return {
          ready: Promise.resolve(),
          updateCallbackDone: updateDone,
          finished: new Promise<void>((r) => {
            resolveFinished = r
          }),
          skipTransition: vi.fn()
        }
      })

      await runLocalViewTransition({ type: transitionType, update: vi.fn() })
      expect(document.documentElement.dataset.transitionType).toBe(transitionType)
      expect(document.documentElement.dataset.vtScope).toBe('local')

      resolveFinished()
      await Promise.resolve()
      await Promise.resolve()
      expect(document.documentElement.hasAttribute('data-transition-type')).toBe(false)
      expect(document.documentElement.hasAttribute('data-vt-scope')).toBe(false)
    }
  )

  it('skipActiveLocalViewTransition cancels active local VT and cleans dataset attributes', async () => {
    const skipSpy = vi.fn()
    docAny.startViewTransition = vi.fn((cb: () => Promise<void> | void) => {
      const updateDone = Promise.resolve(cb())
      return {
        ready: new Promise<void>(() => {}),
        updateCallbackDone: updateDone,
        finished: new Promise<void>(() => {}),
        skipTransition: skipSpy
      }
    })

    await runLocalViewTransition({
      type: 'liquid-split',
      dataset: { tabDirection: 'forward' },
      update: vi.fn()
    })
    expect(document.documentElement.dataset.vtScope).toBe('local')

    skipActiveLocalViewTransition()
    expect(skipSpy).toHaveBeenCalledTimes(1)
    expect(document.documentElement.hasAttribute('data-transition-type')).toBe(false)
    expect(document.documentElement.hasAttribute('data-vt-scope')).toBe(false)
    expect(document.documentElement.hasAttribute('data-tab-direction')).toBe(false)
  })

  it('uses compact peakScaleY=1.06 for tall capsule pills by default and tracks global epoch across external skips', () => {
    const oldPill = { left: 40, top: 20, width: 120, height: 34 } as DOMRect
    const newPill = { left: 164, top: 20, width: 120, height: 34 } as DOMRect
    const capsuleFrames = liquidDragFrames(oldPill, newPill)
    expect(capsuleFrames[1]!.transform).toContain('scaleY(1.06)')

    const skipExternal = vi.fn()
    const e1 = claimGlobalVtEpoch()
    registerExternalLocalVtSkip(skipExternal)
    document.documentElement.dataset.vtScope = 'local'
    document.documentElement.dataset.transitionType = 'user-profile'
    document.documentElement.dataset.profilePhase = 'open'

    skipActiveLocalViewTransition()
    expect(skipExternal).toHaveBeenCalledTimes(1)
    expect(getGlobalVtEpoch()).toBeGreaterThan(e1)
    expect(document.documentElement.hasAttribute('data-profile-phase')).toBe(false)
    expect(document.documentElement.hasAttribute('data-vt-scope')).toBe(false)
  })

  it('does not bump globalVtEpoch when skipActiveLocalViewTransition is called during an active root VT', () => {
    const e0 = claimGlobalVtEpoch()
    document.documentElement.dataset.transitionType = 'shared'
    delete document.documentElement.dataset.vtScope
    registerExternalLocalVtSkip(null)

    skipActiveLocalViewTransition()
    expect(getGlobalVtEpoch()).toBe(e0)
    expect(document.documentElement.dataset.transitionType).toBe('shared')
    delete document.documentElement.dataset.transitionType
  })

  it('never uses a descendant space before ::view-transition-* in any production .vue or .css file', () => {
    const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
    const badSelectors: string[] = []

    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (entry.name === '__tests__' || entry.name === 'node_modules') continue
          walk(full)
        } else if (/\.(vue|css)$/.test(entry.name)) {
          const lines = fs.readFileSync(full, 'utf-8').split(/\r?\n/)
          lines.forEach((line, idx) => {
            if (/^\s*(?:\*|\/\*)/.test(line)) return
            if (/[^\s,{]\s+::view-transition-/.test(line)) {
              badSelectors.push(`${path.relative(srcRoot, full)}:${idx + 1}: ${line.trim()}`)
            }
          })
        }
      }
    }

    walk(srcRoot)
    expect(badSelectors).toEqual([])
  })
})
