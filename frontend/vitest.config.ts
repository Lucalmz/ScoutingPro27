import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [vue() as any],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
    dedupe: ['mqtt', 'tinybase'],
  },
  test: {
    environment: 'happy-dom',
    setupFiles: ['./src/__tests__/vitest.setup.ts'],
    exclude: ['node_modules', 'e2e/**', 'generators/**'],
    isolate: true,
    testTimeout: 15000,
    server: {
      deps: {
        inline: ['prometheus-sync']
      }
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: ['src/**/*.{ts,vue}'],
      exclude: ['src/__tests__/**', 'src/main.ts', 'src/types/**'],
      thresholds: {
        statements: 77,
        lines: 77
      }
    }
  },
})
