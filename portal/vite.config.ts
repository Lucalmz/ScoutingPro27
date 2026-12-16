import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const portalSrcDir = fileURLToPath(new URL('./src', import.meta.url));
const frontendSrcDir = path.resolve(portalSrcDir, '../../frontend/src');
const sharedDir = path.resolve(portalSrcDir, '../../shared');
const portalTsconfigPath = path.resolve(portalSrcDir, '../tsconfig.json');

const SHIM_REDIRECTS = new Map<string, string>([
  ['@/i18n', path.join(portalSrcDir, 'adapters/i18nShim.ts')],
  ['@/services/api', path.join(portalSrcDir, 'adapters/apiShim.ts')],
  ['@/utils/identityStore', path.join(portalSrcDir, 'adapters/identityStoreShim.ts')],
  ['@/services/scoutingSync', path.join(portalSrcDir, 'adapters/scoutingSyncShim.ts')],
  ['prometheus-sync/utils/crypto', path.join(portalSrcDir, 'adapters/prometheusCryptoShim.ts')],
  ['prometheus-sync/crdt', path.join(portalSrcDir, 'adapters/prometheusCrdtShim.ts')],
  ['prometheus-sync/sync/protocol', path.join(portalSrcDir, 'adapters/prometheusProtocolShim.ts')],
  ['tinybase', path.join(portalSrcDir, 'adapters/tinybaseShim.ts')],
]);

function normalizeForCompare(p: string): string {
  const clean = p.split('?')[0]?.split(path.sep).join('/') ?? '';
  return process.platform === 'win32' ? clean.toLowerCase() : clean;
}

const normalizedFrontendSrc = normalizeForCompare(frontendSrcDir);
const portalPackageImporter = path.join(portalSrcDir, 'main.tsx');

function resolveTsFileCandidate(baseAbsPath: string): string | null {
  const exts = ['', '.ts', '.tsx', '.mts', '.js', '.json'];
  for (const ext of exts) {
    const candidate = baseAbsPath + ext;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  const indexExts = ['/index.ts', '/index.tsx', '/index.js'];
  for (const ext of indexExts) {
    const candidate = baseAbsPath + ext;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

/**
 * Resolves `@/...`, `@sp27/...`, `@shared/...`, and explicit shim redirects contextually
 * so `frontend/src/*` files resolve `@/` to `frontend/src/*` instead of `portal/src/*`,
 * while `portal/src/*` resolves `@/` to `portal/src/*`.
 */
function sp27ContextualAliasPlugin(): Plugin {
  return {
    name: 'sp27-contextual-alias',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      const shimTarget = SHIM_REDIRECTS.get(source);
      if (shimTarget) {
        return shimTarget;
      }

      if (source.startsWith('@sp27/')) {
        const direct = resolveTsFileCandidate(path.join(frontendSrcDir, source.slice(6)));
        if (direct) return direct;
        return await this.resolve(path.join(frontendSrcDir, source.slice(6)), importer, {
          ...options,
          skipSelf: true,
        });
      }

      if (source.startsWith('@shared/')) {
        const direct = resolveTsFileCandidate(path.join(sharedDir, source.slice(8)));
        if (direct) return direct;
        return await this.resolve(path.join(sharedDir, source.slice(8)), importer, {
          ...options,
          skipSelf: true,
        });
      }

      if (source.startsWith('@/')) {
        const cleanImporter = importer ? normalizeForCompare(importer) : '';
        const baseDir = cleanImporter.startsWith(normalizedFrontendSrc)
          ? frontendSrcDir
          : portalSrcDir;
        const rewritten = path.join(baseDir, source.slice(2));
        const direct = resolveTsFileCandidate(rewritten);
        if (direct) return direct;
        return await this.resolve(rewritten, importer, { ...options, skipSelf: true });
      }

      const cleanImporter = importer ? normalizeForCompare(importer) : '';
      if (
        cleanImporter.startsWith(normalizedFrontendSrc) &&
        !source.startsWith('.') &&
        !path.isAbsolute(source) &&
        !source.startsWith('\0')
      ) {
        return await this.resolve(source, portalPackageImporter, {
          ...options,
          skipSelf: true,
        });
      }

      return null;
    },
  };
}

export default defineConfig({
  base: './',
  tsconfig: portalTsconfigPath,
  plugins: [sp27ContextualAliasPlugin(), react(), tailwindcss()],
  worker: {
    format: 'es',
    plugins: () => [sp27ContextualAliasPlugin()],
  },
  server: {
    fs: {
      allow: ['..'],
    },
  },
  resolve: {
    alias: {
      '@sp27': frontendSrcDir,
      '@shared': sharedDir,
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('/three/') || id.includes('\\three\\')) {
              return 'vendor-three';
            }
            if (id.includes('/react/') || id.includes('\\react\\') || id.includes('/react-dom/') || id.includes('\\react-dom\\')) {
              return 'vendor-react';
            }
          }
          return undefined;
        },
      },
    },
  },
});
