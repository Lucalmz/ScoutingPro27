import { beforeEach } from 'vitest'

beforeEach(async () => {
  const { resetSyncNamespaceConfig } = await import('prometheus-sync/sync/namespaceConfig')
  const { resetSyncHostAdapters } = await import('prometheus-sync/sync/adapters')
  resetSyncNamespaceConfig()
  resetSyncHostAdapters()
  const { installScoutingSyncRuntime } = await import('@/services/scoutingSync/adapters')
  installScoutingSyncRuntime()
})
