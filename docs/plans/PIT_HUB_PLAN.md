# Implementation Plan: Pit Hub — 队伍 3D CAD 交互展示、电池管理与赛程倒计时

> [!NOTE]
> 本计划已整合最新 3D 交互需求与确认边界：
> - **入口定位**：在 `EventView` 新增独立 Tab（`pitbox`，即 **Pit Hub / 队伍备战展台**），接入 `MobileBottomNav` 溢出菜单，并内置一键**全屏 Pit 展台模式（Fullscreen Pit Display）**。
> - **混合同步边界**：3D CAD 大文件、关节绑定与动作预设存本机 **IndexedDB / `localStorage`**（支持 `.pitbox.json` 单文件打包互传）；**电池台账**与**赛场延误偏移**通过 **TinyBase CRDT + WebRTC P2P + `event_crdt_state`** 在队内多设备间实时同步（零 Flyway 迁移，不拆独立关系表）。
> - **3D 核心交互升级（Phase 1 必含）**：除了 `.glb`/`.gltf`/`.fbx`/`.3mf`/`.stl`/`.obj` 加载与爆炸图外，首期直接纳入 **子系统隔离与幽灵透明透视（Ghost / X-Ray Focus）** 及 **机构运动学自由度（DOF 关节绑定：Hinge 旋转 / Slider 平移 + 实时滑块 + 动作预设平滑动画）**。

---

## 1. 整体架构与混合同步边界

```mermaid
flowchart LR
  subgraph LocalOnly["本机离线大资产与运动学配置 (不同步, 支持 .pitbox.json 导出)"]
    IDB["IndexedDB: sp27_cad_assets_v1\n(CAD 二进制模型 + 缩略图)"]
    LSL["localStorage: sp27_pitbox_local_v1_<eventId>\n(视角预设 / DOF 关节绑定 / 动作预设)"]
  end

  subgraph CrdtSynced["队内多端实时同步层 (TinyBase CRDT + WebRTC + event_crdt_state)"]
    BAT_TBL["CRDT 表: pit_batteries\n(电池状态 / 电压 / 内阻 / 循环计数)"]
    OPS_TBL["CRDT 表: pit_ops_state\n(delayOffsetMin / 节奏参数 / 目标队号)"]
  end

  subgraph ExistingCore["现有核心服务与 Stores"]
    REC["useRecordStore\n(officialMatches.startTime)"]
    SCHED["useScheduleStore\n(赛程 / 排班)"]
    PIT["usePitScoutStore\n(Pit 照片降级兜底)"]
    CLK["CalibratedMonotonicClock\n(防篡改物理时钟)"]
    AI["localStorage: sp27_ai_my_team_by_event\n(默认我方队号)"]
  end

  subgraph PitHub["Pit Hub 前端核心模块"]
    STORE["usePitBoxStore"]
    CAD["RobotCadStage (Three.js)\n+ cadParseWorker + cadKinematics"]
    BAT["batteryEngine.ts"]
    TMR["nextMatchEngine.ts"]
  end

  IDB --> CAD
  LSL --> STORE
  BAT_TBL <--> STORE
  OPS_TBL <--> STORE
  REC --> TMR
  SCHED --> TMR
  CLK --> TMR
  AI --> STORE
  PIT --> CAD
  STORE --> CAD
  STORE --> BAT
  STORE --> TMR
  TMR -- "< 20m 未换电触发警告" --> BAT
```

### 同步与离线设计依据（对齐 `CONTRACT.md §3`、`§10`、`§15`）

1. **CAD 资产与关节配置本地化（不走 WebRTC / CRDT）**：
   - `CONTRACT.md §3` 规定 DataChannel 单帧上限 `64 KiB`、CRDT 分片 `12 KiB`，5–50 MB 的 3D 模型绝不塞入 CRDT/P2P，统一存本机 **IndexedDB（`sp27_cad_assets_v1`）**；依赖模型节点层级的 DOF 关节绑定与动作预设随之存于 `localStorage['sp27_pitbox_local_v1_<eventId>']`，并通过 **`.pitbox.json`** 一键导出/导入，保证队内分享同一模型时连同关节配置与预设完整还原。
2. **电池与赛程偏移走 TinyBase CRDT（`pit_batteries` + `pit_ops_state`）**：
   - 新增两张轻量 CRDT 表后，直接复用现有 `webrtcCrdtSynchronizer.ts` 与 `PUT/GET /api/events/{eventId}/crdt-state`，**无需新增 `WebRtcMessage` 类型**。
   - **后端持久化定案（零 Flyway 迁移）**：延续 `CONTRACT.md §10.1` 中 `member_identities` 的快照持久化策略，`CrdtProjectionService.java` 已将整包快照存入 `event_crdt_state.crdt_snapshot_json`，无需拆出独立 Flyway 关系表，仅在非 Host 快照净化管线补充字段长度与数值范围钳位校验即可全队协同。
3. **零外部 CDN 依赖**：
   - `three` 及其 Loader（`GLTFLoader`、`FBXLoader`、`ThreeMFLoader`、`DRACOLoader`、`MeshoptDecoder`、`RoomEnvironment`）及离线 Draco 解码器通过 `cadModelLoader.ts` 抽象注册表统一封装并由 Vite 打包进本地静态产物，确保无网体育馆 PWA 与 JCEF 桌面端 100% 离线运行。

---

## 2. 子系统一：Three.js 3D CAD 交互、幽灵透视与机构运动学（Phase 1）

### 2.1 模型导入、格式兼容与节点路径索引
- **`.glb` / `.gltf` / `.fbx` / `.3mf`（主推格式 — 完整支持子系统隔离、爆炸图与 DOF 关节运动）**：
  - 保留 CAD 软件（Onshape / SolidWorks / Fusion 360）导出的装配体层级树（Node Hierarchy）与材质；其中 `.fbx` 通过 Three.js `FBXLoader` 解析并裁剪无关内置相机/灯光节点，`.3mf` 通过 Three.js `ThreeMFLoader` 解析并自动将 Z-Up 转为 Y-Up，两者均自动识别源单位（`cm`/`mm`/`in`/`m`）。
  - 加载完成后构建确定性 **`nodePath -> THREE.Object3D`** 映射（格式如 `Root/ElevatorGroup[0]/Carriage[0]`，通过同名兄弟索引消歧），**严禁使用每次重新生成变化的 `object.uuid` 持久化**，确保重启页面或通过 `.pitbox.json` 跨设备导入后所有隔离组、关节绑定与预设依然精准命中！
  - 支持本地 Draco / Meshopt 压缩解码（解码器放在 `frontend/public/decoders/`）。
- **`.stl`（Binary / ASCII）与 `.obj`（兼容格式）**：
  - 通过独立 **Web Worker（`cadParseWorker.ts`）** 后台解析三角面片、计算法线与包围盒尺寸，利用 `Transferable` (`ArrayBuffer`) 零拷贝回传主线程生成 `THREE.BufferGeometry`。
  - 自动底部归零对齐并赋予金属 PBR 材质；若检测到为无层级单体网格，UI 明确提示“当前为单体网格（STL/OBJ），如需子系统幽灵透视、爆炸图或关节动作请导入 `.glb`/`.gltf`/`.fbx`/`.3mf` 装配体”。
  - **面数保护**：超过 `250,000` 三角面弹出轻量化提醒。

### 2.2 子系统隔离与「幽灵透明透视（Ghost / X-Ray Focus）」
针对 FTC 机器人外壳/侧板遮挡内部走线、滑轨与传动齿轮的查看痛点设计：
1. **装配体结构树 + 3D 直接点选**：
   - 侧边提供可折叠「子装配体清单」（支持搜索、显示/隐藏单一部件、一键选中某子系统），同时支持直接在 3D 画布中点击任意 Mesh 自动定位其所属子系统节点。
2. **幽灵透明透视（Ghost / X-Ray Focus）渲染机制**：
   - 首次加载模型时通过 `WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>` 备份每个网格的原始材质引用，绝不原地篡改共享材质属性。
   - 当用户选定目标子系统并开启 **「幽灵透视 / 隔离（X-Ray Focus）」** 时：
     - **目标子系统子树**：保留原始高清晰材质（可选叠加轻微 `emissive` 边缘高亮提示选中态）；
     - **其余非目标 Mesh**：切换为复用的共享 Ghost 透视材质（`transparent: true, opacity: 0.14, depthWrite: false, color: #94a3b8` + 可选柔和线框轮廓），使外框侧板、护板瞬间半透明化，清晰透视内部的抬升滑轨、线缆通道、Odometry Pod 或齿轮咬合！
   - 退出隔离或关闭界面时，一键从 `WeakMap` 还原原始材质，并在 `onBeforeUnmount` 中统一 `dispose()` 临时创建的 Ghost 材质与几何资源。

### 2.3 机构运动学自由度（DOF 关节滑块 + 动作预设）
让导入的 3D 模型不仅能“静态炸开”，还能按真实机械运动约束“活起来”：

#### 2.3.1 关节绑定数据模型 (`CadJointBinding` & `CadPosePreset`)

```ts
export type CadJointType = 'hinge' | 'slider' // 旋转铰链 (度 deg) | 平移滑轨 (毫米 mm)
export type CadAxis = 'x' | 'y' | 'z' | 'custom'

export interface CadJointBinding {
  id: string
  name: string                     // 如 "主臂抬升铰链" / "二级滑轨行程"
  nodePath: string                 // 绑定的确定性节点路径，如 "Root/ArmPivot[0]"
  type: CadJointType
  axis: CadAxis
  customAxis?: [number, number, number] // 自定义单位方向向量（axis === 'custom' 时使用）
  pivotOffsetLocal?: [number, number, number] // 可选局部枢轴偏移（解决 CAD 导出轴心未归零）
  min: number                      // hinge: 最小角度(deg); slider: 最小位移(mm)
  max: number                      // hinge: 最大角度(deg); slider: 最大位移(mm)
  defaultValue: number             // 基准/初始值
  unitScaleFactor?: number         // 模型单位到 mm 的换算（默认随 glTF 1 unit = 1000mm）
}

export interface CadPosePreset {
  id: string
  name: string                     // 如 "收拢态 (Stowed)" / "吸球态 (Intake)" / "高位得分 (High Score)"
  jointValues: Record<string, number> // jointId -> 目标值
  transitionMs: number             // 平滑过渡时长（默认 650ms）
}
```

#### 2.3.2 运动学变换数学与避坑设计 (`cadKinematics.ts`)
1. **基准态快照（Rest Pose Snapshot）**：
   - 加载后记录每个被控节点在父坐标系下的原始 `restPos: Vector3` 与 `restQuat: Quaternion`。每次更新任何关节值，均从 `restPos / restQuat` 重新计算绝对变换，**彻底杜绝增量旋转累积浮点漂移**。
2. **自定义枢轴点旋转（Hinge Pivot Support）**：
   - 工程实践中最常见的问题是 CAD 导出 `.glb` 时转轴节点原点不在真实铰链孔中心。若用户通过「选点设轴心 / 微调枢轴偏移 $\vec{p}_{\text{pivot}}$」指定了旋转中心，则按轴角四元数 $q_{\Delta} = \text{Quat}(\hat{a}, \theta)$ 计算绕枢轴旋转后的位置与朝向：
     $$\vec{p}' = \vec{p}_{\text{pivot}} + q_{\Delta} \cdot (\vec{p}_{\text{rest}} - \vec{p}_{\text{pivot}}), \quad q' = q_{\text{rest}} \cdot q_{\Delta}$$
     （若为父空间轴向或局部空间轴向，提供「局部轴 / 父级轴」切换开关，覆盖绝大部分 CAD 装配层级习惯）。
3. **级联父子联动（Hierarchical Kinematics）**：
   - 由于直接修改 Three.js 场景树中对应 `Object3D` 的局部 `position` 与 `quaternion`，**多级机构天然支持级联跟随**！例如把「二段滑轨」设为「一段滑轨」的子节点、把「机械手腕」设为「机械臂」的子节点，拖动臂部滑块时，手腕会跟随整条机械臂同步抬起并保持自身相对角度。
4. **平移滑轨单位对齐（Slider Scale）**：
   - glTF 标准 `1 unit = 1 meter`（即 `1000 mm`），同时兼容按 `mm` 或 `inch` 导出的模型；导入面板提供模型单位选择（`m / mm / cm / in`），使滑块刻度真实显示毫米位移（如 `0 ~ 420 mm`）与角度（`-15° ~ 115°`）。
5. **交互方式：实时滑块 + 动作预设 + Pit 展台轮播**：
   - **关节调试面板**：支持新增/编辑关节（3D 画布直接点选部件自动填入 `nodePath`，并支持在选中部件表面点击定位枢轴点、显示红色/绿色/蓝色轴向箭头辅助线 `AxesHelper` / `ArrowHelper` 预览运动方向）。
   - **动作预设按钮栏**：一键点击「收拢 (Stowed)」「高位得分 (High Score)」等预设按钮，触发 Cubic Ease-In-Out 平滑动画同时驱动多个关节协同运动到目标姿态。
   - **与爆炸图解耦**：在 `RestPose -> DOF 关节变换 -> Explode 外扩位移` 管线中，若用户点击动作预设或拖动关节滑块且当前处于爆炸展开态，自动提示或平滑收拢爆炸度至 `0%`，确保运动学演示直观准确（也允许保留手动滑块叠加调试）。

### 2.4 基础渲染、镜头控制与性能防泄漏
- **镜头与视角**：`OrbitControls`（平滑阻尼、触控双指缩放/单指旋转），快捷视角 `等轴测 / 正 / 侧 / 俯 / 重置` + `Auto-Rotate`；在 Pit 全屏展台模式下支持「自动旋转 + 定时轮播动作预设（例如每 8 秒切换一次预设展示机械运动）」。
- **按需渲染（On-Demand Render）**：静止时停止 `requestAnimationFrame` 空转，仅在镜头阻尼、幽灵切换、关节动画插值或自动旋转开启时逐帧渲染，极大延长现场笔记本与平板电池续航。
- **WebGL 安全释放与降级**：`onBeforeUnmount` 彻底 `dispose()` 场景、材质（含 Ghost 缓存材质）、纹理与 Renderer；无 WebGL 或尚未导入 CAD 时优雅回退显示 `usePitScoutStore` 的 Pit 照片与文字参数。

---

## 3. 子系统二：电池管理辅助逻辑与状态显示（CRDT 同步）

### 3.1 CRDT 表结构：`pit_batteries` (`rowId = batteryId`)

| Cell ID | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `string` | 唯一标识（如 `bat_<uuid>`） |
| `eventId` | `string` | 所属赛事 ID（严格隔离校验） |
| `label` | `string` | 物理编号（如 `BAT-01`），<= 24 字符 |
| `tagColor` | `string` | 色标标识（`red` / `blue` / `green` / `amber` / `purple` / `slate`） |
| `status` | `string` | `'READY' \| 'IN_ROBOT' \| 'COOLDOWN' \| 'CHARGING' \| 'RETIRED'` |
| `voltageV` | `number` | 最近实测静态电压（如 `13.45`；未测为 `-1`） |
| `internalResistanceMOhm` | `number` | 可选 Battery Beak 内阻（mΩ；未测为 `-1`） |
| `cycleCount` | `number` | 本赛事累计上场循环次数（`>= 0`） |
| `lastMatchKey` | `string` | 最近使用场次徽章（如 `Q12` / `P4-1`，空为 `""`） |
| `statusChangedAt` | `number` | 状态变更物理时间戳（来自 `CalibratedMonotonicClock` epoch ms） |
| `cooldownMinutes` | `number` | 冷却保护时长（默认 `15` 分钟，钳位 `0..60`） |
| `chargeTargetMinutes` | `number` | 预计充满时长（默认 `45` 分钟，钳位 `10..180`） |
| `healthGrade` | `string` | `'A' \| 'B' \| 'C' \| 'WARN'` |
| `notes` | `string` | 简短备注（<= 160 字符） |
| `updatedBy` | `string` | 最后操作队员名 |
| `isDeleted` | `boolean` | 软删除墓碑标记（CRDT 规范禁止物理删行防幽灵回流） |

```mermaid
stateDiagram-v2
  [*] --> READY: "新建登记 / 满充下架"
  READY --> IN_ROBOT: "一键换电装车 (swapBatteryToRobot)"
  IN_ROBOT --> COOLDOWN: "下场冷却 (自动 cycleCount+1 与冷却倒计时)"
  COOLDOWN --> CHARGING: "冷却结束 / 上架充电"
  CHARGING --> READY: "充满下架 (可选录入静态电压)"
  READY --> RETIRED: "掉压/高内阻退役"
  COOLDOWN --> RETIRED: "异常故障退役"
  CHARGING --> RETIRED: "充电异常退役"
```

### 3.2 辅助决策与多端并发冲突处理 (`batteryEngine.ts`)
1. **冷却保护（Cooldown Guard）**：从 `IN_ROBOT` 卸下的电池自动进入 `COOLDOWN`（默认 `15 min`），冷却未满前不进入首选推荐，避免热电直接快充损伤寿命或充不满；紧急时支持手动跳过冷却。
2. **健康度自动预警**：登记电压 `< 12.60V`、内阻 `> 45 mΩ` 或关联场次在 `ScoutingRecord` 中标为 `isBroken === true` 时标为 `WARN` 提示复检。
3. **智能选电推荐（`recommendNextBattery`）**：过滤 `isDeleted`、`RETIRED`、当前 `IN_ROBOT` 与冷却中电池；优先 `READY`（静态电压高 > 健康度 `A>B>C` > 当前赛事 `cycleCount` 较少均衡磨损），并给出可解释推荐语（如 `推荐 BAT-03 · 13.52V · 满电静置 · 本场仅用 1 次`）。
4. **一键原子换电与并发冲突裁决**：在单次 `store.transaction()` 内原子将旧 `IN_ROBOT -> COOLDOWN` 并把新电池置为 `IN_ROBOT`。若双端离线并发导致出现 2 块 `IN_ROBOT`，按 `statusChangedAt` 最新为主并在界面弹出冲突核对条提示。

---

## 4. 子系统三：下一场比赛时间与倒计时联动（CRDT 同步偏移）

### 4.1 CRDT 表结构：`pit_ops_state` (`rowId = 'ops'`)

| Cell ID | 类型 | 说明 |
| :--- | :--- | :--- |
| `eventId` | `string` | 所属赛事 ID |
| `targetTeamNumber` | `number` | 看板关注队号（`0` 表示跟随 `sp27_ai_my_team_by_event`） |
| `delayOffsetMin` | `number` | 赛场延误/提前偏移分钟数（钳位 `-60..180`，默认 `0`） |
| `manualCurrentMatchNum` | `number` | 无官方时间兜底时，当前场上正打场次号 |
| `avgMatchIntervalMin` | `number` | 无官方时间兜底时，单场平均间隔分钟数（默认 `7`） |
| `manualTargetEpochMs` | `number` | 纯手动倒计时目标时间戳（`0` 表示未启用） |
| `updatedBy` | `string` | 最后校准队员名 |
| `updatedAt` | `number` | 最后校准时间（epoch ms） |

### 4.2 赛程解析、校准与换电提醒 (`nextMatchEngine.ts`)
1. **定位我方下两场比赛**：合并 `recordStore.officialMatches`（含 `startTime`）与 `scheduleStore.schedules`，严格依据 `CONTRACT.md §11` 以 `scores === null` 判定未完赛，按 `(QUALIFICATION -> PLAYOFF, series ASC, matchNum ASC)` 筛选 **Next** 与 **On-Deck** 场次（展示红蓝方站位与队友/对手，支持跳战术白板）。
2. **物理时钟与延误偏移**：通过 `CalibratedMonotonicClock` 读取时间，叠加全队同步的 `delayOffsetMin` 计算 `effectiveStartMs`；提供基于最近已完赛场次 `startTime` 的参考滞后提示，以及无官方时间时的手动节奏估算兜底。
3. **三段式备战状态与电池强联动**：
   - `> 20 min`：整备与充电窗口；
   - `8 ~ 20 min`：检测当前是否未换电（无 `IN_ROBOT` 或当前电池 `lastMatchKey` 为已打完场次）或电量警告，弹出醒目换电提醒并联动展示推荐电池；
   - `< 8 min`：**Queueing Now** 高对比脉冲检录态。

---

## 5. UI 双形态与交互布局

1. **工作台模式（Workbench Mode）**：
   - **桌面端**：左区 `60%` 为 `RobotCadStage`（顶部视角与 Ghost/X-Ray 隔离按钮、右侧抽屉含「装配体树 / 关节运动 DOF 滑块与预设 / 爆炸图」、底部实时尺寸与关节预览提示）；右区 `40%` 为「下一场倒计时卡 + 推荐换电卡 + 电池台账列表」。
   - **移动端**：纵向卡片流，3D Canvas 带手势锁防止上下滑屏误触，关节滑块与预设按钮触控热区 `>= 44px`。
2. **全屏 Pit 展台模式（Fullscreen Pit Display Mode）**：
   - 一键隐藏操作编辑控件与顶栏，放大队号、机器人名、自动旋转 + 预设轮播的 3D 模型、下一场倒计时与车上电池就绪条。

---

## 6. 提议变更文件清单 (Proposed Changes)

### 6.1 核心类型、运动学与存储
- `[NEW] frontend/src/types/pitBox.ts`：定义 `CadAssetMeta`、`CadJointBinding`、`CadPosePreset`、`BatteryAsset`、`PitOpsState`、`PitBoxPackageFile`（`.pitbox.json` 含模型元数据、关节绑定、动作预设与可选内嵌模型）。
- `[NEW] frontend/src/services/cadAssetStorage.ts`：IndexedDB `sp27_cad_assets_v1`（二进制读写、SHA-256 去重、按 `eventId` 清理与内存 fallback）。
- `[NEW] frontend/src/utils/cad/cadParseWorker.ts` & `cadWorkerRunner.ts`：STL/OBJ 后台 Worker 解析器与几何统计。
- `[NEW] frontend/src/utils/cad/cadKinematics.ts`：纯 TS（可无 DOM 单测）确定性 `nodePath` 索引、Rest Pose 快照管理、Hinge 绕自定义枢轴旋转 / Slider 平移计算、动作预设插值器及 `Explode` 合成管线。
- `[NEW] frontend/src/utils/pitbox/batteryEngine.ts` & `nextMatchEngine.ts`：纯 TS 电池状态机/推荐引擎与倒计时/换电警告引擎。
- `[NEW] frontend/src/stores/pitBox.ts` (`usePitBoxStore`)：本地 CAD 与运动学持久化、`sp27_pitbox_local_v1_<eventId>`、`.pitbox.json` 导出导入（`triggerFileDownload`）、以及 `pit_batteries` / `pit_ops_state` 的 CRDT 双向桥接。

### 6.2 CRDT 同步扩展（对齐 `CONTRACT.md §10`）
- `[MODIFY] frontend/src/services/crdt/schema.ts`、`crdtStoreBridge.ts`、`frontend/src/views/useEventWebRtcBridge.ts`：注册 `PIT_BATTERIES` 与 `PIT_OPS_STATE` 两表及 diff-on-write 同步。
- `[MODIFY] Backend/src/main/java/com/bear27570/app/service/CrdtProjectionService.java`：为 `pit_batteries` 与 `pit_ops_state` 增加非 Host 字段长度与数值范围净化（保持全队协同可写）。

### 6.3 UI、依赖打包与契约文档
- `[MODIFY] frontend/package.json` & `frontend/vite.config.ts`：安装 `three`、`@types/three`，配置 `three` 独立分包及 `frontend/public/decoders/` 本地离线解码器预缓存。
- `[NEW] frontend/src/components/pitbox/{PitBoxView,RobotCadStage,CadKinematicsPanel,BatteryManagerPanel,NextMatchCountdownCard}.vue`（及对应 CSS）。
- `[MODIFY] frontend/src/stores/navigation.ts`, `frontend/src/views/useEventTransitions.ts`, `frontend/src/views/EventView.vue`, `frontend/src/components/common/MobileBottomNav.vue`, `frontend/src/stores/events.ts`：Tab 入口注册与赛事删除清理。
- `[MODIFY] frontend/src/locales/{en,zh}.json` & `CONTRACT.md`：双语词条与 `§0` / `§10` / `§16` 契约同步。

---

## 7. 验证与交付计划 (Verification Plan)

1. **运动学、Ghost 隔离与核心逻辑单测（Vitest）**：
   - `cadKinematics.test.ts`：验证 `nodePath` 同名兄弟消歧、Rest Pose 多次调节零漂移、Hinge 绕自定义枢轴旋转坐标精度、Slider 单位缩放与多预设插值收敛。
   - `RobotCadStage.test.ts`：验证 Ghost / X-Ray Focus 开启后目标子树保留原材质、非目标 Mesh 切换为共享 Ghost 材质、关闭后从 `WeakMap` 100% 恢复原材质；验证无 WebGL 降级与 `onBeforeUnmount` 完整 `dispose()`。
   - `batteryEngine.test.ts` & `nextMatchEngine.test.ts`：验证电池推荐排序、冷却拦截、双 `IN_ROBOT` 冲突检测、以及 `scores === null` 跳过、`delayOffsetMin` 偏移与 `< 20m` 换电警告边界。
   - `pitBoxCrdtSync.test.ts`：验证 `MergeableStore` 并发修改电池单元格合并、以及 CAD 与关节大配置严格不进入 CRDT 快照。
2. **后端契约单测（JUnit）**：
   - 验证 `CrdtProjectionService` 对含 `pit_batteries` / `pit_ops_state` 快照的落盘读写与非法字段钳位。
3. **全量构建与离线门禁**：
   - `cd frontend && npm run type-check`
   - `cd frontend && npm run test:coverage`（满足 `statements >= 77%`, `lines >= 77%`）
   - `cd frontend && npm run build` & `npm run build:pwa`
   - `cd Backend && mvn test`（满足 JaCoCo `LINE COVEREDRATIO >= 0.76`）
4. **真机与 JCEF 桌面端联调**：
   - 导入带多级子装配体的真实 `.glb` 机器人模型：实测子系统幽灵透视穿透查看内部结构、绑定抬升滑轨（Slider）与机械臂（Hinge）自由度并配置「收拢 / 高位得分」动作预设流畅动画；
   - PC Host + 手机 WebRTC 联调验证换电与延误校准多端实时同步及断网重启 PWA 离线加载。
