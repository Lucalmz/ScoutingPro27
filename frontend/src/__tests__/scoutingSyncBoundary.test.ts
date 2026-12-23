import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { configureSyncNamespace, getSyncNamespaceConfig } from 'prometheus-sync/sync/namespaceConfig'
import { getSyncHostAdapters } from 'prometheus-sync/sync/adapters'
import {
  SCOUTING_BLOCKED_SIGNALING_TYPES,
  SCOUTING_NAMESPACE_CONFIG,
  SCOUTING_SILENT_LOG_MESSAGE_TYPES
} from '@/services/scoutingSync/adapters'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const srcRoot = path.resolve(__dirname, '..')

function collectFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...collectFiles(full))
    } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.vue'))) {
      out.push(full)
    }
  }
  return out
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
}

describe('ScoutingSync Adapter Boundary & Kernel Retirement Guard', () => {
  it('installs ScoutingPro27 namespace and adapter hooks onto prometheus-sync', () => {
    expect(getSyncNamespaceConfig().namespace).toBe(SCOUTING_NAMESPACE_CONFIG.namespace)
    expect(getSyncHostAdapters().webrtc.blockedSignalingTypes).toEqual(SCOUTING_BLOCKED_SIGNALING_TYPES)
    expect(getSyncHostAdapters().webrtc.silentLogMessageTypes).toEqual(SCOUTING_SILENT_LOG_MESSAGE_TYPES)
    configureSyncNamespace('custom-test-ns')
    expect(getSyncNamespaceConfig().namespace).toBe('custom-test-ns')
  })

  it('guarantees zero residual legacy kernel directories/files or local kernel imports in ScoutingPro27', () => {
    const retiredDirs = [
      'services/sync',
      'services/webrtc',
      'services/crdt',
      'services/clock'
    ]
    for (const dir of retiredDirs) {
      expect(fs.existsSync(path.join(srcRoot, dir)), `${dir} must be retired`).toBe(false)
    }

    const retiredFiles = [
      'services/webrtc.ts',
      'services/dataChannelSender.ts',
      'utils/crypto.ts',
      'utils/logger.ts',
      'utils/json.ts'
    ]
    for (const file of retiredFiles) {
      expect(fs.existsSync(path.join(srcRoot, file)), `${file} must be retired`).toBe(false)
    }

    const legacyImportPatterns = [
      /from\s+['"]@\/services\/(sync|webrtc|crdt|clock|dataChannelSender)\b/,
      /from\s+['"]@\/utils\/(crypto|logger|json)\b/,
      /from\s+['"]\.\.?\/services\/(sync|webrtc|crdt|clock|dataChannelSender)\b/,
      /from\s+['"]\.\.?\/utils\/(crypto|logger|json)\b/
    ]

    for (const file of collectFiles(srcRoot)) {
      const rel = path.relative(srcRoot, file).replace(/\\/g, '/')
      if (rel === '__tests__/scoutingSyncBoundary.test.ts') continue
      const raw = fs.readFileSync(file, 'utf8')
      for (const pat of legacyImportPatterns) {
        expect(raw, `${rel} must import from prometheus-sync instead of ${pat}`).not.toMatch(pat)
      }
    }

    const scoutingBarrel = stripComments(
      fs.readFileSync(path.join(srcRoot, 'services/scoutingSync/index.ts'), 'utf8')
    )
    expect(scoutingBarrel).not.toMatch(/['"]\.\/adapters['"]/)
    expect(scoutingBarrel).not.toMatch(/['"]\.\/useScoutingSyncBindings['"]/)
  })
})
