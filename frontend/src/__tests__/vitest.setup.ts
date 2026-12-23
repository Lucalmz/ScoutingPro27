import { beforeEach } from 'vitest'
import { config } from '@vue/test-utils'
import { MotionGlobalConfig } from 'motion-v'
import { vLiquidBloom } from '@/directives/liquidBloom'
import { clearLiquidOrigin } from '@/utils/liquidOrigin'

// Ensure motion-v components settle synchronously in happy-dom without lingering timers/rAF loops
MotionGlobalConfig.skipAnimations = true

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
