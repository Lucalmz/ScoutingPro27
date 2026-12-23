import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ref, nextTick, effectScope } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { scanSource } from './helpers/motionDurationScanner'
import { createLiquidPopoverMotion, type LiquidPopoverAnchor } from '@/utils/motion'
import { useTween } from '@/composables/useTween'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_ROOT = path.resolve(__dirname, '..')

function collectSourceFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      results.push(...collectSourceFiles(full))
    } else if (entry.isFile()) {
      if (/\.(test|spec)\./.test(entry.name)) continue
      if (/\.(css|vue|ts)$/.test(entry.name)) {
        results.push(full)
      }
    }
  }
  return results
}

describe('Motion duration floor (>= 200ms)', () => {
  describe('scanner fixture cases', () => {
    it('flags CSS transition duration below 200ms', () => {
      const res = scanSource('.btn { transition: opacity 150ms ease; }', 'fixture.css')
      expect(res).toHaveLength(1)
      expect(res[0].line).toBe(1)
    })

    it('allows delay below 200ms when duration is >= 200ms', () => {
      const res = scanSource('.btn { transition: opacity 200ms ease 60ms; }', 'fixture.css')
      expect(res).toHaveLength(0)

      const varDelay = scanSource('.btn { animation: fade var(--motion-duration-normal) var(--motion-ease-out) 40ms both; }', 'fixture.css')
      expect(varDelay).toHaveLength(0)

      const varEaseShortDur = scanSource('.btn { transition: opacity var(--motion-ease-out) 150ms; }', 'fixture.css')
      expect(varEaseShortDur).toHaveLength(1)
    })

    it('flags multi-layer transition if any layer has duration < 200ms', () => {
      const res = scanSource('.btn { transition: opacity 300ms ease, transform 80ms linear; }', 'fixture.css')
      expect(res).toHaveLength(1)
      expect(res[0].reason).toContain('80ms')
    })

    it('exempts durations inside @media (prefers-reduced-motion: reduce)', () => {
      const css = `
        @media (prefers-reduced-motion: reduce) {
          *, *::before {
            animation-duration: 0.01ms !important;
            transition-duration: 0.01ms !important;
          }
          .po-dialog { transition-duration: 100ms; }
        }
      `
      expect(scanSource(css, 'fixture.css')).toHaveLength(0)
    })

    it('flags custom --motion-* duration below 200ms while allowing stagger/delay tokens', () => {
      const bad = scanSource(':root { --motion-duration-fast: 160ms; }', 'fixture.css')
      expect(bad).toHaveLength(1)

      const good = scanSource(':root { --motion-page-stagger: 60ms; --motion-delay-step: 40ms; }', 'fixture.css')
      expect(good).toHaveLength(0)
    })

    it('recognizes --motion-liquid-* duration vars when paired with <200ms delay and flags short definitions', () => {
      const validWithDelay = scanSource(
        '.curtain { animation: reveal var(--motion-liquid-tab) var(--motion-ease-bloom) 60ms both; }',
        'fixture.css'
      )
      expect(validWithDelay).toHaveLength(0)

      const shortSheet = scanSource(':root { --motion-liquid-sheet: 120ms; }', 'fixture.css')
      expect(shortSheet).toHaveLength(1)
    })

    it('flags motion-v JS duration below 0.2s and allows motion-exempt annotations', () => {
      const vueBad = `
        <template>
          <motion.div :transition="{ duration: 0.18 }" />
        </template>
        <script setup lang="ts">
        import { motion } from 'motion-v'
        </script>
      `
      expect(scanSource(vueBad, 'Fixture.vue')).toHaveLength(1)

      const vueExempt = `
        <template>
          <!-- motion-exempt: covered by VT pseudo -->
          <motion.div :transition="{ duration: 0 }" />
        </template>
        <script setup lang="ts">
        import { motion } from 'motion-v'
        </script>
      `
      expect(scanSource(vueExempt, 'Fixture.vue')).toHaveLength(0)

      const cssExempt = `
        .orb {
          /* motion-exempt: realtime audio level follow */
          transition: transform 80ms linear;
        }
      `
      expect(scanSource(cssExempt, 'fixture.css')).toHaveLength(0)
    })
  })

  it('enforces >= 200ms across all production files in frontend/src', () => {
    const files = collectSourceFiles(SRC_ROOT)
    expect(files.length).toBeGreaterThan(50)

    const allViolations = files.flatMap((file) => {
      const content = fs.readFileSync(file, 'utf-8')
      const rel = path.relative(SRC_ROOT, file).replace(/\\/g, '/')
      return scanSource(content, rel)
    })

    const formatted = allViolations.map((v) => `${v.file}:${v.line}: ${v.source} (${v.reason})`).join('\n')
    expect(allViolations, formatted).toEqual([])
  })

  it('builds zero-blur liquid droplet popover presets with >= 0.2s durations across all anchors', () => {
    const anchors: LiquidPopoverAnchor[] = [
      'top-left',
      'top-right',
      'top-center',
      'bottom-left',
      'bottom-right',
      'bottom-center'
    ]
    for (const anchor of anchors) {
      const preset = createLiquidPopoverMotion(anchor)
      expect(preset.transition.duration).toBeGreaterThanOrEqual(0.2)
      expect(preset.exit.transition.duration).toBeGreaterThanOrEqual(0.2)
      expect(JSON.stringify(preset)).not.toContain('blur')
      expect('filter' in preset.initial).toBe(false)
      expect('filter' in preset.animate).toBe(false)
      expect('filter' in preset.exit).toBe(false)
    }
  })

  it('batches concurrent useTween updates into a single shared requestAnimationFrame loop', async () => {
    const origRaf = globalThis.requestAnimationFrame
    const callbacks: FrameRequestCallback[] = []
    const rafSpy = vi.fn((cb: FrameRequestCallback) => {
      callbacks.push(cb)
      return callbacks.length
    })
    vi.stubGlobal('requestAnimationFrame', rafSpy)
    const scope = effectScope()
    try {
      const a = ref(0)
      const b = ref(0)
      const c = ref(0)
      const tA = scope.run(() => useTween(a, 360))!
      const tB = scope.run(() => useTween(b, 360))!
      const tC = scope.run(() => useTween(c, 360))!

      a.value = 10
      b.value = 25
      c.value = 0.01 // < 0.05 snaps immediately without scheduling
      await nextTick()

      expect(rafSpy).toHaveBeenCalledTimes(1)
      expect(tC.value).toBe(0.01)

      const firstCb = callbacks.shift()!
      firstCb(performance.now() + 400)
      expect(tA.value).toBe(10)
      expect(tB.value).toBe(25)
    } finally {
      scope.stop()
      vi.stubGlobal('requestAnimationFrame', origRaf)
    }
  })
})
