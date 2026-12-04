# ScoutingPro 27 Pit Hub Complete Guide

> 🔧 **Standalone Pit Operations & 3D Display Manual (separate from the main [Scouting User Guide](./USER_GUIDE.en.md))**  
> Covers the entire **Pit Hub** workspace in one place: **3D Robot CAD Stage (`.glb`/`.fbx`/`.3mf` Export / Explode View / Ghost X-Ray Focus / DOF Kinematics / Fullscreen Carousel)**, **NiMH & SLA Battery False-Charge Lab**, and **Next-Match `<20m` Swap Countdown with Auto-Forecast Delay Prediction**.  
> 🌐 **需要中文版？** Switch to [**中文完全指南 (`PIT_HUB_GUIDE.zh.md`)**](./PIT_HUB_GUIDE.zh.md) or return to [**Bilingual Pit Hub (`PIT_HUB_GUIDE.md`)**](./PIT_HUB_GUIDE.md).

![Pit Hub 3D CAD 3MF assembly and live schedule pace telemetry](promo/screenshots/12_pit_hub_cad_assembly.jpg)
![Pit Hub 100% Exploded CAD view showing subassembly hierarchy](promo/screenshots/13_pit_hub_cad_explode.jpg)

---

## Table of Contents

1. [Where to Open & Sync Boundaries (CRDT Team Sync vs. Local Storage)](#1-where-to-open--sync-boundaries-crdt-team-sync-vs-local-storage)
2. [Preparing `.glb` 3D CAD Models (4 Steps & CAD Software Quick-Reference)](#2-preparing-glb-3d-cad-models-4-steps--cad-software-quick-reference)
3. [Importing 3D Models, Unit Calibration & Ghost / X-Ray Focus](#3-importing-3d-models-unit-calibration--ghost--x-ray-focus)
4. [DOF Joint Kinematics, Pose Presets & Fullscreen Pit Display Carousel](#4-dof-joint-kinematics-pose-presets--fullscreen-pit-display-carousel)
5. [Sharing `.pitbox.json` Bundles & 3D Troubleshooting](#5-sharing-pitboxjson-bundles--3d-troubleshooting)
6. [Battery Manager: 5-State Lifecycle, Atomic Swaps & Safety Interlocks](#6-battery-manager-5-state-lifecycle-atomic-swaps--safety-interlocks)
7. [5-Family False-Charge (虚电) Diagnostic Engine, Load Tests & SOH Grades](#7-5-family-false-charge-diagnostic-engine-load-tests--soh-grades)
8. [Smart Battery Recommendation & Next-Match `< 20m` Swap Countdown](#8-smart-battery-recommendation--next-match-20m-swap-countdown)

---

## 1. Where to Open & Sync Boundaries (CRDT Team Sync vs. Local Storage)

- **How to Open**: In any event, click the **`Pit Hub`** tab in the top bar on desktop, or tap **`More → Pit Hub`** in the bottom navigation on mobile.
- **Target Team & Robot Name**: Enter **`Target Team #`** at the top (`0` automatically follows the `My Team #` saved in the AI Copilot sidebar) and **`Robot Display Name`** (shown in Fullscreen Pit Display). The countdown, broken-match linkage, and WebGL-fallback pit photos automatically track this team.

| Subsystem | Storage & Sync Layer | Architectural Rationale |
| :--- | :--- | :--- |
| **Battery Ledger (`pit_batteries`)**<br>**Match Ops State (`pit_ops_state`)** | **TinyBase CRDT + WebRTC P2P + Host `event_crdt_state`** (live multi-device sync, capped at `64` batteries/event) | Pit swaps, cooldown/charge timers, and schedule delay offsets must stay synchronized across pit tablets and the Host laptop even through arena blackouts |
| **3D CAD Binaries**<br>**DOF Joints & Pose Presets** | Local **IndexedDB (`sp27_cad_assets_v1`)** + **`localStorage`** (portable via **`.pitbox.json`** export/import) | 5–50 MB 3D models are intentionally kept off WebRTC DataChannels (`64 KiB` frame limit) so bleacher scouting bandwidth stays uncongested |
| **Battery Telemetry Logs** | Local **`localStorage`** (retains up to `24` samples per battery) | Powers each battery's voltage/DCIR sparkline chart and recent-5 inspection history |

---

## 2. Preparing `.glb` 3D CAD Models (4 Steps & CAD Software Quick-Reference)

> **Format Rule**: Export a single self-contained **`.glb`** (binary glTF 2.0), **`.fbx`** (native Fusion 360 assembly export), or **`.3mf`**.
> - `.fbx` (Binary FBX 7.x recommended) and `.3mf` (multi-component) preserve full subassembly hierarchies for Ghost X-Ray isolation, Explode view, and DOF joints; the stage auto-detects FBX `UnitScaleFactor` and 3MF `<model unit>` (`mm`/`cm`/`in`/`m`) and automatically converts 3MF Z-Up to Y-Up.
> - Avoid split `.gltf` files referencing external `.bin`/texture files (single-file browser pickers cannot access sidecar dependencies).
> - `.stl` and `.obj` parse cleanly offline in a background Web Worker, but load as a **single mesh** without subassembly trees, Ghost X-Ray isolation, or independent DOF joints.

1. **Organize Subassembly Hierarchy (Controls Isolation & Parent-Child Motion)**:
   - Split every movable subsystem into a cleanly named subassembly in CAD (e.g., `Chassis`, `Elevator_Stage1`, `Elevator_Stage2`, `Arm`, `Claw`).
   - **Parent-Child Cascading**: Nest moving attachments under their parent (e.g., `Elevator_Stage2` under `Elevator_Stage1`, `Claw` under `Arm`) so dragging a parent DOF slider automatically carries child assemblies along.
   - ScoutingPro 27 indexes nodes by deterministic **`nodePath`** (e.g., `Root/Arm[0]/Claw[0]`) instead of transient Three.js `uuid`s, ensuring isolation groups, joints, and presets survive reloads and `.pitbox.json` transfers.
2. **Suppress Fasteners & Enable Draco Compression (`< 250,000` Triangles)**:
   - Suppress or hide **screws, nuts, washers, bearing balls, and motor internals** before exporting (often >70% of triangle count).
   - Above `250,000` triangles, the UI warns you to decimate for smooth tablet frame rates.
   - Enable **Draco compression** (shrinks 30 MB models down to 3–5 MB); ScoutingPro 27 bundles offline **Draco** (`frontend/public/decoders/draco/`) and **Meshopt** decoders for 100% offline arena decoding.
3. **Coordinate Axes & Units**:
   - Standard glTF uses **+Y Up** and **1 unit = 1 meter (`m`)**. On import, the stage automatically centers the robot horizontally and snaps the bottom to `y = 0`.
   - If your CAD exports in `mm`, `cm`, or `in`, switch the unit inside Pit Hub without re-exporting.
4. **CAD Software Export Cheat-Sheet**:
   - **Onshape**: Right-click top-level assembly → `Export...` → Format `glTF` (if split `.gltf + .bin`, re-export as single `.glb` via Blender).
   - **Fusion 360**: `File → Export → Autodesk FBX (*.fbx)` or `3MF (*.3mf)` (native component/assembly exports; `.glb` is also supported via add-ins).
   - **SolidWorks**: `Save As → Extended Reality Binary (*.glb)` (older versions can export `.step` into Onshape or Blender → `.glb`).
   - **Blender Polish (Recommended)**: Import assembly → verify Outliner naming & parent-child hierarchy → *(optional)* set rotating part Origins to hinge centers → `File → Export → glTF 2.0 (.glb)` with **+Y Up** and **Mesh → Compression (Draco)** enabled.

---

## 3. Importing 3D Models, Unit Calibration & Ghost / X-Ray Focus

### 3.1 Importing & Unit Calibration
1. Click **`Select 3D CAD Model (.glb / .gltf / .fbx / .3mf / .stl / .obj)`** (or **`Import CAD`** in the toolbar) and pick your model. Binaries save immediately into local IndexedDB (`sp27_cad_assets_v1`) for instant offline reload.
2. Check the bottom status bar for **`tris`**, **`nodes`**, and **`bounding box (mm)`**.
3. **Calibrate Units**: Open the 3rd drawer tab **`Explode & Units`** → set **`Model Export Unit`** (`Meters (glTF std)`, `Millimeters (mm)`, `Centimeters (cm)`, or `Inches (in)`).
4. *(WebGL Fallback)*: On devices without WebGL support, the stage automatically displays the team's **Pit Scout** robot photos and specs.

### 3.2 Subassembly Tree & Ghost / X-Ray Focus
Ideal for showing judges or alliance partners internal slides, wiring, odometry pods, or gear trains:
1. Open the 1st drawer tab **`Assemblies`**.
2. **Select a Subsystem**: Search and click in the tree, **or click directly on any 3D mesh** on the canvas (highlights the node with RGB `AxesHelper` axes).
3. Click **`Ghost / X-Ray Focus`**:
   - The selected subsystem and its children stay crisp in original materials;
   - Outer plates and non-target components turn semi-transparent ghost material (`opacity: 0.14`) so internal mechanisms are immediately visible.
4. Use the **eye icon** beside any node to toggle visibility individually, or click **`Ghost / X-Ray Focus`** / **`Clear Selection`** again to restore 100% of original materials.

---

## 4. DOF Joint Kinematics, Pose Presets & Fullscreen Pit Display Carousel

### 4.1 Binding DOF Joints (Hinge / Slider)
1. Click the target moving assembly in the 3D view or **`Assemblies`** tree (pre-fills its `nodePath`).
2. Open the 2nd drawer tab **`Kinematics`** → click **`+ Add Joint`**.
3. Configure:
   - **Joint Name**: e.g., `Arm Pivot`, `Elevator Stage 2`.
   - **Node Path**: Confirm the target assembly node.
   - **Joint Type**: **`Hinge (°)`** (rotational) or **`Slider (mm)`** (linear travel).
   - **Axis (`X / Y / Z`) & Frame (`Local Axis` vs. `Parent Axis`)**: Match the canvas axis colors (**Red = X, Green = Y, Blue = Z**; a bright green arrow highlights the active motion axis when selected). Use `Local Axis` for angled mechanisms and `Parent Axis` for chassis-orthogonal travel.
   - **Min / Max / Rest**: e.g., Hinge `-15°..115°` (Rest `0`), Slider `0..420 mm` (Rest `0`).
4. **Fixing Off-Center Hinge Pivots**:
   - If a hinge swings around the chassis origin, edit the joint → click **`Pick Pivot on Model`** → click the actual hinge bore/shaft on the 3D model → click **`Apply Picked Pivot`** (or fine-tune `Pivot X / Y / Z`) → **Save**. Every slider update recomputes cleanly from rest poses with zero cumulative floating-point drift.

### 4.2 Recording Pose Presets & Fullscreen Pit Display
1. Move sliders into key robot configurations (e.g., `Stowed`, `Intake`, `High Score`) and click **`+ Save Preset`** for each.
2. Clicking any preset chip smoothly interpolates all joints via cubic easing (and automatically collapses Explode view to `0%`).
3. Click **`Fullscreen Pit Display`** in the top-right:
   - Hides editing drawers and maximizes team number, robot name, 3D model, next-match countdown, and live in-robot battery status/swap alerts;
   - Automatically enables **Auto-Rotate** and cycles through all **Pose Presets every 8 seconds**;
   - Press `Esc` or click **`Exit Fullscreen`** to return.

---

## 5. Sharing `.pitbox.json` Bundles & 3D Troubleshooting

### 5.1 Distributing Models & Presets via `.pitbox.json`
1. Once configured on one laptop, click **`Export .pitbox.json`** (bundles embedded `.glb` bytes + unit + all DOF joints + pose presets + display name).
2. Share the single `.pitbox.json` file via USB or LAN to your pit tablet or teammate laptops.
3. Click **`Import .pitbox.json`** on the receiving device to restore the full offline 3D showcase identically.

### 5.2 3D CAD Troubleshooting

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| Hinge swings around a distant origin | Exported node origin isn't at the pivot bore | Edit joint → **`Pick Pivot on Model`** → click hinge shaft → **`Apply Picked Pivot`** → Save |
| Slider moves 1000× too far or barely moves | CAD export unit mismatch | Switch `m / mm / cm / in` in **`Explode & Units`** |
| Only 1 node in tree, no Ghost X-Ray | Imported `.stl`/`.obj` or merged `.glb`/`.fbx`/`.3mf` | Keep subassembly hierarchy separate in CAD/Blender and re-export `.glb`, `.fbx`, or `.3mf` |
| Motion direction is inverted | Axis sign opposite to mechanism convention | Negate travel bounds (e.g., `-115..0`) or flip axis |
| Touch scrolling rotates 3D model on phone | Canvas capturing touch gestures | Tap **`3D Drag`** above canvas to toggle **`Touch Lock`** |
| Old device lacks WebGL | No GPU WebGL context | Automatically falls back to **Pit Scout** robot photos and hardware specs |

---

## 6. Battery Manager: 5-State Lifecycle, Atomic Swaps & Safety Interlocks

### 6.1 Registering Batteries & State Flow

1. Click **`Add Battery`**, enter a label (e.g., `BAT-01`, max 24 chars), chemistry, tag color, open-circuit voltage (`V`), and internal resistance (`mΩ`):
   - **`12V NiMH (10S)`**: Standard FTC 12V 10-cell NiMH pack (default).
   - **`12V SLA / AGM`**: Supported for test rigs or legacy 12V sealed lead-acid packs.
2. **5-State Lifecycle**:
   - **`READY`** → **`IN ROBOT`** → **`COOLDOWN`** (default `15 min`, clamped `0–60 min`) → **`CHARGING`** (default `45 min`, clamped `10–180 min`) → click **`Finish Charge`** to return to **`READY`**.
   - Decommissioned packs can be moved to **`RETIRED`** (excluded from active counts and recommendations while preserving audit history).

### 6.2 Atomic Swaps & Two Safety Interlocks

1. **Atomic Swap (`Mount to Robot` or `Swap {label}` — Recommended)**:
   - Executes a single TinyBase `store.transaction()` that **atomically**:
     1. Demotes any existing **`IN ROBOT`** battery to **`COOLDOWN`**, increments **`cycleCount + 1`**, and stamps the finished match badge;
     2. Promotes the new battery to **`IN ROBOT`** and stamps the upcoming match badge (clearing any stale previous match badge).
   - **Why it matters**: Eliminates forgotten cycle increments or lingering old `IN ROBOT` flags when swapping batteries in a hurry between matches.
2. **Hot-Charge Interlock (`HOT_CHARGE_RISK`)**:
   - Charging a warm NiMH pack right off the field risks premature `-dV` false peaks and permanent cell degradation.
   - Moving a battery from **`COOLDOWN`** to **`CHARGING`** before its 15-minute cooldown timer finishes automatically sets `skippedCooldown = true` and raises **`Charged Hot (Skipped Cooldown)`** (`+20` risk). *(Automatically cleared on the next normal `COOLDOWN` or `IN ROBOT` cycle.)*
3. **Dual `IN ROBOT` Conflict Resolution**:
   - If two pit crew members mount different batteries concurrently while offline, reconnect triggers a red **`Dual IN_ROBOT Conflict`** banner picking the most recently mounted pack as primary; click **`Keep {label}`** to demote duplicates cleanly back to `READY`.

---

## 7. 5-Family False-Charge (虚电) Diagnostic Engine, Load Tests & SOH Grades

A common FTC failure happens when a smart charger stops early on a false peak—lighting up green—only for the robot to brown out on the first high-current Autonomous drive/intake pull. Click **`Load Test / Inspect`** on any battery card to evaluate 5 electrochemical signal families and compute **False-Charge Risk (`0–100`)**, **SOH (`5–100%`)**, **Health Grade (`A / B / C / WARN`)**, and **4 Verdicts**.

### 7.1 Understanding the 4 Verdicts

| Verdict Badge | Trigger Rule | Pit Crew Action |
| :--- | :--- | :--- |
| **`VERIFIED REAL`** | Risk `< 25`, AND valid DCIR measured (or rested full `30 min` with OCV `≥ 13.0V` NiMH / `≥ 12.7V` SLA) | ✅ **Competition-ready** (prioritized by Smart Recommendation) |
| **`UNVERIFIED`** | Risk `< 25`, but no load test / DCIR recorded yet and full rested-OCV check is not met | 🟡 **Run a quick 10Ω load test** to confirm true pack impedance |
| **`SUSPECT`** | Risk `25–54` (e.g., `< 30 min` post-charge surface rest, or hot-charged) | ⚠️ **Allow full 30m rest or re-test** before deploying in key matches |
| **`FALSE CHARGE`** | Risk **`≥ 55`**, OR any hard flag (`CRITICAL_INTERNAL_RESISTANCE`, `LOAD_VOLTAGE_COLLAPSE`, `BROWNOUT_SAG_RISK`, `POSSIBLE_DEAD_CELL`) | 🚫 **Hard-blocked from Smart Recommendation & `competitionReady`!** Cool & recharge, re-test, or demote to practice/retire |

### 7.2 Five Diagnostic Families & Exact Thresholds

| Signal Family | 12V NiMH (10S Default) | 12V SLA / AGM | Flags & Risk Weights |
| :--- | :--- | :--- | :--- |
| **1. Surface Charge Relaxation** | `< 30 min` post-charge with `≥ 13.85V`;<br>Rest voltage drop `> 0.65V` | `< 30 min` post-charge with `≥ 13.40V`;<br>Rest voltage drop `> 0.55V` | • **`SURFACE_CHARGE_UNSETTLED`** (`+25` risk, live `30m` countdown; discounts **`0.80V`** NiMH / **`0.50V`** SLA before sag prediction)<br>• **`EXCESSIVE_REST_DECAY`** (`+35` risk) |
| **2. Smart-Charger `-dV` False Peak** | Charge `< 15 min`;<br>Charged `< 500 mAh` | Charge `< 20 min`;<br>Charged `< 1500 mAh` | • **`FALSE_PEAK_SHORT_CHARGE`** (`+35` risk)<br>• **`FALSE_PEAK_LOW_MAH`** (`+40` risk)<br>• **`HOT_CHARGE_RISK`** (skipped cooldown, `+20` risk) |
| **3. Ohm's Law DCIR & Peak Sag Prediction** | Good `≤ 120 mΩ`<br>High **`≥ 160 mΩ`**<br>Critical **`≥ 200 mΩ`**<br>Peak match draw **`18 A`**<br>Collapse warn **`< 9.2 V`** (safe `10.2 V`) | Good `≤ 22 mΩ`<br>High **`≥ 35 mΩ`**<br>Critical **`≥ 50 mΩ`**<br>Peak match draw **`120 A`**<br>Collapse warn **`< 8.0 V`** (safe `9.5 V`) | • **`HIGH_INTERNAL_RESISTANCE`** (`+35` risk, `WARN` grade)<br>• **`CRITICAL_INTERNAL_RESISTANCE`** (`+60` risk, **hard `FALSE CHARGE`**)<br>• **`IR_TREND_DEGRADATION`** (`≥ 1.5×` baseline IR & above Good threshold, `+25` risk)<br>• **`LOAD_VOLTAGE_COLLAPSE`** / **`BROWNOUT_SAG_RISK`** (loaded or predicted peak V below warn threshold, `+55` risk, **hard `FALSE CHARGE`**) |
| **4. Dead-Cell Signature** | Resting `READY` / `IN ROBOT` OCV in **`11.20V – 12.15V`** | Resting `READY` / `IN ROBOT` OCV in **`10.00V – 11.40V`** | • **`POSSIBLE_DEAD_CELL`** (`+60` risk, **hard `FALSE CHARGE`**)<br>*(Low OCV above dead-cell band but `< 12.4V` / `< 12.2V` adds `+25` risk)* |
| **5. Post-Match Collapse & Broken Match** | Post-match **`< 11.8V`**;<br>Linked match marked `isBroken` | Post-match **`< 11.9V`**;<br>Linked match marked `isBroken` | • **`POST_MATCH_COLLAPSE`** (`+30` risk, `WARN` grade)<br>• **`BROKEN_MATCH_LINKED`** (`+30` risk, `WARN` grade) |

### 7.3 Running Load Tests, Charge Completion & Post-Match Checks

1. **`Load Test (False-Charge)` Tab**:
   - Enter **`Rest OCV (V)`** and **`Loaded V`** across a known power resistor (default **`10Ω`**, or toggle **`Enter current (A) instead of Ω`** for tools like Battery Beak, or enter **`Or direct DCIR`** in `mΩ`).
   - Computes $R_{int} = \frac{V_{oc} - V_{load}}{I_{load}} \times 1000\ (\text{m}\Omega)$ and predicts peak match voltage $V_{pred} = V_{oc,\text{adjusted}} - I_{peak} \times \frac{R_{int}}{1000}$.
   - Clicking **`Save Load Test`** locks the first valid reading as `baselineIrMOhm` for future `+50%` degradation tracking and logs a `LOAD_TEST` sample.
2. **`Charge Complete` Tab**:
   - Enter **`Post-Charge V`**, **`Charged mAh`**, and **`Duration (min)`** (auto-prefilled from the `CHARGING` timer), then click **`Complete Charge`** to move the pack to `READY` and start the `30-min` surface-charge relaxation check.
3. **`Post-Match & Trend` Tab**:
   - Log **`Post-Match V`** and optional **`Match (e.g. Q12)`** after unloading a battery; automatically cross-references scouting `isBroken` records and appends to the **24-sample local sparkline**.

### 7.4 SOH % & Health Grade (`A / B / C / WARN`)

- **SOH (`5–100%`)**: Starts at `100%`, deducts up to `60%` for DCIR excess, plus penalties for dead-cell (`-45%`), load collapse (`-35%`), post-match collapse (`-20%`), IR trend degradation (`-15%`), and cycle wear (`min(15%, cycleCount × 0.6%)`).
- **Grades**: **`WARN`** (`FALSE_CHARGE`, `BROKEN_MATCH_LINKED`, `POST_MATCH_COLLAPSE`, or IR `≥` High threshold) · **`A`** (`SOH ≥ 82%`, `VERIFIED_REAL`, IR `≤` Good) · **`B`** (`SOH ≥ 62%`, risk `< 25`) · **`C`** (all remaining packs).

---

## 8. Smart Battery Recommendation & Next-Match `< 20m` Swap Countdown

### 8.1 Smart Recommendation Scoring

The **`Smart Recommendation`** card excludes `RETIRED`, `IN ROBOT`, uncooled `COOLDOWN`, and all **`FALSE CHARGE`** batteries, then scores remaining candidates by:
1. **Readiness**: `READY` (`+10,000`) > finished `CHARGING` (`+6,000`) > active `CHARGING` (`3,000 + pct × 15`) > cooled `COOLDOWN` (`+2,000`);
2. **Verification & Health**: `VERIFIED_REAL` (`+3,000`) > `UNVERIFIED` (`+1,200`) > `SUSPECT` (`+200`), plus health grade (`A/B/C`), `SOH × 10`, and `-25 × falseChargeRiskScore`;
3. **Headroom & Wear**: Higher predicted load voltage / OCV, lower DCIR, fewer cycles, and longer rest duration.

### 8.2 3-Tier Countdown & `< 20m` Swap Alert Triggers

- **3-Tier Time Source** (backed by 3-RTT `CalibratedMonotonicClock`):
  1. **Manual Timer** (`Manual Pace` countdown in minutes — highest priority);
  2. **Official FTC Schedule + Auto-Forecast Delay Predictor** (`startTime + delayOffsetMin`, clamped `-60..+180 min`):
     - Automatically detects live schedule drift (`Xm behind`) from official `actualStartTime` timestamps, computes exponentially recency-weighted field throughput **`Eff. %` & normalized `min/match vs sched`** (even across mixed Qual + Playoff slots), and strips sudden field reset/delay anomalies via **Tukey + MAD outlier rejection** (displaying **`N incident(s) excluded`**).
     - Enable **`Auto Forecast ON`** to automatically apply the predicted delay offset across both Pit Hub and the Schedule timeline in real time (or click **`Apply`** once on **`Est. Xm behind`** while keeping manual fine-tuning `-5m / -1m / 0m / +1m / +5m`).
  3. **Manual Match Pace** (fallback using **`Field Match #`** and **`Min/Match`** when official timestamps are unavailable).
- **Prep Phases**: **`Pit Window` (`≥ 20m`)** → **`Prep & Swap` (`8–20m`)** → **`Queueing` (`< 8m`)** (with **`On Deck`** preview and 1-click **`Whiteboard`** launch).
- **Red `< 20m Battery Swap Check` Alert**: Whenever remaining time drops below **20 minutes**, the countdown card and Fullscreen Pit Display flash a warning with a 1-click **`Swap {label}`** button if **any** of these 5 conditions hold:
  1. No battery is currently mounted **`IN ROBOT`**;
  2. The mounted battery is diagnosed as **`FALSE CHARGE`**;
  3. The mounted battery has health grade **`WARN`**;
  4. The mounted battery's `lastMatchKey` is already in your team's played matches;
  5. The latest played official match started **after** the mounted battery's `statusChangedAt` (meaning **it wasn't swapped after the previous match**).
