import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

const portalSrcDir = fileURLToPath(new URL('./src', import.meta.url));
const portalCloudflareDir = path.resolve(portalSrcDir, '../cloudflare');
const portalDemoDir = path.join(portalSrcDir, 'demo');
const frontendSrcDir = path.resolve(portalSrcDir, '../../frontend/src');
const frontendPublicDir = path.resolve(portalSrcDir, '../../frontend/public');
const sharedDir = path.resolve(portalSrcDir, '../../shared');
const portalTsconfigPath = path.resolve(portalSrcDir, '../tsconfig.json');

const posixPath = (p: string) => p.split(path.sep).join('/');

const SHIM_REDIRECTS = new Map<string, string>(
  [
    ['@/services/api', path.join(portalDemoDir, 'providers/demoApiProvider.ts')],
    ['@/services/photoStorage', path.join(portalDemoDir, 'providers/demoPhotoStorage.ts')],
    ['@/utils/identityStore', path.join(portalSrcDir, 'adapters/identityStoreShim.ts')],
    ['@/services/scoutingSync', path.join(portalSrcDir, 'adapters/scoutingSyncShim.ts')],
    ['@/services/scoutingSync/adapters', path.join(portalDemoDir, 'shims/demoSyncAdapters.ts')],
    ['@/services/scoutingSync/photoChannelPlugin', path.join(portalDemoDir, 'shims/demoPhotoChannelShim.ts')],
    ['@/services/scoutingSync/useScoutingSyncBindings', path.join(portalDemoDir, 'shims/demoWebRtcBridge.ts')],
    ['@/views/useEventWebRtcBridge', path.join(portalDemoDir, 'shims/demoWebRtcBridge.ts')],
    ['@/utils/pwaUpdater', path.join(portalDemoDir, 'shims/demoPwaUpdater.ts')],
    ['@/stores/ai', path.join(portalDemoDir, 'shims/demoAiStore.ts')],
    ['prometheus-sync/utils/crypto', path.join(portalSrcDir, 'adapters/prometheusCryptoShim.ts')],
    ['prometheus-sync/crdt', path.join(portalDemoDir, 'shims/prometheusCrdtDemoShim.ts')],
    ['prometheus-sync/clock', path.join(portalDemoDir, 'shims/prometheusClockDemoShim.ts')],
    ['prometheus-sync/webrtc', path.join(portalDemoDir, 'shims/prometheusWebRtcDemoShim.ts')],
    ['prometheus-sync/webrtc/connectivity', path.join(portalDemoDir, 'shims/prometheusWebRtcDemoShim.ts')],
    ['prometheus-sync/webrtc/epochStore', path.join(portalDemoDir, 'shims/prometheusWebRtcDemoShim.ts')],
    ['prometheus-sync/sync/adapters', path.join(portalDemoDir, 'shims/prometheusProtocolDemoShim.ts')],
    ['prometheus-sync/sync/namespaceConfig', path.join(portalDemoDir, 'shims/prometheusProtocolDemoShim.ts')],
    ['prometheus-sync/sync/protocol', path.join(portalSrcDir, 'adapters/prometheusProtocolShim.ts')],
    ['prometheus-sync/sync/useSyncRoomRuntime', path.join(portalDemoDir, 'shims/prometheusWebRtcDemoShim.ts')],
    ['prometheus-sync/utils/json', path.join(portalDemoDir, 'shims/prometheusUtilsDemoShim.ts')],
    ['prometheus-sync/utils/logger', path.join(portalDemoDir, 'shims/prometheusUtilsDemoShim.ts')],
    ['tinybase', path.join(portalSrcDir, 'adapters/tinybaseShim.ts')],
  ].map(([k, v]) => [k, posixPath(v)]),
);

const FRONTEND_DEMO_OVERRIDES = new Map<string, string>(
  [
    ['services/api', path.join(portalDemoDir, 'providers/demoApiProvider.ts')],
    ['services/photostorage', path.join(portalDemoDir, 'providers/demoPhotoStorage.ts')],
    ['services/scoutingsync', path.join(portalSrcDir, 'adapters/scoutingSyncShim.ts')],
    ['services/scoutingsync/adapters', path.join(portalDemoDir, 'shims/demoSyncAdapters.ts')],
    ['services/scoutingsync/photochannelplugin', path.join(portalDemoDir, 'shims/demoPhotoChannelShim.ts')],
    ['services/scoutingsync/usescoutingsyncbindings', path.join(portalDemoDir, 'shims/demoWebRtcBridge.ts')],
    ['views/useeventwebrtcbridge', path.join(portalDemoDir, 'shims/demoWebRtcBridge.ts')],
    ['utils/identitystore', path.join(portalSrcDir, 'adapters/identityStoreShim.ts')],
    ['utils/pwaupdater', path.join(portalDemoDir, 'shims/demoPwaUpdater.ts')],
    ['stores/ai', path.join(portalDemoDir, 'shims/demoAiStore.ts')],
    ['components/ai/aicopilotworkspace.vue', path.join(portalDemoDir, 'components/DemoAiOverviewWorkspace.vue')],
    ['components/ai/aisettingsmodal.vue', path.join(portalDemoDir, 'components/DemoAiSettingsNoticeModal.vue')],
    ['components/common/connectionstatus.vue', path.join(portalDemoDir, 'components/DemoConnectionBadge.vue')],
    ['components/common/mobilestatuspill.vue', path.join(portalDemoDir, 'components/DemoMobileStatusPill.vue')],
    ['components/common/mobileqrmodal.vue', path.join(portalDemoDir, 'components/DemoQrNoticeModal.vue')],
    ['components/common/offlinesyncmodal.vue', path.join(portalDemoDir, 'components/DemoOfflineSyncNoticeModal.vue')],
    ['components/scouting/eventscoutspanel.vue', path.join(portalDemoDir, 'components/DemoEventManagePanel.vue')],
  ].map(([k, v]) => [k, posixPath(v)]),
);

function normalizeForCompare(p: string): string {
  const clean = (p.split('?')[0] ?? '').split(path.sep).join('/');
  // FRONTEND_DEMO_OVERRIDES is keyed in lowercase, so case-fold on every OS (including Linux CI).
  return clean.toLowerCase();
}

const normalizedFrontendSrc = normalizeForCompare(frontendSrcDir);
const normalizedPortalDemoDir = normalizeForCompare(portalDemoDir);
const portalPackageImporter = path.join(portalSrcDir, 'main.tsx');

function matchFrontendOverride(absPath: string): string | null {
  const norm = normalizeForCompare(absPath);
  if (!norm.startsWith(normalizedFrontendSrc + '/')) return null;
  const rel = norm.slice(normalizedFrontendSrc.length + 1);
  const noExt = rel.replace(/\.(ts|tsx|mts|js|mjs)$/i, '');
  return (
    FRONTEND_DEMO_OVERRIDES.get(rel) ??
    FRONTEND_DEMO_OVERRIDES.get(noExt) ??
    FRONTEND_DEMO_OVERRIDES.get(`${noExt}.vue`) ??
    null
  );
}

function resolveTsFileCandidate(baseAbsPath: string): string | null {
  const exts = ['', '.ts', '.tsx', '.mts', '.vue', '.js', '.json', '.css'];
  for (const ext of exts) {
    const candidate = baseAbsPath + ext;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return posixPath(candidate);
    }
  }
  const indexExts = ['/index.ts', '/index.tsx', '/index.js'];
  for (const ext of indexExts) {
    const candidate = baseAbsPath + ext;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return posixPath(candidate);
    }
  }
  return null;
}

/**
 * Resolves `@/...`, `@sp27/...`, `@shared/...`, relative overrides inside `frontend/src/*`,
 * and explicit sync/demo shim redirects contextually across the React portal and Vue demo entrypoints.
 */
function sp27ContextualAliasPlugin(): Plugin {
  return {
    name: 'sp27-contextual-alias',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (source.startsWith('\0') || source.includes('?vue')) {
        return null;
      }

      const [rawSource, sourceQuery] = source.split('?');
      const sourcePath = rawSource ?? source;

      const shimTarget = SHIM_REDIRECTS.get(sourcePath);
      if (shimTarget) {
        return sourceQuery ? `${shimTarget}?${sourceQuery}` : shimTarget;
      }

      const cleanImporter = importer ? normalizeForCompare(importer) : '';
      const cleanImporterRaw = importer ? (importer.split('?')[0] ?? importer) : '';
      const isFromFrontend = cleanImporter.startsWith(normalizedFrontendSrc);
      const isFromPortalDemo = cleanImporter.startsWith(normalizedPortalDemoDir);

      // Intercept relative imports inside frontend/src/* (e.g. ./api, ./AiCopilotWorkspace.vue, ./useEventWebRtcBridge)
      if (isFromFrontend && sourcePath.startsWith('.')) {
        const absTarget = path.resolve(path.dirname(cleanImporterRaw), sourcePath);
        const override = matchFrontendOverride(absTarget);
        if (override) {
          return sourceQuery ? `${override}?${sourceQuery}` : override;
        }
      }

      if (sourcePath.startsWith('@sp27/')) {
        const sub = sourcePath.slice(6);
        const absTarget = path.join(frontendSrcDir, sub);
        const override = matchFrontendOverride(absTarget);
        if (override) {
          return sourceQuery ? `${override}?${sourceQuery}` : override;
        }
        const direct = resolveTsFileCandidate(absTarget);
        if (direct) return sourceQuery ? `${direct}?${sourceQuery}` : direct;
        return await this.resolve(absTarget, importer, {
          ...options,
          skipSelf: true,
        });
      }

      if (sourcePath.startsWith('@shared/')) {
        const absTarget = path.join(sharedDir, sourcePath.slice(8));
        const direct = resolveTsFileCandidate(absTarget);
        if (direct) return direct;
        return await this.resolve(absTarget, importer, {
          ...options,
          skipSelf: true,
        });
      }

      if (sourcePath.startsWith('@/')) {
        const sub = sourcePath.slice(2);
        if (isFromFrontend || isFromPortalDemo) {
          const frontendTarget = path.join(frontendSrcDir, sub);
          const override = matchFrontendOverride(frontendTarget);
          if (override) {
            return sourceQuery ? `${override}?${sourceQuery}` : override;
          }
          const directFrontend = resolveTsFileCandidate(frontendTarget);
          if (directFrontend) {
            return sourceQuery ? `${directFrontend}?${sourceQuery}` : directFrontend;
          }
        }
        const baseDir = isFromFrontend ? frontendSrcDir : portalSrcDir;
        const rewritten = path.join(baseDir, sub);
        const direct = resolveTsFileCandidate(rewritten);
        if (direct) return sourceQuery ? `${direct}?${sourceQuery}` : direct;
        return await this.resolve(rewritten, importer, { ...options, skipSelf: true });
      }

      if (
        isFromFrontend &&
        !sourcePath.startsWith('.') &&
        !path.isAbsolute(sourcePath)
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

/**
 * Mirrors the Cloudflare Pages `_worker.js` release proxy inside Vite dev server
 * and emits `_worker.js` + `_routes.json` directly into `dist/` on build without
 * polluting shared `../../frontend/public`.
 */
function sp27CloudflareReleasePlugin(): Plugin {
  const workerPath = path.join(portalCloudflareDir, '_worker.js');
  const routesPath = path.join(portalCloudflareDir, '_routes.json');

  return {
    name: 'sp27-cloudflare-release',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url ?? '';
        const pathname = rawUrl.split('?')[0] ?? '';
        if (pathname !== '/api/latest-release' && !pathname.startsWith('/api/download/')) {
          return next();
        }

        try {
          const mtimeMs = fs.statSync(workerPath).mtimeMs;
          const workerMod = (await import(`${pathToFileURL(workerPath).href}?t=${mtimeMs}`)) as {
            default: {
              fetch: (
                request: Request,
                env: { GITHUB_TOKEN?: string },
                ctx: { waitUntil: (promise: Promise<unknown>) => void },
              ) => Promise<Response>;
            };
          };

          const host = req.headers.host ?? '127.0.0.1';
          const requestUrl = `http://${host}${rawUrl}`;
          const webHeaders = new Headers();
          for (const [key, value] of Object.entries(req.headers)) {
            if (typeof value === 'string') {
              webHeaders.set(key, value);
            } else if (Array.isArray(value)) {
              webHeaders.set(key, value.join(', '));
            }
          }

          const webReq = new Request(requestUrl, {
            method: req.method ?? 'GET',
            headers: webHeaders,
          });
          const webRes = await workerMod.default.fetch(
            webReq,
            { GITHUB_TOKEN: process.env.GITHUB_TOKEN },
            { waitUntil() {} },
          );

          res.statusCode = webRes.status;
          webRes.headers.forEach((value, key) => {
            res.setHeader(key, value);
          });

          if ((req.method ?? 'GET').toUpperCase() === 'HEAD') {
            res.end();
            return;
          }
          const bodyBuffer = Buffer.from(await webRes.arrayBuffer());
          res.end(bodyBuffer);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: 'dev_worker_error', message: String(err) }));
        }
      });
    },
    writeBundle(options) {
      const outDir = options.dir ?? path.resolve(portalSrcDir, '../dist');
      fs.mkdirSync(outDir, { recursive: true });
      fs.copyFileSync(workerPath, path.join(outDir, '_worker.js'));
      fs.copyFileSync(routesPath, path.join(outDir, '_routes.json'));
    },
  };
}

export default defineConfig({
  base: './',
  publicDir: frontendPublicDir,
  tsconfig: portalTsconfigPath,
  plugins: [sp27CloudflareReleasePlugin(), sp27ContextualAliasPlugin(), react(), vue(), tailwindcss()],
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
    chunkSizeWarningLimit: 900,
    // Why: Vite 8.4 / Rolldown deprecates build.rollupOptions and output.manualChunks
    // in favor of build.rolldownOptions.output.codeSplitting.groups.
    rolldownOptions: {
      input: {
        main: path.resolve(portalSrcDir, '../index.html'),
        demo: path.resolve(portalSrcDir, '../demo.html'),
      },
      output: {
        codeSplitting: {
          groups: [
            {
              name(id) {
                if (id.includes('node_modules')) {
                  if (id.includes('/three/') || id.includes('\\three\\')) {
                    return 'vendor-three';
                  }
                  if (
                    id.includes('/vue/') ||
                    id.includes('\\vue\\') ||
                    id.includes('/@vue/') ||
                    id.includes('\\@vue\\') ||
                    id.includes('/pinia/') ||
                    id.includes('\\pinia\\') ||
                    id.includes('/vue-router/') ||
                    id.includes('\\vue-router\\') ||
                    id.includes('/vue-i18n/') ||
                    id.includes('\\vue-i18n\\')
                  ) {
                    return 'vendor-vue';
                  }
                  if (
                    id.includes('highlight.js') ||
                    id.includes('markdown-it') ||
                    id.includes('dompurify')
                  ) {
                    return 'vendor-markdown';
                  }
                  if (
                    id.includes('/react/') ||
                    id.includes('\\react\\') ||
                    id.includes('/react-dom/') ||
                    id.includes('\\react-dom\\')
                  ) {
                    return 'vendor-react';
                  }
                }
                return null;
              },
            },
          ],
        },
      },
    },
  },
});
