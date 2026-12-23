import { describe, expect, it } from 'vitest'
import {
  POPOVER_DROP,
  POPOVER_RISE,
  createLiquidPopoverMotion,
  type LiquidPopoverAnchor
} from '@/utils/motion'

const ALL_ANCHORS: LiquidPopoverAnchor[] = [
  'top-left',
  'top-right',
  'top-center',
  'bottom-left',
  'bottom-right',
  'bottom-center'
]

const CLIP_INSET_RE = /^inset\((-?\d+)% (-?\d+)% (-?\d+)% (-?\d+)% round (\d+)px\)$/

function parseClip(clipPath: string): { insets: [number, number, number, number]; radiusPx: number } {
  const match = clipPath.match(CLIP_INSET_RE)
  expect(match, `Invalid clipPath format: ${clipPath}`).not.toBeNull()
  return {
    insets: [Number(match![1]), Number(match![2]), Number(match![3]), Number(match![4])],
    radiusPx: Number(match![5])
  }
}

describe('createLiquidPopoverMotion', () => {
  it('uses uniform scale >= 0.9, 14px smooth seed radius, negative open insets, and >= 200ms durations across all anchors', () => {
    for (const anchor of ALL_ANCHORS) {
      const preset = createLiquidPopoverMotion(anchor)

      for (const state of [preset.initial, preset.animate, preset.exit]) {
        expect('scaleX' in state).toBe(false)
        expect('scaleY' in state).toBe(false)
        expect(typeof state.scale).toBe('number')
        expect(state.scale).toBeGreaterThanOrEqual(0.9)
        expect(state.clipPath).toMatch(CLIP_INSET_RE)
      }

      const openClip = parseClip(preset.animate.clipPath)
      for (const insetVal of openClip.insets) {
        expect(insetVal).toBeLessThanOrEqual(0)
      }

      const initClip = parseClip(preset.initial.clipPath)
      const exitClip = parseClip(preset.exit.clipPath)
      expect(initClip.radiusPx).toBe(14)
      expect(exitClip.radiusPx).toBe(14)

      const [initTop, , initBottom] = initClip.insets
      const [exitTop, , exitBottom] = exitClip.insets
      if (anchor.startsWith('top-')) {
        expect(initTop).toBe(0)
        expect(initBottom).toBeGreaterThan(50)
        expect(exitTop).toBe(0)
        expect(exitBottom).toBeGreaterThan(50)
      } else {
        expect(initBottom).toBe(0)
        expect(initTop).toBeGreaterThan(50)
        expect(exitBottom).toBe(0)
        expect(exitTop).toBeGreaterThan(50)
      }

      expect(preset.transition.duration * 1000).toBeGreaterThanOrEqual(200)
      expect(preset.transition.opacity.duration * 1000).toBeGreaterThanOrEqual(200)
      expect(preset.exit.transition.duration * 1000).toBeGreaterThanOrEqual(200)
      expect(preset.exit.transition.opacity.duration * 1000).toBeGreaterThanOrEqual(200)
    }

    expect(POPOVER_DROP).toEqual(createLiquidPopoverMotion('top-center'))
    expect(POPOVER_RISE).toEqual(createLiquidPopoverMotion('bottom-center'))
  })
})
