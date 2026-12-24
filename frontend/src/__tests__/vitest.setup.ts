import { beforeEach } from 'vitest'
import { config } from '@vue/test-utils'
import { MotionGlobalConfig } from 'motion-v'
import { vLiquidBloom } from '@/directives/liquidBloom'
import { clearLiquidOrigin } from '@/utils/liquidOrigin'

// Ensure motion-v components settle synchronously in happy-dom without lingering timers/rAF loops
MotionGlobalConfig.skipAnimations = true

// Why: Happy DOM 21 has two WAAPI quirks:
// 1. It eagerly creates `this.finished` inside Animation's constructor, unlike Chromium which
//    allocates it lazily, causing spurious unhandled AbortError rejections when `anim.cancel()`
//    is called without awaiting `.finished`.
// 2. EventTarget calls property listeners (`onfinish`) without binding `this` to the Animation
//    instance, breaking motion-dom 15's `onNativeFinish()` (`this.tracks`).
if (typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function') {
  const origAnimate = Element.prototype.animate
  Element.prototype.animate = function (this: Element, ...args: Parameters<Element['animate']>) {
    const anim = origAnimate.apply(this, args)
    anim?.finished?.catch(() => {})
    if (anim && typeof anim === 'object') {
      let rawOnFinish = anim.onfinish
      Object.defineProperty(anim, 'onfinish', {
        configurable: true,
        get: () => rawOnFinish,
        set: (fn) => {
          rawOnFinish = typeof fn === 'function' ? fn.bind(anim) : fn
          const protoDesc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(anim), 'onfinish')
          protoDesc?.set?.call(anim, rawOnFinish)
        }
      })
    }
    return anim
  }
}

// Globally register v-liquid-bloom so component tests mounting modals resolve the directive cleanly
config.global.directives = {
  ...config.global.directives,
  'liquid-bloom': vLiquidBloom
}

beforeEach(async () => {
  clearLiquidOrigin()
  const { resetSyncNamespaceConfig } = await import('prometheus-sync/sync/namespaceConfig')
  const { resetSyncHostAdapters } = await import('prometheus-sync/sync/adapters')
  resetSyncNamespaceConfig()
  resetSyncHostAdapters()
  const { installScoutingSyncRuntime } = await import('@/services/scoutingSync/adapters')
  installScoutingSyncRuntime()
})
