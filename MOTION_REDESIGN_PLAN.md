# Liquid Motion v2 — 全局液体动效重设计执行计划

> 状态：**已确认，待执行**（2026-12-10）
> 用户已拍板：① 删除主 Tab 高光条上方的淡绿色圆角底块 `.tab-active-bg`；② 弹窗从**点击位置**绽放；③ 大弹窗入场 **680ms** 可接受。
> 执行时严格遵守仓库 [`AGENTS.md`](AGENTS.md) 第 5 条动效铁律与第 0 条契约同步要求。

---

## 0. 设计语言：实心液体（Solid Liquid）

**学液态的物理感，不学 iOS 液态玻璃的材质感。**

| 允许（液体感来源） | 禁止 |
|---|---|
| 前缘先走、尾缘后跟（表面张力拉伸） | `backdrop-filter` 磨砂 / 半透明玻璃底 |
| 运动中圆角增大、落定恢复（水滴化） | 镜面高光、反光描边、内发光 |
| 落定轻微挤压回弹（scaleX/scaleY 互补 ≤ 4%） | 高饱和发光外晕（信号绿 `#39FF14` 仅作点缀） |
| `clip-path` 从触发点流出 / 收回 | SVG `goo` 滤镜 |
| ≤ 3px 微模糊作为"液面虚化" | 改动按钮的实心填充外观 |

**硬约束（逐条自检）**：
- 可见时长 ≥ 200ms（`delay`/`stagger` 不计）；豁免必须写 `motion-exempt: <原因>`。
- 只动 `transform` / `opacity` / `clip-path` / `≤3px blur`。不动 `width/height/top/left/stroke-dashoffset/background-position`。VT group 的 `width/height` 由浏览器合成层承载，属既有允许用法。
- 页面 / 抽屉 / 弹窗弹簧 bounce ≤ 0.04，小胶囊 / 指示器 ≤ 0.14。
- `prefers-reduced-motion: reduce`：CSS 降级为 ≤ 200ms 纯 opacity，JS / VT 直接跳过（`canUseViewTransition()` 已内置）。
- VT 期间整页不可交互，所以计分连击、拖拽、PhaseCycleTracker 靶区、CAD、语音 orb **禁止使用 VT**。
- 局部 VT 必须走 `runLocalViewTransition`（自动写 `data-vt-scope="local"`）。

---

## 1. 基础设施（Phase 1，其余阶段依赖）

### 1.1 `frontend/src/utils/motion.ts` 新增令牌
```ts
export const EASE_LIQUID: [n,n,n,n]      = [0.65, 0, 0.35, 1]   // 尾缘跟随 / 对称流动
export const EASE_LIQUID_LEAD: [n,n,n,n] = [0.2, 0.9, 0.1, 1]   // 前缘冲刺
export const EASE_BLOOM: [n,n,n,n]       = [0.16, 1, 0.3, 1]    // 弹窗绽放（长尾减速）

export const SPRING_LIQUID = { type: 'spring', visualDuration: 0.36, bounce: 0.1 }   // 指示器/胶囊

export const LIQUID_MS = {
  tab: 560,          // 主 Tab 下划线 + 内容帘幕
  tabContentDelay: 60,
  split: 520,        // Single↔Alliance 分裂/融合
  modal: 680,        // 大弹窗绽放
  modalSmall: 440,   // 确认类小弹窗
  sheet: 520,        // 底部面板 / 侧抽屉
  exit: 260,         // 统一出场（快出）
  stagger: 60,       // 弹窗子元素
  listStagger: 40,   // 列表首屏
  listStaggerMax: 8  // 超过 8 项不再递增延迟
} as const
```
同时**改写**既有预设：
- `MODAL_CARD`：`initial: false`。入场交给 `v-liquid-bloom`，避免 motion-v 和 WAAPI 同时写 transform。`exit` 改为 `{ opacity: 0, scale: 0.94, filter: 'blur(2px)' }`，`transition: { duration: 0.26, ease: EASE_LIQUID }`。
- `MODAL_BACKDROP`：入场 0.32s，出场 0.26s。保持实心深色 tint，不加磨砂。
- `SHEET_BOTTOM` / `DRAWER_RIGHT`：见 §5.3。

### 1.2 `frontend/src/assets/main.css` 同步 CSS 变量
`--motion-ease-liquid`、`--motion-ease-liquid-lead`、`--motion-ease-bloom`、`--motion-liquid-tab: 560ms`、`--motion-liquid-modal: 680ms`、`--motion-liquid-exit: 260ms`，并在 reduced-motion 块中覆盖为 200ms。

### 1.3 新建 `frontend/src/utils/liquidOrigin.ts`
- 在 `main.ts` 中调用一次 `installLiquidOriginTracker()`：`document.addEventListener('pointerdown', …, { capture: true, passive: true })`，记录 `{ x, y, t }`。
- `consumeLiquidOrigin(maxAgeMs = 800): { x, y } | null`：超过 800ms 或键盘触发（`keydown` Enter/Space 后清空）时返回 `null`，调用方退回到视口中心。
- **Why**：弹窗的挂载点和触发按钮往往跨组件或在 Teleport 里，逐个传坐标会侵入几十个调用方，全局捕获零侵入。

### 1.4 新建指令 `frontend/src/directives/liquidBloom.ts`（全局注册为 `v-liquid-bloom`）
参数：`v-liquid-bloom="'large' | 'small'"`，默认 `'large'`。
mounted 时执行：
1. 读取 `consumeLiquidOrigin()` 与卡片 `getBoundingClientRect()`，把原点**钳制到卡片边界内**，得到 `(ox, oy)`。若原点在卡片外，另算位移向量 `d = (原点 − 卡片中心) × 0.12`。
2. 卡片 WAAPI（`large` 680ms / `small` 440ms，`EASE_BLOOM`，`fill: 'none'`）：
   - `clip-path: circle(0px at ox oy)` 变为 `circle(R at ox oy)`，`R` 取原点到最远角的距离加 2px；
   - `transform: translate(d) scale(0.9)` 经 60% 处的 `scale(1.012)` 回到 `translate(0) scale(1)`；
   - 圆角由 `48px` 收到自身 `border-radius`（只在 clip-path 的 `round` 上体现，不改布局）。
3. 仅 `large`：`[data-bloom-item]` 子元素在卡片动画开始 180ms 后依次播放 `y: 10 → 0`、`blur 3px → 0`、`opacity 0 → 1`，每个 360ms，间隔 60ms，最多 6 个。
4. 返回的 Animation 实例挂在元素上；unmounted 或出场时 `cancel()`，保证可打断。
5. `isReducedMotionPreferred()` 为真时什么都不做，交给 motion-v 的 opacity 兜底。

### 1.5 `frontend/src/utils/viewTransition.ts`
- `LocalTransitionType` 增加 `'scout-split' | 'scout-merge' | 'image-zoom'`。
- 新增 `liquidDragFrames(oldRect, newRect, opts)`：返回"前缘先走、尾缘后跟、落定回弹"的 4 段 group 关键帧，供 Tab、Playoff 子 Tab、模式胶囊复用（见 §2.2 的具体数值）。

---

## 2. 主 Tab 切换重做（Phase 2）

涉及文件：`views/EventView.vue`、`views/EventView.css`、`views/useEventTransitions.ts`、`App.vue`（VT 样式段 L481-530）。

### 2.1 删除色块（退役，真删除）
- 删掉 `EventView.vue` L607-614 的 `<motion.span class="tab-active-bg" layout-id="event-tab-active-bg">`。
- 删掉 `EventView.css` 中的 `.tab-active-bg` 规则。
- 删掉 `useEventTransitions.ts` 里 `oldPillEl/oldPillRect/newPillEl` 及 `event-tab-pill` 动画分支。
- 删掉 `App.vue` 里 `::view-transition-*(event-tab-pill)` 规则。
- 交付前对 `frontend/src` 生产代码 `grep -r "tab-active-bg\|event-tab-pill\|event-tab-active-bg"`，结果须为 0。

### 2.2 下划线：液滴拖拽（VT group `event-tab-underline`）
设旧线 `[L0,R0]`、新线 `[L1,R1]`，前进方向为向右（向左对称）。总时长 `LIQUID_MS.tab = 560ms`，关键帧（`easing: linear`，各段自带缓动）：

| offset | 左缘 | 右缘 | 线厚 scaleY | 段缓动 |
|---|---|---|---|---|
| 0 | L0 | R0 | 1 | — |
| 0.42 | L0 + (L1−L0)·0.18 | R1 | 1.5 | `EASE_LIQUID_LEAD` |
| 0.82 | L1 − 2px | R1 + 2px（超出 1.04） | 1.1 | `EASE_LIQUID` |
| 1 | L1 | R1 | 1 | `EASE_OUT` |

- 跨越 n 个 tab 时，第 0.42 帧的尾缘比例 `0.18` 按 `max(0.08, 0.18 − 0.02·(n−1))` 递减，距离越远拉得越长。
- 线厚只通过 `::view-transition-image-pair` 的 `scaleY` 实现，不改 `height`。

### 2.3 内容区：液体帘幕（替换现有圆形 clip）
- `old(event-content)`：280ms，`EASE_OUT`。`opacity 1→0`，`translateX(-dir·12px)`，`scale 0.985`，`blur 0→3px`。看起来像沉下去。替换 `App.vue` 里的 `tab-content-out-*` keyframes。
- `new(event-content)`：560ms，delay 60ms，`EASE_BLOOM`。
  - `clip-path: inset(0 calc(100% − X − 24px) 100% calc(X − 24px) round 28px)` → `inset(0 0 0 0 round 0px)`，`X` 为新下划线中心相对内容区左缘的坐标，帘幕从落点向两侧、向下流开；
  - 同时 `translateX(dir·16px → 0)`、`blur 3px → 0`、`opacity 0.4 → 1`。
- 移动端或 tab 栏不可见时，`X` 取中心，自底部 `inset(100% …)` 向上流开（对应底部导航位置）。

### 2.4 可打断 & 降级
- VT 进行中再次点击：`runLocalViewTransition` 已会 `skipTransition()`。`tabVtActive` 立即复位，下划线 `motion.div` 恢复 `SPRING_LIQUID` 的 layoutId 动画，从当前落点继续，不卡帧。
- 不支持 VT 时：下划线用 `SPRING_LIQUID`，内容区沿用 `createDirectionalSwap`，距离 22 改为 18，`transition` 改为 `{ duration: 0.32, ease: EASE_BLOOM }`。

### 2.5 同语言扩展到其它 Tab 组
- **`PlayoffSimulatorView.vue` 子 Tab（L537-552）**：为全局一致，**同样删除 `po-seg-active-bg` 色块**，只保留 `po-seg-indicator`，并把它的 `transition` 换成 `SPRING_LIQUID` 加落定 squish（`scaleX [1,1.08,1]`、`scaleY [1,0.85,1]`，320ms）。这里不用 VT（避免嵌套抢占主 Tab VT），内容区 `MotionPresence`（L744）切到 `createDirectionalSwap` 的新参数。
- **`MobileBottomNav.vue` 激活点 `mobile-nav-active-dot`**：改用 `SPRING_LIQUID`。移动期间用 motion-v 关键帧把点拉成胶囊（`scaleX [1, 2.6, 1]`，前 40% 拉长），到位后回圆。图标 `:active` 时 `scale 0.9`，200ms。
- **`MobilePhaseWizardForm.vue` 步骤环 `mobile-wizard-active-ring`**：同样使用液滴拖拽弹簧；步骤内容区按 `stepDirection` 使用 §2.3 的帘幕参数（motion-v 版本，不用 VT，因为向导内有输入框焦点）。

---

## 3. Single ↔ Alliance 液体分裂 / 融合（Phase 3）

涉及文件：`components/scouting/ScoutingForm.vue`（L586-685）、`ScoutingForm.css`、`App.vue`（liquid VT 规则段）。

- 两个 `.team-column` 绑定 `:style="{ viewTransitionName: \`scout-team-${index}\` }"`，并加 `view-transition-class: liquid-piece`，复用 `App.vue` L335-347 的 local 规则。
- 模式按钮的点击处理不再直接赋值 `scoutMode`，改为调用 `switchScoutMode(next)`：
  - **single → alliance**：`useLiquidMorph().split({ type: 'scout-split', anchorEl: team0Ref, pieces: () => [team0El, team1El], duration: LIQUID_MS.split, update })`。
    - Team 2 的 group 从 Team 1 卡片**右缘一条 24px 宽、全高的竖条**起步（不从整张卡片矩形起步，否则像复制粘贴），途中圆角变为 999px，最后长成卡片矩形。
    - Team 1 自身矩形收窄，同时在 `image-pair` 上做一次 `LIQUID_PUSH`（scaleX 1→0.97→1，scaleY 1→1.02→1）。
  - **alliance → single**：`merge`。Team 2 收成水滴（圆角 999px，尺寸缩到 24px 竖条）后被吸进 Team 1 右缘，Team 1 展宽并反冲。
  - **窄屏**（两列纵向堆叠，即 `team1.top > team0.bottom − 4`）时，竖条改为 Team 1 **底缘**的横条，方向自动按矩形关系计算，不写死。
- 模式胶囊 `scouting-mode-pill` 在 `liquidActive` 期间用 `VT_INSTANT_TRANSITION`，并临时挂 `view-transition-name: scout-mode-pill`，套 `liquidDragFrames`，与卡片分裂同节拍。
- `MotionPresence` 中 Team 2 自身的 `initial / exit` 在 VT 可用时置为 `false / undefined`，避免和 VT 双重动画；不支持 VT 时保留现有 x 位移方案作为降级。
- 编辑模式（`editRecord`）下按钮已禁用，不进入此路径。

### 3.1 顺带：红 / 蓝 SPDT 开关
- `.spdt-thumb` 移动时做液滴拉伸：CSS `transition: transform 360ms var(--motion-ease-liquid)`，再在 `pos-red ↔ pos-blue` 切换时加一段 keyframes（`scaleX 1 → 1.35 → 1`）。
- 表单整体的联盟色从直接换色改为 **tint 层渐变**：给 `.scouting-wrapper` 加一个 `::before` 色彩层，红、蓝两层用 opacity 交叉淡入淡出（320ms），不改按钮实心色。

---

## 4. 弹窗、抽屉、面板：液体绽放（Phase 4）

### 4.1 大弹窗（`v-liquid-bloom="'large'"`，680ms + stagger）
`OfflineSyncModal`、`MobileQrModal`、`SasVerificationModal`、`SessionConflictModal`、`AiSettingsModal`、`CustomFieldsManagerModal`、`ScheduleImportModal`、`ScheduleAuditModal`、`QrScannerModal`、`DashboardView`（创建 / 加入等 9 处 modal-card）、**`PlayoffMatchInspectorModal`**（当前零动效，补上 backdrop、卡片、exit 全套）。

每个弹窗把 **标题区、主体、操作区** 标为 `data-bloom-item`（最多 6 个）。

**特效加料**（仍不加玻璃，不加发光）：
- `MobileQrModal`：卡片绽放结束（680ms）后，二维码图块以 `clip-path: circle(0 at 50% 50%)` → `circle(75%)` 从中心"显影"，420ms，`EASE_BLOOM`。
- `SasVerificationModal`：SAS 校验码字符逐个"滴落"，`y: -8 → 0`、`opacity`，每个间隔 50ms，每个 300ms。
- `OfflineSyncModal`：同步进度条改为 `transform: scaleX` 驱动（属于实时数据跟随，标注 `motion-exempt`），完成时整条做一次 `scaleY [1, 1.6, 1]` 的液面回弹（320ms）。
- `SessionConflictModal`：两份冲突数据的卡片从中线向两侧"分裂"弹出（x ±16 → 0，stagger 80ms）。

### 4.2 小弹窗（`v-liquid-bloom="'small'"`，440ms，无 stagger）
`ConfirmModal`、`TakeoverPromptModal`、`RenameModal`、`SendMessageModal`。
- `RenameModal`、`TeamDetailDrawer` 目前用的是原生 `<Transition>`，改为 `MotionPresence` 加指令；同步更新 `RenameModal.test.ts`。

### 4.3 底部面板 & 侧抽屉（`SHEET_BOTTOM` / `DRAWER_RIGHT` 改写）
- **SHEET_BOTTOM**（`MobileBottomNav` 的"更多"面板、`PitScoutFormDrawer` 移动端）：`y: 100% → 0`，`SPRING_CRISP`（bounce 0.04）。挂载时 WAAPI 给面板上沿做 `clip-path: inset(0 round 40px 40px 0 0)` → `inset(0 round 20px 20px 0 0)` 与 `scaleY 1.03 → 1`（`transform-origin: bottom`），520ms，表现表面张力。内部列表项 stagger 40ms。
- **DRAWER_RIGHT**（`AiCopilotDock`、`AiThreadSidebar`、`PitScoutFormDrawer` 桌面端、`TeamDetailDrawer`）：`x: 100% → 0`，再加左缘圆角 `clip-path inset(0 0 0 0 round 40px 0 0 40px)` → `round 16px 0 0 16px`，看起来像左缘先鼓起再贴平，520ms。
- 出场统一 260ms，`EASE_LIQUID`。

### 4.4 图片预览：共享元素放大（VT）
- `ImagePreviewModal`：点击缩略图时调用 `runLocalViewTransition({ type: 'image-zoom' })`，缩略图与大图共享 `view-transition-name: image-zoom-<id>`，group 从缩略图矩形流到全屏，圆角 `12px → 0`，600ms，`EASE_BLOOM`；关闭时反向，360ms。
- 触发源：`PitScoutView` / `TeamRosterCard` / `TeamPitProfileCard` 中的图片缩略图。

### 4.5 Popover / 下拉
`POPOVER_DROP` / `POPOVER_RISE` 增加 `clipPath: 'inset(0 0 100% 0 round 14px)' → 'inset(0 0 0% 0 round 10px)'`，从触发器方向流出；`transformOrigin` 统一由调用方设置到触发器一侧。覆盖 `AiModelChipInput`、`AiModelQuickSwitcher`、`AiTeamHoverCard`、`RankingsTableToolbar`、`AiChatComposer`。

---

## 5. 动画覆盖率补齐（Phase 5）

### 5.1 全局交互基线（`main.css`）
- 实心按钮（`.btn`、`button:not(.tab-btn):not(.nav-item-btn)` 等主类）：`:active { transform: scale(0.97) }`，回弹 200ms `--motion-ease-out`。hover 只调整填充亮度（`color-mix` 加 6% 白），**外观、颜色体系不变**。
- 输入框 focus：用 `::after` 伪元素做描边环，`opacity 0 → 1` 加 `scale(1.04 → 1)`，220ms，表现成收拢感。
- 复选框 / 开关 thumb：移动期间 `scaleX 1.25`，320ms，`--motion-ease-liquid`。

### 5.2 列表与数据
| 位置 | 动效 | 约束 |
|---|---|---|
| `HistoryList` 记录行 | 首屏 stagger 浮现（y 8→0、opacity），删除时 `LIQUID_BUD.exit` 收成水滴，其余行 `layout` 补位 | 仅首屏与用户增删触发，CRDT 同步刷新**不触发** |
| `RankingsTable` 排序 | 点击表头后行用 `layout="position"` FLIP 重排（SPRING_PAGE），排序箭头用 `ICON_SWAP` | 只对视口内前 40 行启用 layout，其余瞬切（性能） |
| `DashboardView` 赛事卡片 | 首屏 stagger 40ms；新建卡片从"创建"按钮位置液体芽生（`LIQUID_BUD`） | — |
| `TeamDetailView` 比赛卡片 | 首屏 stagger | — |
| `EventScoutsPanel` / `InboxWidget` 列表 | 增删 `LIQUID_BUD` + `layout` | 实时在线状态变化只换徽章 `ICON_SWAP` |
| `PlayoffBracketTree` | 每列（round）依次 `clip-path inset(0 100% 0 0)` → `inset(0)` 流入，列间延迟 70ms；重新模拟后胜者路径连线用同样的 clip-path 揭开 | 不动画 SVG `d` / `stroke-dashoffset` |
| `PlayoffProbabilityMatrix` | 首次渲染按对角线 stagger（每格 opacity + scale 0.9→1，延迟 `(r+c)·18ms`，上限 400ms） | 数据重算时只做 opacity 交叉淡化 |
| `PlayoffScheduleTimeline` / `PlayoffAlliancePathView` | 首屏 stagger | — |
| 数值类指标（排名分、倒计时外的统计数） | 用现有 `useTween` 做数字滚动，360ms | 属于数据跟随，标注 `motion-exempt` |

### 5.3 状态反馈
- **ScoutingForm 提交**：
  - 成功时按钮内以点击点为圆心 `clip-path: circle()` 灌满成功色（420ms），图标 `ICON_SWAP` 变为 ✓，2s 后回流；
  - 失败时按钮横向摆动 `x: [0,-6,6,-4,4,0]`，360ms，只改 transform。
- **Toast**（`ToastProvider`）：入场从顶部中心"滴落"，`clip-path: circle(0 at 50% 0)` → `circle(150% at 50% 0)` 加 `y -18 → 0`，440ms，`EASE_BLOOM`；出场收回成顶部一点，260ms。
- **空态 / 加载态**：空态插画与文案 `INLINE_REVEAL`；加载占位改为 opacity 呼吸（1.2s，0.5↔1），不做扫光（扫光属于玻璃高光语言）。

### 5.4 路由级
- Dashboard 赛事卡片 → EventView（既有 `event-card-<id>` 共享转场，`App.vue` L286-296）：group 动画加圆角 `16px → 0`，并改用 `EASE_BLOOM`，时长 400 改为 520ms；EventView 顶栏、tab、内容的 `forward` 入场改为 60ms 阶梯 stagger。
- Login → Dashboard：沿用现有 page-view，`forward` 入场加 `blur 3px → 0`。

### 5.5 明确不加（克制清单）
计分加减 / HIT-MISS 靶区（只保留已有 200ms 按压）、白板拖拽、CAD 关节、语音 orb、表格滚动、实时同步驱动的数据刷新、输入时逐字反馈。

---

## 6. 测试与验证（Phase 6，每个 Phase 完成后执行对应部分）

### 6.1 单测（vitest）
| 文件 | 断言（还原旧实现时必须变红） |
|---|---|
| `__tests__/liquidAndTabTransitions.test.ts` | 先断言 tab 栏已挂载、激活按钮存在（正向前提），再断言 `.tab-active-bg` 数量为 0、DOM 中不存在 `event-tab-pill`；切换后 `animate` 被调用，pseudo 为 `::view-transition-group(event-tab-underline)` 和 `::view-transition-new(event-content)`，且下划线关键帧数为 4 |
| 同上 | ScoutingForm 切 alliance 时 `startViewTransition` 被调用，`data-transition-type === 'scout-split'`，且两个 `scout-team-*` 都拿到了 group 动画；不支持 VT 时 Team 2 正常渲染（降级可用） |
| 新增 `__tests__/liquidBloom.test.ts` | 模拟 pointerdown(120,80) 后挂载弹窗：卡片 `animate` 关键帧首帧 `clipPath` 含钳制后的坐标；`small` 不对 `[data-bloom-item]` 调用 animate；reduced-motion 下不调用；超过 800ms 的旧原点退回中心 |
| `__tests__/viewTransition.test.ts` | `liquidDragFrames` 的 4 帧数值；新 type 能正确写入和清理 dataset |
| `__tests__/RenameModal.test.ts`、`detailAndAiAnimations.test.ts` | 迁移到 MotionPresence + 指令后的结构 |
| `motionDurationFloor.test.ts` | 新增常量、CSS 变量全部 ≥ 200ms，豁免项带注释 |
| PlayoffSimulatorView 相关测试 | `po-seg-active-bg` 数量为 0（退役防回归） |

### 6.2 命令（在 `frontend/` 下，留存完整原始输出）
```
npm run type-check
npx vitest run
npm run build-only
```

### 6.3 真实浏览器自走（chrome-devtools MCP，dev server）
1. 桌面 1440×900：依次点遍全部主 Tab（含跨 5 个 tab 的跳转），每次截中间帧；连续快速点击 3 个 tab，验证可打断、不冻结。
2. Scout 页：Single → Alliance → Single，截分裂中帧；窄屏 768px 再测纵向分裂。
3. 依次打开 OfflineSync、MobileQr、Confirm、PlayoffMatchInspector、ImagePreview，验证从点击点绽放；用键盘 Enter 打开 Confirm，验证从中心绽放。
4. 移动视口 390×844：底部导航液滴、"更多"面板、向导步骤切换。
5. Performance trace：以上流程中不得出现 > 50ms 的 Long Task，或者明确列出；动画期间无 Layout/Paint 风暴（只允许 Composite）。
6. 模拟 `prefers-reduced-motion: reduce` 复测 1、3：VT 被跳过，界面瞬切或只做淡入。

### 6.4 无法自动验证、需明确披露的项
- 桌面 JCEF 内核的 VT 与 `view-transition-class` 支持情况（需在桌面壳实测；不支持时走降级路径）。
- Safari / iOS WebView（VT 跨文档以外的支持差异），只验证降级路径。
- 主观"丝滑感"需要用户在真机上确认。

---

## 7. 契约同步（与代码同一任务内完成）
更新 [`CONTRACT.md`](CONTRACT.md) L1971 起"前端动效约束与局部视图转场"一节：
- 新增 `LocalTransitionType`：`scout-split` / `scout-merge` / `image-zoom`；新增 VT 名称清单：`scout-team-0/1`、`scout-mode-pill`、`image-zoom-<id>`；移除 `event-tab-pill`。
- `v-liquid-bloom` 与 `liquidOrigin` 的机制：全局 pointerdown 捕获、800ms 时效、键盘回退中心、原点钳制。
- 设计取舍：实心液体，不用玻璃；删除 tab 色块的理由（与下划线语义重复，色块与液滴下划线同时运动会产生两个视觉焦点）；VT 只用于离散切换；列表动画不响应同步刷新；Playoff 子 Tab 不用 VT 以免与主 Tab VT 抢占。

---

## 8. 执行顺序与交付节点
| Phase | 内容 | 交付证据 |
|---|---|---|
| 1 | 令牌、CSS 变量、liquidOrigin、v-liquid-bloom、liquidDragFrames | 单测通过 + type-check |
| 2 | 主 Tab 重做 + 删色块 + Playoff 子 Tab / 底栏 / 向导 | grep 零残留 + 单测 + 浏览器截帧 |
| 3 | Single↔Alliance 分裂融合 + SPDT | 单测 + 桌面与窄屏截帧 |
| 4 | 全部弹窗 / 抽屉 / 面板 / 图片放大 / popover | 单测 + 5 个弹窗自走 |
| 5 | 覆盖率补齐（按钮、列表、提交、Toast、路由） | 单测 + 自走 + trace |
| 6 | 全量验证 + CONTRACT.md + 盲区披露 | 三条命令原始输出 + 报告 |
