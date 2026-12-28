# ScoutingPro27 🚀

<p align="left"><i>"Make it extraordinary, or don't bother."</i></p>

<p align="left">
  <a href="https://scoutingpro27.pages.dev/"><img src="https://img.shields.io/badge/Website_%26_Demo-scoutingpro27.pages.dev-39FF14?style=for-the-badge&logo=cloudflarepages&logoColor=black" alt="Official Website & Live Demo" /></a>
  <a href="https://lucalmz.github.io/ScoutingPro27/"><img src="https://img.shields.io/badge/Cloud_PWA-Bleacher_Client-00B0FF?style=for-the-badge&logo=pwa&logoColor=white" alt="Bleacher Cloud PWA" /></a>
  <img src="https://img.shields.io/badge/FTC_Team-27570_B.E.A.R.-FF6F00?style=for-the-badge&logo=target&logoColor=white" alt="FTC 27570" />
  <img src="https://img.shields.io/badge/Season-BIOBUZZ_2026--2027-39FF14?style=for-the-badge&logoColor=black" alt="BIOBUZZ" />
  <img src="https://img.shields.io/badge/CRDT-TinyBase_10_%2B_HLC-8A2BE2?style=for-the-badge" alt="CRDT" />
  <img src="https://img.shields.io/badge/Security-Zero_Trust_%26_ECDSA-00C853?style=for-the-badge&logo=auth0&logoColor=white" alt="Security" />
  <img src="https://img.shields.io/badge/Tests-1408_Unit_%2B_11_E2E-10B981?style=for-the-badge&logo=checkmarx&logoColor=white" alt="Tests" />
  <img src="https://img.shields.io/badge/Vue_3_%2B_Vite_8-35495E?style=for-the-badge&logo=vue.js&logoColor=4FC08D" alt="Vue.js" />
  <img src="https://img.shields.io/badge/Java_21_%2B_Javalin_7-ED8B00?style=for-the-badge&logo=openjdk&logoColor=white" alt="Java" />
  <img src="https://img.shields.io/badge/H2_%2B_Flyway_V11-003545?style=for-the-badge&logo=databricks&logoColor=white" alt="H2 Database" />
  <img src="https://img.shields.io/badge/JCEF_Desktop-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="JCEF" />
  <a href="https://dev.to/lucalmz/building-a-local-first-webrtc-p2p-tinybase-crdt-platform-for-offline-robotics-arenas-zero-cloud-4dfk"><img src="https://img.shields.io/badge/DEV.to-Engineering_Post-0A0A0A?style=for-the-badge&logo=dev.to&logoColor=white" alt="DEV.to Article" /></a>
</p>

<p align="left">
  <b>Language:</b>
  <a href="README.md"><b>English</b></a> |
  <a href="README_zh.md"><b>简体中文</b></a>
  &nbsp;|&nbsp;
  <b>Web Entries:</b>
  <a href="https://scoutingpro27.pages.dev/"><b>Official Portal</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/docs"><b>Tutorials Tab</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/demo"><b>Live Demo</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/demo?guide=1"><b>10-Step Guided Tour</b></a> ·
  <a href="https://lucalmz.github.io/ScoutingPro27/"><b>Cloud PWA</b></a>
  <br />
  <b>Documentation:</b>
  <a href="https://scoutingpro27.pages.dev/#/docs"><b>All Device Guides</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/docs?device=windows"><b>Windows</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/docs?device=macos"><b>macOS</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/docs?device=android-foss"><b>Android FOSS</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/docs?device=android-full"><b>Android Full</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/docs?device=ios-harmony"><b>iOS / HarmonyOS 5+</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/docs?topic=pit-hub"><b>Pit Hub Guide</b></a> ·
  <a href="docs/README.md"><b>Docs Index</b></a> ·
  <a href="CONTRACT.md"><b>CONTRACT.md</b></a> ·
  <a href="https://www.npmjs.com/package/prometheus-sync"><b>prometheus-sync (npm)</b></a>
</p>

> **Independently conceived, architected, and full-stack developed by students of FIRST Tech Challenge (FTC) Team 27570 B.E.A.R.**  
> Right before Alliance Selection under 3,000-device venue Wi-Fi, a spreadsheet stalls or the pit laptop loses power. ScoutingPro27 stores every tap locally, merges peer-to-peer over WebRTC + TinyBase CRDT/HLC without cloud servers, and survives host failures with split-brain-proof `hostEpoch` takeover.
>
> **Two tracks, one repository:**
> - **For Arena Teams (Ready-to-Run)**: Native Windows `.msi` / macOS `.dmg` Host + Android `.apk` (`full` GMS & zero-GMS `foss`) + zero-install bleacher PWA — \$0/yr hosting.
> - **For Developers (Reusable Kernel)**: Core P2P, HLC clock, and CRDT engine extracted as framework-agnostic [`prometheus-sync@0.3.1`](https://www.npmjs.com/package/prometheus-sync) ([source](https://github.com/Lucalmz/Prometheus-sync-core), `275` kernel tests).

---

## 🌐 Official Website, Live Demo & Cloud PWA

Feature showcases, interactive capability slices, 4-role arena workflows, and deployment topology comparisons now live on our interactive portal website — so this README stays focused on repository engineering, host security guarantees, and local development.

| Entry Point | URL | What It Is & When to Use It |
| :--- | :--- | :--- |
| **Official Portal Website** | **[scoutingpro27.pages.dev](https://scoutingpro27.pages.dev/)** | Bilingual (`EN` / `中文`, Dark / Light) interactive product site (Cloudflare Pages): dual-stack sync pipeline (`#architecture`), capability slices (`#capabilities`), deployment topology & 4-role playbooks (`#guide`), and environment-aware download quickstart (`#quickstart`). |
| **Online Tutorial Center Tab** | **[scoutingpro27.pages.dev/#/docs](https://scoutingpro27.pages.dev/#/docs)** | **Single official manual** (replaces retired local Markdown guides): auto-highlights your device (`Windows`, `macOS`, `Android FOSS`, `Android Full`, `iOS / HarmonyOS 5+`) with `Ctrl+K` search and categorized BIOBUZZ, Pit Scout, Pit Hub 3D/Battery/NFC/USB, AI, and 14 FAQ fixes. |
| **Interactive Live Demo** | **[scoutingpro27.pages.dev/#/demo](https://scoutingpro27.pages.dev/#/demo)** | **Zero-backend browser sandbox** running the real Vue 3 workbench against pre-seeded BIOBUZZ tournament data (`Scout`, `Pit Scout`, `Pit Hub 3D CAD & Battery Lab`, `Schedule`, `Whiteboard`, `Rankings & AST Formulas`, `Playoff Monte Carlo`, `History`, `Manage`). *Sync kernel is omitted and AI/pairing modals show safe feature overviews.* |
| **10-Step Spotlight Guide** | **[scoutingpro27.pages.dev/#/demo?guide=1](https://scoutingpro27.pages.dev/#/demo?guide=1)** | Interactive spotlight overlay inside the Live Demo that auto-switches tabs, frames active controls, and guides first-time scouts step-by-step from TeleOp cycle logging to Playoff Monte Carlo. |
| **Bleacher Cloud PWA** | **[lucalmz.github.io/ScoutingPro27/](https://lucalmz.github.io/ScoutingPro27/)** | **Production offline-first Web/PWA** for bleacher scouts on phones & tablets (GitHub Pages, 141 Workbox precached assets, IndexedDB storage, real TinyBase CRDT + WebRTC P2P sync with your Desktop Host). *In completely internet-free venues, scan the Desktop Host's `:8080` LAN/Hotspot QR instead.* |

---

## 📸 Screenshots

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/10_match_scouting_cycles.jpg" alt="Match Scouting Cycles & Qual/Playoff Input" width="100%" />
      <br />
      <sub><b>Match Scouting Cycles</b> — Release the score key and the cycle timestamp lands in local TinyBase CRDT across Qual &amp; Playoff series before replicating P2P</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/09_rankings_and_ai_copilot.jpg" alt="Rankings Ladder & Docked AI Copilot" width="100%" />
      <br />
      <sub><b>Rankings Ladder &amp; Docked AI Copilot</b> — Rule A215 advancement status paired with 25 native AI tools (preflight + Undo) and Gemini Live Duplex 1 / Live 1 / OpenAI Realtime voice</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/12_pit_hub_cad_assembly.jpg" alt="Pit Hub 3D CAD Assembly & Pace Telemetry" width="100%" />
      <br />
      <sub><b>Pit Hub 3D CAD Stage &amp; Countdown</b> — Local IndexedDB 3MF/GLB/FBX subassemblies (off WebRTC), 5-family battery lab &amp; Median+MAD delay forecast</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/14_tactical_whiteboard.jpg" alt="Tactical Whiteboard Multi-Step Chains & Team Intel" width="100%" />
      <br />
      <sub><b>Tactical Whiteboard</b> — Snap-chained trajectories on an A1–F6 grid with `0.5×/1×/2×` playback to catch mid-field collisions against live 4-team telemetry</sub>
    </td>
  </tr>
</table>

> Want to interact with all 9 modules without installing anything? Launch the **[Interactive Live Demo](https://scoutingpro27.pages.dev/#/demo)** or follow the **[10-Step Guided Tour](https://scoutingpro27.pages.dev/#/demo?guide=1)**.

---

## 📖 Documentation Map

- **Scouts, Team Leads & Pit Crew**: All step-by-step manuals now live exclusively in the Portal **[Tutorial Center (`#/docs`)](https://scoutingpro27.pages.dev/#/docs)** *(legacy local Markdown guides were retired)*:
  - By Device: **[Windows `.msi`](https://scoutingpro27.pages.dev/#/docs?device=windows)** · **[macOS `.dmg` Gatekeeper](https://scoutingpro27.pages.dev/#/docs?device=macos)** · **[Android FOSS (No GMS / HarmonyOS 4.x)](https://scoutingpro27.pages.dev/#/docs?device=android-foss)** · **[Android Full (GMS Nearby)](https://scoutingpro27.pages.dev/#/docs?device=android-full)** · **[iOS & Pure HarmonyOS 5+ PWA](https://scoutingpro27.pages.dev/#/docs?device=ios-harmony)**
  - By Topic: **[Pit Hub 3D CAD, False-Charge Lab & NFC/USB](https://scoutingpro27.pages.dev/#/docs?topic=pit-hub)** · **[BIOBUZZ Scoring](https://scoutingpro27.pages.dev/#/docs?topic=match-scouting)** · **[Rankings, Whiteboard & AI](https://scoutingpro27.pages.dev/#/docs?topic=strategy-ai)** · **[14 Troubleshooting FAQs](https://scoutingpro27.pages.dev/#/docs?topic=troubleshooting)**
- **Developers & Contributors**: Full HTTP REST routes, WebSocket signaling, TinyBase 10-table CRDT schema, ECDSA verification, and JCEF desktop bridge contracts live in **[CONTRACT.md](CONTRACT.md)**; QA & release docs live in **[docs/README.md](docs/README.md)** and **[frontend/README.md](frontend/README.md)**.
- **Engineering Deep Dive**: Read the architecture story on DEV.to 👉 **[Building a Local-First, WebRTC P2P + TinyBase CRDT Platform for Offline Robotics Arenas (Zero Cloud Cost)](https://dev.to/lucalmz/building-a-local-first-webrtc-p2p-tinybase-crdt-platform-for-offline-robotics-arenas-zero-cloud-4dfk)**.

---

## 1. Why ScoutingPro27? (Arena Positioning)

Under 3,000-person congested venue Wi-Fi, RF restrictions, and cross-carrier NAT isolation, traditional scouting setups routinely break down right before Alliance Selection. ScoutingPro27's core principle is: **"Every device reads & writes locally at zero latency, merges peer-to-peer over any available path, and survives host failures with split-brain-proof takeover."**

| Dimension | ScoutingPro27 (This Project) | Cloud Spreadsheets | Local Master-Slave LAN | Static Offline QR | Cloud SaaS Sites |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Core Sync Architecture** | **WebRTC P2P + TinyBase CRDT/HLC** | Centralized cloud doc | Local Server + Hotspot | Manual QR scanning | Centralized cloud CRUD |
| **Cloud Hosting Cost** | **\$0 / yr (No cloud backend needed)** | Requires internet | Dedicated LAN setup | \$0 / yr | Recurring server fees |
| **Blackout Resilience** | **100% Offline + Auto Anti-Entropy Merge** | Spins & fails to save | Fails outside local Wi-Fi | Works, slow manual queue | Total outage offline |
| **Concurrent Team Edits** | **Cell-Level LWW-HLC + Derived Conflict** | Accidental row overwrites | Whole-record overwrite | Manual merge gaps | Last POST wins |
| **Host Crash Recovery** | **`hostEpoch` Fencing + Signed Peer Relay** | Account/net lock halts | Host crash halts team | Master failure = rescan | DB outage halts team |
| **Cross-Season Rule Rewrite** | Requires code & formula updates | **Edit columns in minutes** | Config/script edits | Template edits | **Swap JSON template** |
| **Zero-Install Host Setup** | 1 laptop runs `.msi` / `.dmg` Host | **Open browser tab** | Dedicated server box | **Print QR sheets** | **Open browser URL** |
| **Clock & Zero-Trust** | **3-RTT Crystal Clock + ECDH/SAS + ECDSA** | Leaked link vandalism | Plaintext / basic auth | QR easily photographed | Standard HTTPS + login |
| **Built-In Analytics & Ops** | **SP-NP OPR + A215 + Playoff Monte Carlo + 27-Func AST + 25 Native AI Tools + 3D Pit Hub** | Raw number grid | External scripts needed | External Tableau needed | Basic averages / OPR |

> ↳ **Why we intentionally lose those two rows:** Generic form builders win on 5-minute season swaps, and SaaS sites skip installing a host binary. We trade both away so a single laptop can enforce `127.0.0.1` H2 durability, run BIOBUZZ-exact Rule A215 `invErf` & Brag Index math offline, and survive sudden power loss with zero monthly server bills.

### Honest Boundaries (The Last 1%)

- **No-rogue-Wi-Fi & zero-WAN arenas**: FTC prohibits unauthorized local routers/hotspots in some venues. If external internet is also dead, phones cannot punch WebRTC holes directly — switch to the built-in **USB / AirDrop `.event` & `.info` folder scan and selective merge** rather than adding a paid cloud server.
- **iOS WebKit background suspension**: When Safari is backgrounded on an iPhone, WebRTC and Wake Lock pause until the tab returns to focus; local IndexedDB writes remain intact and anti-entropy catches up on resume.
- **macOS ad-hoc Gatekeeper prompt**: Open-source Apple Silicon `.dmg` builds are ad-hoc signed without an annual Apple Developer fee, so first launch requires one-time approval in **System Settings → Privacy & Security → Open Anyway** (or `xattr -cr`).

---

## 2. Host Security, Network Traversal & Failover Architecture

> Interactive subsystem showcases and the 3-layer TUN bypass overview live on the **[Official Portal](https://scoutingpro27.pages.dev/#architecture)**, with full API specs in **[CONTRACT.md](CONTRACT.md)**. Below are the underlying host security boundaries, OS-level traversal flags, and disaster-recovery mechanics.

### 2.1 Desktop `localhost` Boundary vs. LAN `:8080` Onboarding

1. **Zero WAN Exposure for Desktop Internal Traffic**: JCEF loads `http://localhost:8080/index.html` over loopback while the embedded H2 database binds strictly to `127.0.0.1`. `PortForwardingService` **only maps 10 WebRTC UDP ports (`50000-50009/UDP`) on the router and never maps TCP `8080`**.
2. **Scoped LAN Onboarding Listener (`::` / `0.0.0.0:8080`)**: In a zero-internet arena where a scout's phone has not cached the Cloud PWA, scanning the Host QR over a Windows Mobile Hotspot (`192.168.137.1`) or local router serves the offline PWA bundle directly from `:8080` and connects WebRTC via `/ws/signal/{room}`. All `/api/*` data routes enforce HMAC-SHA256 JWT + event membership (`isMember`), while host system endpoints strictly verify loopback socket origin (`127.0.0.1` / `::1`).
3. **Zero-Backend Static Cloud PWA Mode**: On `https://lucalmz.github.io/ScoutingPro27/` (or self-hosted static pages), `services/api.ts` synthesizes lightweight local read/session fallbacks while persisting all records and Pit photos in IndexedDB and syncing over WebRTC DataChannels.

### 2.2 Windows UAC Firewall & Three-Layer Non-Invasive TUN Traversal

WebRTC hole-punching on Windows laptops commonly fails due to **Public Wi-Fi firewall profiles** dropping inbound UDP and **TUN proxy virtual adapters (Clash / Mihomo / Sing-box)** hijacking default routes:

1. **Scoped UAC Firewall Rules Only**: On startup, `NetworkUtil.ensureWindowsFirewallPort` requests UAC once (if missing) to add inbound Allow rules **bound exclusively to the current `java.exe` and bundled `jcef_helper.exe`** — permitting `TCP 8080` for LAN QR onboarding and WebRTC UDP with **`edge=yes` (NAT Edge Traversal)**. It **never modifies OS routing tables, `InterfaceMetric`, or `WeakHost`**.
2. **Layer 1 — Physical NIC Socket Binding in Chromium**: JCEF launches with `--force-fieldtrials=WebRTC-IPv6Default/Enabled/WebRTC-BindUsingInterfaceIndex/Enabled/...`, binding `libwebrtc` (`50000-50099/UDP`) directly by physical interface index.
3. **Layer 2 — Virtual Adapter Filtering & Physical-NIC UPnP / IPv6**: `NetworkUtil` and `PortForwardingService` filter out `wintun`, `sing-tun`, `clash`, `mihomo`, `198.18.*` Fake-IP, `wsl`, `vmware`, and `tailscale` (while preserving Windows `Wi-Fi Direct` hotspot adapters), extract real LAN IPv4 + Global Unicast IPv6 (`2000::/3`), and request short-lease `50000-50009/UDP` mappings via UPnP IGDv1/v2, NAT-PMP, and PCP.
4. **Layer 3 — `VirtualDataChannel` `3.8s` Encrypted Tunnel**: If symmetric carrier NAT or a mobile VPN blocks UDP, peers automatically tunnel ECDH AES-256-GCM encrypted frames over WSS/MQTT signaling after `3.8s` while probing in the background to hot-upgrade back to native UDP via `startDrain` with zero packet loss.

### 2.3 Dual-Code Isolation & Split-Brain-Proof `hostEpoch` Failover

- **Dual-Code Isolation & `prometheus-sync@0.3.1` Host Guards**:
  - `inviteCode` is minted once on event creation as a **7-character Luhn mod 32** code (6 random payload chars from the unambiguous 32-char alphabet excluding `I/O/0/1`, preserving $32^6 = 1,073,741,824$ rooms, plus 1 check char catching 100% of single-char typos and 99.8% of adjacent transpositions offline) and can **never be modified or reassigned** — serving as the room entry key, `SHA-256`/PBKDF2-HMAC signaling salt anchor, and temporary offline stub (`ext_<CODE>` / `evt-<CODE>`) that reparents all 12 local tables and Pit photos into the authoritative UUID on connect. Existing 6-char authoritative rooms upgrade deterministically on startup (`legacy6 -> legacy6 + check`). `ftcEventCode` (`PUT /api/events/{id}/ftc-config`) can be freely bound or changed anytime for FTC Events API v2.0 sync without touching room identity.
  - **QR Host Pinning, Signed Discovery & Fail-Closed RBAC (`0.3.1`)**: Host QR codes embed `&hp=<16-hex>` (the Host's ECDSA SPKI SHA-256 fingerprint); `verifyOptionalHostAuthorityFields` requires full `hostSigningPubKey` + `hostSignature` pairs whenever authority fields are present, discovery heartbeats are ECDSA-signed, and clients bound unverified epoch jumps (`MAX_UNVERIFIED_EPOCH_JUMP`). Non-Host devices (mobile Scouts / Standby Hosts) only forward a witness fingerprint or omit `&hp=`. `isInboundMessageAuthorized` rejects `CUSTOM_FIELD_UPDATE` / `ASSIGNMENT_UPDATE` on the Host whenever `senderUserId` is missing or differs from `hostId`; `window.__sp27FlushAndDisconnect` flushes dirty CRDT rows (`keepalive: false`) before JCEF tears down H2 (with a `60 KiB` UTF-8 `keepalive` byte guard for normal unloads); boot hydration reconciles higher-version relational rows without resurrecting tombstones; and `AiUrlGuard` enforces SSRF filtering across AI HTTP, WebSocket voice (`gemini-live-duplex-1`, `gemini-live-1`, `gpt-realtime`), and proxy targets.
- **Control-Plane `hostEpoch` Decoupled from Data-Plane `HLC`**: Only desktop hosts hold `hostEpoch`; `hostEpoch` arbitrates host authority without ever overwriting cell-level HLC timestamps (`CalibratedMonotonicClock`, 3-RTT min-RTT calibration using `performance.now()` and rejecting `>300s` future skew).

```mermaid
sequenceDiagram
    autonumber
    participant HostA as "Primary Host A (H2 #1)"
    participant HostB as "Backup Laptop B (H2 #2)"
    participant MQTT as "MQTT Signaling & epoch-beacon"
    participant Phones as "Scout Phones S1/S2 (Witness + CRDT)"
    participant HostC as "Empty Laptop C (H2 #3)"

    Note over HostA,Phones: "Stage 1: HostA creates event (Epoch=1), publishes retained beacon, completes SAS & 3-RTT calibration"
    HostA->>MQTT: "publish retained epoch-beacon (epoch=1, eventId=UUID, inviteCode)"
    Note over HostA: "Stage 2: HostA logs 1 exclusive local record, then suffers sudden power loss"
    Note over Phones,HostB: "Stage 3: Hostless Window — phones edit different Pit cells & log ECDSA-signed match records"
    Phones->>Phones: "S1 edits weight + offline reload; S2 edits launcher, tags & signed match record"
    HostB->>HostB: "Assistant logs offline schedule & scores; logout() flushes CRDT snapshot to H2 #2"

    Note over HostB,Phones: "Stage 4 (Primary Path): Lead logs into Laptop B — 1-click Dashboard takeover (Epoch=2)"
    HostB->>MQTT: "1.5s HOST_DISCOVERY collects mobile EPOCH_WITNESS -> promotes to Epoch=2"
    Phones<-->HostB: "CRDT anti-entropy merges weight + launcher + photos + tags + schedule losslessly"

    Note over HostA,HostB: "Stage 5 (Split-Brain Fencing): Revived HostA broadcasts stale Epoch=1 heartbeat"
    HostA->>MQTT: "host_heartbeat (epoch=1)"
    HostB-->>HostA: "epoch_superseded (epoch=2)"
    HostA->>HostA: "Auto-demotes to Standby Client & merges pre-crash exclusive record into HostB"

    Note over HostC,Phones: "Stage 6 (Fallback Path): Brand-new Laptop C enters immutable 7-char inviteCode (Epoch=3)"
    HostC->>MQTT: "Recovers authoritative UUID from S1 EPOCH_WITNESS into H2 #3"
    Phones<-->HostC: "S1 safely relays offline teammate S2's ECDSA-signed records into Laptop C"
```

---

## 3. Tech Stack & Repository Overview

| Layer | Core Technologies & Responsibilities |
| :--- | :--- |
| **Frontend & Offline PWA (`frontend/`)** | **Vue 3.5** + **TypeScript 6** + **Vite 8.4** (Rolldown) + **Pinia 4** + **motion-v** + **@vueuse/core** + **Three.js 0.188** + **Web Workers** + **Vue I18n 11** + **Vue Router 5** (`2,104` bilingual keys) + **vite-plugin-pwa 2.0 / Workbox** (`141` precached assets) + scoped View Transitions (`>= 200ms` duration floor, zero native `<select>`) |
| **CRDT, Sync Kernel & Cryptography (`prometheus-sync`, `services/scoutingSync/`)** | **`prometheus-sync` 0.3.1** kernel (`275` tests in [`Prometheus-sync-core`](https://github.com/Lucalmz/Prometheus-sync-core)) + `scoutingSync` adapters + **TinyBase 10.1** 10-table `MergeableStore`, `CalibratedMonotonicClock`, `&hp=` Host key-pinning, `60 KiB` keepalive guard, chunked WebRTC sync, Web Crypto `ECDH`/`ECDSA P-256`/`PBKDF2-HMAC` |
| **Desktop Host & Container (`Backend/`)** | **Java 21 LTS** + **Javalin 7.3** (Jetty 12.1.15 w/ `ServicesResourceTransformer`) + **JCEF Chromium 152** (custom frameless rounded title bar on Windows; native frame on macOS/Linux) |
| **Storage & NAT Traversal (`Backend/src/main/`)** | **H2 2.6** + **HikariCP 7.1** + **Jdbi3 3.56** + **Flyway 13 (`V1`–`V11`)** + **Auth0 JWT / jBCrypt / AES-256-GCM / `AiUrlGuard`** + **Offbynull PortMapper** |
| **Android Native Shell (`android/`)** | **Kotlin 2.4 / AGP 9.2 / Room 2.8.5 / OkHttp 5.4 / `androidx.webkit` 1.18** — Dual-flavor **`full`** (GMS Nearby `19.5.1` + AOSP fallback) & **`foss`** (**0** GMS DEX refs), `connectedDevice` FGS + `setAlarmClock` lock-screen alerts, anti-metal NTAG215 NFC (`CRC-16`), pluggable USB Serial (`3.12.0` + `setReadQueue`), SHA-256 + API 26–36 signer-verified in-app updater |
| **Shared Conformance & QA (`shared/`, `e2e/`)** | `shared/formula-conformance-cases.json`, **Vitest 5** (`132` files / `1,093` tests; sync kernel tests in `prometheus-sync`), **JUnit 6** (`55` classes / `315` passing tests, `1` live-API quota-skipped; JaCoCo `82.04%`, gate `>= 76%`), **Puppeteer 26** (`11` E2E suites), Android JVM + AOSP No-GMS instrumented tests (`31 + 4`) |

---

## 4. Download, Build & Automated Tests

### 4.1 Prebuilt Desktop & Android Installers

Download the latest installers from **[GitHub Releases](https://github.com/Lucalmz/ScoutingPro27/releases)** or auto-detected links on **[scoutingpro27.pages.dev/#quickstart](https://scoutingpro27.pages.dev/#quickstart)** *(iOS/iPadOS & pure HarmonyOS 5+ use the zero-install **[Cloud PWA](https://lucalmz.github.io/ScoutingPro27/)**)*:

- **Windows (`.msi`)**: SmartScreen → **More info → Run anyway**; approve the first-launch UAC prompt for scoped firewall rules.
- **macOS Apple Silicon (`.dmg`)**: Drag into **Applications**; approve Gatekeeper once via **System Settings → Privacy & Security → Open Anyway** or `xattr -cr /Applications/ScoutingPro27.app`.
- **Android (`.apk`, Dual Flavor)**: **`foss`** (zero GMS, ideal for China-ROM phones & HarmonyOS 2–4) vs **`full`** (Google Nearby `19.5.1` + AOSP fallback). Signed releases include `SHA256SUMS.txt` and in-app certificate-continuity updates.

Full device-specific walkthroughs live in the **[Portal Tutorial Center (`#/docs`)](https://scoutingpro27.pages.dev/#/docs)** (**[Windows](https://scoutingpro27.pages.dev/#/docs?device=windows)** · **[macOS](https://scoutingpro27.pages.dev/#/docs?device=macos)** · **[Android FOSS](https://scoutingpro27.pages.dev/#/docs?device=android-foss)** · **[Android Full](https://scoutingpro27.pages.dev/#/docs?device=android-full)** · **[iOS / HarmonyOS 5+](https://scoutingpro27.pages.dev/#/docs?device=ios-harmony)**).

### 4.2 Build From Source & Local Run

- **Requirements**: JDK 21+, Maven 3.8+, Node.js `>=22.18.0` or `>=24.12.0`

```powershell
# 1. Build frontend production assets & PWA Service Worker into Backend static resources
cd frontend
npm install
npm run build

# 2. Launch backend host (--headless skips JCEF desktop window and serves on port 8080)
cd ../Backend
mvn compile exec:java -Dexec.mainClass="com.bear27570.app.Main" -Dexec.args="--headless --port=8080"

# 3. Package standalone executable Fat JAR (target/ScoutingPro27.jar)
mvn package -DskipTests
```

### 4.3 Automated Verification Suites

```powershell
# 1. Frontend TypeScript 6 strict type check
cd frontend
npm run type-check

# 2. Frontend Vitest unit & component suite (131 test files / 1,077 tests)
npx vitest run

# 3. Backend Maven JUnit 5 suite (53 test classes / 296 tests, incl. Flyway V1-V11, ECDSA, AI Voice & CRDT projection)
cd ../Backend
mvn test

# 4. Full-stack multi-node disaster-recovery & interactive E2E suites (all 10 Puppeteer E2E suites)
cd ../frontend
npm run test:e2e
# Or run targeted suites: test:e2e:multi | test:e2e:qr | test:e2e:inbox | test:e2e:interactive | test:e2e:resilience | test:e2e:playoff | test:e2e:pitbox | test:e2e:workflows | test:e2e:devlog | test:e2e:stability
```

---

## 📄 License & Acknowledgements

- **License**: Released under the open-source **MIT License**.
- **Acknowledgements**: Special thanks to **FIRST**, the open-source communities behind Vue.js, TinyBase, Javalin, WebRTC, and EMQX, and every member and mentor of **FTC Team 27570 B.E.A.R.**!

<p align="center">
  <b>Designed &amp; Built with ❤️ by FTC Team 27570 B.E.A.R.</b><br/>
  <i>Empowering Every Robot Alliance with Next-Gen Distributed Intelligence.</i><br/>
  <sub><i>"Make it extraordinary, or don't bother."</i></sub>
</p>
