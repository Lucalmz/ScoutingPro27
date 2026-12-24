import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  // Why: @vitejs/plugin-vue defaults to includeAbsolute: true when no devServer is present,
  // turning public/ asset strings like /logo_transparent.png into ES imports whose file:/// URL
  // lacks a Windows drive letter and crashes Vitest 5's VitestModuleEvaluator.createRequire.
  plugins: [vue({ template: { transformAssetUrls: { includeAbsolute: false } } }) as any],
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
