# ScoutingPro27 Frontend (`frontend/`)

Vue 3 + TypeScript 6 + Vite 8 (Rolldown) offline-first PWA frontend for ScoutingPro27.

- **Project Overview**: [README.md](../README.md) · [README_zh.md](../README_zh.md)
- **API, WebSocket, CRDT & JCEF Contract**: [CONTRACT.md](../CONTRACT.md)
- **User Guides**: [docs/USER_GUIDE.md](../docs/USER_GUIDE.md)

---

## Prerequisites

- **Node.js**: `^22.18.0 || >=24.12.0` (CI runs Node 24)
- **IDE (Recommended)**: VS Code + Vue (Official / Volar), with Vetur disabled

## Setup & Scripts

```sh
npm install
```

| Script | Purpose |
| --- | --- |
| `npm run dev` | Start Vite dev server with HMR |
| `npm run type-check` | Run `vue-tsc --build` static type checking |
| `npm run build` | Type-check and build bundled assets into `Backend/src/main/resources/public/` |
| `npm run build:pwa` | Build standalone static PWA bundle into `frontend/dist-pwa/` |
| `npm test` | Run Vitest unit & component suite (`vitest run`, 132 files / 1,093 tests) |
| `npm run test:e2e` | Run all 11 canonical Puppeteer E2E suites sequentially |
| `npm run test:e2e:playoff` | Run Playoff Simulator & Monte Carlo Worker E2E (`e2e/playoff-mode.e2e.js`) |
| `npm run test:e2e:pitbox` | Run Pit Hub 3D CAD, battery lab & schedule auto-forecast E2E (`e2e/pitbox-sync.e2e.js`) |
| `npm run test:e2e:workflows` | Run end-to-end scouting, custom fields & sync workflows E2E (`e2e/workflows-and-sync.e2e.js`) |
| `npm run test:e2e:devlog` | Run mobile-to-host dev log bridge E2E (`e2e/dev-log-bridge.e2e.js`) |
| `npm run test:e2e:stability` | Run CRDT shutdown flush, reconciliation & data stability E2E (`e2e/sync-data-stability.e2e.js`) |
| `npm run test:e2e:invite` | Run 7-char Luhn32 validation, `&hp=` pin spoofing defense, legacy v1.3.2 beacon & H2 upgrade E2E (`e2e/invite-security-and-upgrade.e2e.js`) |
| `npm run test:e2e:multi` | Run 12-step multi-host disaster-recovery E2E (`e2e/multi-client.e2e.js`; `test:e2e:ui` shows browser UI) |
| `npm run test:e2e:qr` | Run QR mobile join & single-handed wizard E2E (`e2e/qr-mobile-join.e2e.js`) |
| `npm run test:e2e:inbox` | Run Inbox outbox/delivery E2E (`e2e/inbox-lifecycle.e2e.js`) |
| `npm run test:e2e:interactive` | Run full-interaction E2E (`e2e/comprehensive-interactive.e2e.js`) |
| `npm run test:e2e:resilience` | Run WebRTC VPN/TUN & VirtualDataChannel resilience E2E (`e2e/webrtc-resilience.e2e.js`) |
| `npm run capture:userguide` | Regenerate 17 ZH + 17 EN annotated guide screenshots into `docs/images/userguide/` *(gitignored)* |
| `npm run export:userguide-pdf` | Export `docs/ScoutingPro27_UserGuide_ZH.pdf` & `_EN.pdf` *(gitignored)* |

## Directory Layout

- `src/` — Views, components (`ai/`, `pit/`, `pitbox/`, `playoff/`, `rankings/`, `schedule/`, `scouting/`, `whiteboard/`, `customFields/`, `common/` liquid primitives `LiquidSelect` / `LiquidModal` / `LiquidMorphPopover` / `MotionCollapse`, `history/`), Pinia stores, `scoutingSync/` adapters over `prometheus-sync@0.3.1` (TinyBase 10-table CRDT/HLC + WebRTC + CalibratedClock + `&hp=` Host key-pinning + fail-closed inbound RBAC + dev-log plugin), `motion-v` + `@vueuse/core` + scoped View Transitions (`>= 200ms` floor), Three.js 0.188 CAD & Web Workers, i18n (`en.json` / `zh.json`, 2,104 keys each), and unit tests (`src/__tests__/`).
- `e2e/` — Canonical Puppeteer E2E suites and multi-JVM H2 cluster helpers (`e2e/helpers/`).
- `generators/` — Standalone visual capture, offline PDF export, and judge demo scripts (`capture-userguide-screens.js`, `export-userguide-pdf.js`, `capture-promo-screens.js`, `demo-judges.js`).
