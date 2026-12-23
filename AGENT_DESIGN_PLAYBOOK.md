# 高级暗黑工业风首页设计实战手册（Agent 驱动指南）

> **来源拆解**：本文档基于对 [`https://qronos-ai-agent-scheduler-template-v1.21st.app/`](https://qronos-ai-agent-scheduler-template-v1.21st.app/)（Qronos - AI Agent Job Scheduler）线上渲染 DOM、样式系统、动效循环与交互边界的实地测绘沉淀而成。
> **核心目的**：把“怎么让 AI Agent 做出同样有精密工业质感、而不是一眼 AI 模板味的设计”拆解为可执行的 **设计 Tokens + 结构规范 + 代码配方 + 分阶段 Prompt SOP**，方便直接喂给任何前端 Coding Agent 复用。

---

## 一、核心心法：普通 Agent 作品 vs Qronos 级作品的 6 大分水岭

普通 Agent 自由发挥时，往往会产出“紫色渐变 + 发光边框 + 居中卡片 + 静态占位图”的典型 AI 味页面。Qronos 级设计的高级感，本质上来自**极度克制的材质对比**与**代码原生产品切片**：

| 维度 | 普通 Agent 默认产出（AI 模板味） | Qronos 级工业精密风 |
| :--- | :--- | :--- |
| **页面骨架** | 区块之间仅靠 `py-24` 空白堆叠，缺少物理边界感 | `max-w-[1344px]` 贯穿全页的 4 条 `1px` 竖向参考轨道 + `40px` 45° 斜纹隔离带 + `+` 十字准星铆钉 |
| **色彩与光源** | 纯黑配高饱和蓝紫霓虹渐变、大面积 `box-shadow` 发光外晕 | 暖调极暗底 `#000101` + 暖白文字 `#ecebe7`；90% 单色金属暗调，10% 高饱和色仅锁死在实时信号与数据条 |
| **产品展示方式** | 贴一张低清静态 PNG 截图，或者塞几个毫无细节的灰块占位卡片 | **100% HTML/CSS/SVG 手写产品 UI 切片**（甘特图、SVG 节点图、日程条、纯 CSS 堆叠柱状图），Retina 锐利且自带底部羽化融合 |
| **动效技术选型** | 动辄引入全套 Framer Motion / GSAP，给每个卡片加生硬的淡入淡出 | **首尾用轻量 Three.js / Canvas 2D 做视觉锚点，中间全部使用纯 CSS `@keyframes` + 极轻 React 状态自驱动微动效** |
| **交互边界** | 要么全静态，要么乱做一堆没有后端支撑的假表单与弹窗 | **只在影响购买决策处做真交互**（如定价卡片独立的年/月付 Switch 开关），展示区靠自驱动动画体现“系统在活着运转” |
| **收边细节** | 实线 `border-gray-800` 生硬框死卡片，底部一刀切 | 双层倒角外框（Double-Bezel）、顶部 `1px` 受光高光边、边缘渐隐细线、底部 `mask-image` 渐隐融合 |

---

## 二、Layer 1：建筑感视觉骨架（Architectural Frame）

要彻底摆脱“上下堆盒子”的廉价感，必须先建立类似精密工程图纸或 Linear 风格的物理结构线。

### 1. 贯穿全页的竖向基准轨道
- 最外层容器限定最大宽度 `max-w-[1344px]`（桌面端宽 `lg:w-[calc(100%-3.5rem)]`），内部叠加 4 条 `1px` 宽的竖向贯穿参考线：
  - 使用 `bg-white/15 mix-blend-difference`（或极低透明度中性白线），分布于外沿与内缩边距处（`left-0`、`right-0`、`lg:left-5`、`lg:right-5` / `lg:left-7`、`lg:right-7`）。
- 这四条线像建筑立面上的钢构立柱，让长达 8000px 的落地页在视觉上始终对齐。

### 2. `40px` 斜纹隔离带 + `+` 十字准星铆钉
在每一个大功能板块之间，**禁止只用空白留白隔开**，而是插入一条高度 `40px`（`h-10`）、上下带 `border-y border-white/[0.12]` 的 45° 微斜纹隔离带：

```css
/* 40px 建筑感斜纹分隔带 */
.section-hatch-divider {
  height: 40px;
  border-top: 1px solid rgba(255, 255, 255, 0.12);
  border-bottom: 1px solid rgba(255, 255, 255, 0.12);
  background-image: repeating-linear-gradient(
    135deg,
    transparent 0,
    transparent 6px,
    rgba(255, 255, 255, 0.06) 6px,
    rgba(255, 255, 255, 0.06) 7px
  );
}
```

并在分隔带与左右外框交汇的 4 个角点上，用纯 CSS 伪元素绘制 `12×12px`（`size-3`）的 `+` 十字准星标记：

```css
/* 交点处的 + 十字准星铆钉 */
.crosshair-marker {
  position: relative;
  width: 12px;
  height: 12px;
}
.crosshair-marker::before,
.crosshair-marker::after {
  content: "";
  position: absolute;
  background: rgba(226, 232, 240, 0.65);
}
.crosshair-marker::before {
  top: 50%;
  left: 0;
  right: 0;
  height: 1px;
  transform: translateY(-50%);
}
.crosshair-marker::after {
  left: 50%;
  top: 0;
  bottom: 0;
  width: 1px;
  transform: translateX(-50%);
}
```

> **给 Agent 的硬约束**：构建多板块官网时，必须先实现外层 1px 基准轨道与板块间的斜纹准星隔离带，禁止仅依靠 `py-24` 裸堆叠区块。

---

## 三、Layer 2：色彩、排版与表面材质 Tokens

### 1. 可直接复用的 CSS Design Tokens
不要使用刺眼的纯黑（`#000000`）配纯白（`#ffffff`）+ 冷蓝灰，采用略带暖色调的极暗灰阶与暖白文字，能显著降低视觉疲劳并提升质感：

```css
:root {
  /* 基础暗调层级（微弱明度阶梯） */
  --background: #000101;
  --card: #020204;
  --popover: #020204;
  --secondary: #040608;
  --muted: #040608;
  --accent: #07090d;
  --input: #07090c;
  --border: #101215;

  /* 暖调文字层级 */
  --foreground: #ecebe7;         /* 暖米白主文字 */
  --primary: #ecebe7;
  --muted-foreground: #757168;   /* 暖灰褐次级文案 */

  /* 信号与数据专属语义色（严禁大面积铺底） */
  --signal-live: #00c758;        /* 实时运行绿灯 / bg-emerald-500 */
  --chart-cyan: rgba(34, 211, 238, 0.75);
  --chart-indigo: rgba(129, 140, 248, 0.8);
  --chart-amber: rgba(252, 211, 77, 0.9);
  --pipeline-wire: rgba(0, 82, 255, 0.28);
}

/* 受光卡片表面 + 顶部 1px 金属倒角高光 */
.surface-machined-card {
  background: linear-gradient(145deg, rgba(19, 19, 21, 0.98), rgba(7, 7, 8, 0.98));
  border: 1px solid rgba(255, 255, 255, 0.09);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
}

/* 核心功能区顶部极微弱的暗梅红环境顶光 */
.ambient-plum-top-glow {
  background-image: radial-gradient(
    circle at 50% 0%,
    rgba(94, 73, 86, 0.24),
    transparent 68%
  );
}
```

### 2. 90/10 色彩守恒原则
- **90% 画面保持单色金属暗调**：背景、边框、大标题、生态 Logo 墙全部克制在黑白灰暖调体系内（生态 Logo 统一使用 `grayscale brightness-0 invert opacity-75` 漂白为单色冷白，绝不让第三方彩色 Logo 破坏页面主色调）。
- **10% 彩色严格作为“功能信号”**：只出现在实时在线绿点（`#00c758`）、开启态的定价开关（`bg-emerald-500`）、甘特图/日程条/柱状图数据块、以及 Agent 品牌小徽章上。**严禁**使用大面积霓虹发光外晕（`drop-shadow` / `blur-3xl` 紫色光团）。

### 3. 排版两极化规则（极端字号差 + 压紧行高）
- **两行式双段金属渐变主标题**：
  - Hero `h1` 尺寸：`clamp(2rem, 4.6vw, 4.5rem)`；板块 `h2` 尺寸：`37px`（移动端）→ `48px`（桌面端）。
  - 极紧行高与负字距：`leading-[0.92]`（`h2` 用 `leading-[0.95]`）+ `tracking-[-0.025em]`。
  - **视觉技巧**：把主标题故意拆成两行——第一行使用实色 `#ecebe7`，第二行使用纵向金属渐变文字：
    ```html
    <h1 class="text-[clamp(2rem,4.6vw,4.5rem)] leading-[0.92] tracking-[-0.025em] font-medium">
      <span class="block text-[#ecebe7]">Stateful execution.</span>
      <span class="block bg-gradient-to-b from-white via-zinc-300 to-zinc-500 bg-clip-text text-transparent">
        Qronos keeps agents in motion.
      </span>
    </h1>
    ```
- **等宽微标签（Micro-Labels）**：在产品卡片和图表内部，大量使用 `10px` 等宽大写微标签（如 `MULTI-AGENT PIPELINE · LIVE`、`CRON · 08:30`、`RUNS TODAY`），配合 `tracking-[0.16em]`（宽字距）与正文的负字距大标题形成强烈的专业仪器反差。

### 4. 四大高阶收边工艺
1. **双层倒角框（Double-Bezel）**：Bento 卡片不是一层 `border` 完事，而是用外层容器 `rounded-[14px] p-[5px] border border-white/[0.09]` 包裹内层 `rounded-xl`，做出类似 CNC 精密硬件外壳的嵌套厚重感。
2. **底部羽化融合遮罩（Fade-Out Mask）**：大型产品展示容器（如甘特图、Bento 卡片上半部演示区）底部不能硬截断，而是叠加 CSS 遮罩让它自然融进 `#000101` 背景里：
   ```css
   .ui-bottom-fade {
     -webkit-mask-image: linear-gradient(to bottom, #000 0%, #000 78%, transparent 100%);
     mask-image: linear-gradient(to bottom, #000 0%, #000 78%, transparent 100%);
   }
   ```
3. **两端渐隐 `1px` 边框**：客户评价卡片或分割横线两端不撞到边框上，而是左右两端渐变消失：
   ```css
   .edge-fading-hairline {
     height: 1px;
     background: linear-gradient(
       to right,
       transparent 0%,
       rgba(255, 255, 255, 0.12) 6.5%,
       rgba(255, 255, 255, 0.12) 93.5%,
       transparent 100%
     );
   }
   ```
4. **顶部 `1px` 金属高光与极微弱噪点**：卡片顶部内高光（`inset 0 1px 0 rgba(255,255,255,0.08)`）模拟顶部光源反射；全局或特定材质可预留 `opacity: 0.03` 的 inline SVG `fractalNoise` 叠层，消除大块暗色渐变可能出现的色彩断层（Banding）。

---

## 四、Layer 3：产品展示区降维打击——编码高保真切片（Coded UI Slices）

这是拉开官网质感差距最核心的一步：**绝不用静态截图糊弄，也不用空洞的抽象图标替代产品展示**。

### 1. 为什么必须手写代码切片？
- **Retina 极度锐利**：文字、1px 虚线网格、细 SVG 贝塞尔连线在任何 DPI 下都零模糊。
- **可被局部微动效驱动**：能随时让里面的数字自增、日志切换、脉冲点闪烁。
- **零割裂感**：颜色 tokens 与页面完全同源，可以直接叠加 `mask-image` 融进背景。

### 2. “只还原 20% 最能卖货的 UI 切片”配方
不要傻傻在官网里重写一个完整后台，只需要用最精简的 DOM + SVG 还原产品最具代表性的 5 种视觉切片：
- **带贝塞尔依赖线的甘特图**：左侧缩略侧边栏（`Inbox`、`My agents`、`Pulse`）+ 右侧 SVG 虚线列网格（`stroke-dasharray`）+ 6 条任务条带渐隐虚线拖尾 + 一条跨行弯曲的 SVG 贝塞尔曲线连接两个关联任务。
- **SVG 多节点流水线图**：内联 `<svg>` 绘制金属渐变节点矩形（`TRIGGER` → `SHARED CONTEXT` → `ORCHESTRATOR` → 分支 Agent），节点间用细虚线（`rgba(0,82,255,0.22–0.45)`）串联，核心活跃节点叠加微弱呼吸脉冲。
- **7 日日程条带图**：纯 CSS Grid 7 列（`Mon`–`Sun`），每行放一条胶囊进度条（青/绿/紫渐隐边缘）配右侧 `LIVE` 标签。
- **零图表库的堆叠柱状图**：14 列柱状图完全用 CSS Grid + Flexbox `div`（如 `bg-slate-100/85`、`bg-indigo-400/80`、`bg-amber-300/90`）叠加在虚线横轴上实现，**不要为了一个展示图引入沉重的 ECharts / Recharts**。
- **景深障眼法（静态浮层叠压）**：在“安全护栏（Guardrails）”卡片中，底层放 6 行 `disabled` 状态的下拉控件，上方**越界悬浮**一个带边缘高光的模拟下拉菜单卡片（高亮勾选其中一项如 `Require approval`）。这种微小的图层错位立刻制造出“正在配置真实系统”的景深与临场感。

### 3. 移动端降级策略
复杂多列代码切片（如宽幅甘特图、完整数据看板）只在桌面端（`>=1024px`）渲染活代码；移动端（`<1024px`）及水合前平滑降级为轻量静态预览图或精简卡片，防止手机端横向溢出或掉帧。

---

## 五、Layer 4：动效预算与“活体系统”编排

### 架构铁律：零重型动画库，把好钢用在刀刃上
- **首尾视觉锚点**：只在 Hero 首屏背景（如轻量 Three.js WebGL 粒子/线框漏斗）与底部收口 CTA 背景（如 HTML5 Canvas 2D 竖向流光粒子）使用图形渲染引擎。
- **中间主体区块**：**不要引入 Framer Motion、GSAP 或 Lenis 劫持滚动**。全部动效由 **CSS `@keyframes` / `transition` + 极轻量的 React 定时状态** 驱动，包体积小、帧率稳。

### 4 个招牌动效代码配方

#### 1. StarBorder 绕边流光胶囊按钮（零 JS，纯 CSS `offset-path`）
比传统旋转 `conic-gradient` 更贴合任意圆角胶囊轮廓，只需在按钮底层放一个沿 SVG 路径跑动的光斑，再用 `inset-[2px]` 纯黑内层遮住中心：

```css
@keyframes star-btn {
  0% { offset-distance: 0%; }
  100% { offset-distance: 100%; }
}

.star-border-btn {
  position: relative;
  overflow: hidden;
  border-radius: 9999px;
}

.star-border-orb {
  position: absolute;
  width: 110px;
  height: 40px;
  background: radial-gradient(circle, rgba(255, 255, 255, 0.9) 0%, transparent 70%);
  offset-path: path("M 0 0 H 146 V 40 H 0 V 0"); /* 按按钮尺寸适配路径 */
  animation: star-btn 3s linear infinite;
}

.star-border-inner-mask {
  position: relative;
  margin: 2px; /* 露出外圈 2px 流光 */
  border-radius: 9999px;
  background: #020204;
}
```

#### 2. “系统正在运行”的环境微动效（Ambient Motion）
让用户不点击也能感受到调度器在真实跑批：
- **状态灯呼吸与脉冲**：绿灯圆点 `2s ease-in-out infinite`，外圈扩散环 `1.2s ease-in-out infinite`。
- **终端日志定时轮播**：每 2~3 秒切换一行状态日志（如 `> Received: "Prepare the daily operations brief..."`），新日志切入时用 `0.28s ease-out` 向上轻滑 `4px` 并淡入。
- **克制的数字跳动**：`RUNS TODAY` 计数器与 `Daily budget` 消费额度随定时器缓慢微增，不要毫秒级疯狂乱跳，保持“后台稳健推进”的节奏。

#### 3. 数据进度条扫光（Scan Beam）
在实时预算或进度条上方叠一道半透明斜向高光，低频扫过表面：

```css
@keyframes budget-meter-scan {
  0% { transform: translateX(-2rem); }
  100% { transform: translateX(800%); }
}

.budget-scan-beam {
  animation: budget-meter-scan 5.6s ease-in-out infinite;
}
```

#### 4. 单色生态 Logo 无缝跑马灯
将集成图标统一去色为单色半透明冷白，双份 DOM 平移实现无缝循环：

```css
@keyframes marquee {
  0% { transform: translateX(0); }
  100% { transform: translateX(-50%); }
}

.logo-marquee-track {
  display: flex;
  width: max-content;
  animation: marquee 30s linear infinite;
}

.logo-marquee-item {
  filter: grayscale(1) brightness(0) invert(1);
  opacity: 0.75;
}
```

### 性能与合规底线
- **视口懒挂载**：页面下方复杂的编码切片区（如 Bento 网格与实时看板）使用 `IntersectionObserver`，滚入视口再挂载 DOM 与启动内部定时器，确保首屏 WebGL 满帧。
- **合成层原则**：仅动画化 `transform`、`opacity`、`clip-path` 与 `offset-distance`，绝不动画化 `width`、`height`、`top`、`left`。
- **无障碍降级**：所有持续循环动画与长过渡必须包裹 `@media (prefers-reduced-motion: reduce)` 降级规则。
- *(注：若在本仓库 `ScoutingPro27` 中复用以上动效，任何可见过渡或动画时长必须满足仓库 `AGENTS.md` 规定的 `>= 200ms` 下限，不引入 SVG `goo` 滤镜，并严格尊重 `prefers-reduced-motion`。)*

---

## 六、Layer 5：交互设计的克制边界

高转化工具官网与后台系统的本质区别在于：**不要求访客劳动，只把关键决策路径做实。**

1. **真交互白名单（必须做实、有即时反馈）**：
   - **定价计费开关**：每个付费档位拥有独立的 Radix `Switch` 开关（按年/按月）。切换时，`data-state` 变更、轨道转为祖母绿 `bg-emerald-500`、滑块平滑位移动画、价格数字即时按折扣重算（如 `$19 → $15.20`）。
   - **导航与转化漏斗**：顶部固定导航栏链接平滑定位到各锚点；主 CTA（`GET STARTED`、`REQUEST A DEMO`）保持清晰可辨的悬停反馈与最终向定价区/注册流收口的动线。
2. **展示区做减法（用“自驱动”替代“假操作”）**：
   - Bento 卡片内的筛选按钮、步骤提示条保持简洁清晰即可，不必强行写全套前端过滤/重排逻辑。通过自驱动的日志流、进度条和浮层菜单景深，就已经能在 3 秒内传递产品价值。

---

## 七、实战驱动 Agent 的 4 阶段 SOP + 可直接复制的 Master Prompt

不要试图用一句“帮我写个高级炫酷的 AI 官网”让 Agent 一把生成——一次性生成的页面必然丢失骨架、材质和切片细节。**必须按 4 个阶段分步推进，每步验收后再进下一步：**

### 4 阶段执行 SOP

1. **Stage 1：先立建筑骨架与 Tokens**
   - 让 Agent 只搭外层 `1344px` 竖向参考轨道、`40px` 斜纹准星隔离带、全部 CSS 色彩/字体/表面材质 Tokens、以及空板块占位。
   - **验收**：检查是否出现生硬纯白分割线，确认暖调暗黑底与斜纹准星比例正确。
2. **Stage 2：打通首屏视觉锚点**
   - 实现固定顶栏（上下 `1px` 细线）、Hero 轻量 WebGL/Canvas 背景、两行式金属渐变 `h1`、StarBorder 流光主按钮、底部单色 Logo 跑马灯。
   - **验收**：检查首屏视觉重心是否稳固、Logo 是否全部漂白单色、按钮流光是否顺滑贴边。
3. **Stage 3：逐块手写 Coded UI Slices（严禁一次写完）**
   - 一次只写一个板块的编码产品切片（如先写甘特图 + 贝塞尔连线，再写 2×2 Bento，再写数据看板）。
   - **验收**：每写完一块，检查是否加上了底部 `mask-image` 羽化融合、双层倒角边框（Double-Bezel）、顶部 `1px` 内高光、以及低频自驱动微动效。
4. **Stage 4：补齐真交互与多端降级测试**
   - 完成定价区独立 Switch 年付切换逻辑、客户评价渐隐边框卡片、底部 Canvas 2D 收口 CTA 与页脚；随后在桌面端（`1440px`）与窄屏/移动端（`<1024px`）打开真实浏览器验证无横向溢出与假交互卡死。

---

### 可直接复制的 Master Prompt 模板

当你开一个新对话让 Agent 设计高端暗黑开发者产品官网时，直接复制以下提示词并替换 `[产品与业务描述]`：

```markdown
你是一名精通精密工业暗黑风（Precision Dark SaaS / Linear & Qronos 风格）的资深前端设计工程师。请为 [产品与业务描述] 设计并实现产品官网首页。

### 1. 视觉与架构硬性规范（必须严格执行）
- **建筑感骨架**：
  - 使用 `max-w-[1344px]` 居中框架，两侧铺设贯穿全高的 `1px` 竖向参考基准线（`bg-white/15 mix-blend-difference`）。
  - 禁止仅靠空白隔开板块！每两个大板块之间必须插入一条 `40px` 高的 45° 细斜纹分隔带（`repeating-linear-gradient(135deg, ...)`），并在左右轨道交汇的 4 个交点用伪元素绘制 `12×12px` 的 `+` 十字准星。
- **色彩与材质 Tokens**：
  - 背景 `#000101`，卡片 `#020204`，边框 `rgba(255,255,255,0.09)`，主文字暖白 `#ecebe7`，次级文字暖灰 `#757168`。
  - 产品卡片表面使用 `linear-gradient(145deg, rgba(19,19,21,0.98), rgba(7,7,8,0.98))` 并叠加 `inset 0 1px 0 rgba(255,255,255,0.08)` 顶部倒角高光。
  - **90/10 色彩守恒**：90% 画面保持单色金属暗调；集成生态 Logo 全部用 `grayscale brightness-0 invert opacity-75` 漂白成单色；高饱和彩色只能用于实时状态绿灯（`#00c758`）、开启态开关（`bg-emerald-500`）与图表数据条。
- **排版两极化**：
  - 主标题 `h1`/`h2` 必须拆成两行：第一行实色 `#ecebe7`，第二行金属压暗渐变（`bg-gradient-to-b from-white via-zinc-300 to-zinc-500 bg-clip-text text-transparent`），紧行高 `leading-[0.92]`，负字距 `tracking-[-0.025em]`。
  - 产品切片内部辅以 `10px` 等宽大写微标签（`tracking-[0.16em]`）。
- **高阶收边**：
  - Bento 卡片使用双层倒角（外层 `rounded-[14px] p-[5px]` 包裹内层 `rounded-xl`）。
  - 大型展示界面底部必须加 `mask-image: linear-gradient(to bottom, #000 0%, #000 78%, transparent 100%)` 融进背景。

### 2. 产品展示与动效规范
- **禁止贴产品截图**：所有产品预览（甘特图、节点流水线、日程表、柱状图）必须用 HTML/CSS/SVG 原生代码手写最核心的 20% 切片（桌面端 `>=1024px` 渲染活代码，移动端降级）。柱状图直接用 CSS Grid/Flexbox 实现，不引入图表库。
- **动效技术栈**：不要引入 Framer Motion、GSAP 或 Lenis。仅在 Hero 背景或底部 CTA 使用轻量化 Canvas/WebGL，其余全部使用 CSS `@keyframes` 与轻量 React 定时器：
  - 主 CTA 按钮使用纯 CSS `offset-path` 实现绕边流光胶囊（StarBorder）。
  - 展示切片内包含低频自驱动微动效（状态灯呼吸、日志定时微滑切换、预算进度条 `5.6s` 扫光、克制的计数自增）。
  - 下方复杂切片用 `IntersectionObserver` 滚入视口再挂载，并支持 `prefers-reduced-motion: reduce`。

### 3. 严禁出现的 AI 味反模式（违反即重写）
- 严禁大面积蓝紫霓虹渐变背景或卡片外发光（`glow`/`blur-3xl`）。
- 严禁使用普通实线框死整张产品切片而不做底部渐隐遮罩。
- 严禁在产品卡片里只放一个 Lucide 大图标配两行文字充数。

### 4. 分步执行要求
请按以下 4 步分阶段实现，每完成一阶段停下来展示代码并说明验收点，不要一口气生成全部代码：
1. 骨架与 Design Tokens；
2. 固定顶栏 + Hero 首屏锚点；
3. 核心产品 Coded UI Slices 与 2×2 Bento 网格；
4. 定价区（含独立按年/按月真实 Switch 切换）、社会认同卡片与底部收口 CTA。
```

---

## 八、AI 味一票否决清单（Anti-Slop Red Flags）

当 Agent 交稿时，只要命中以下任意一条，直接打回重做：
1. 卡片之间只有纯空白间距，没有结构基准线或斜纹隔离带。
2. 出现大面积蓝/紫/青色渐变模糊光斑（典型廉价赛博 AI 味）。
3. 产品展示区只放了几个大图标 + 标题，或者贴了一张模糊的整页截图。
4. 卡片边框是一圈生硬的灰色实线，既无顶部 `1px` 内高光，也无双层倒角或底部羽化遮罩。
5. 第三方集成 Logo 五颜六色直接贴在暗色背景上，没有统一单色处理。
6. 为了几个简单进场动画引入重型第三方动画库或劫持原生滚动。
7. 定价开关只是摆设，点击后价格、状态色没有任何真实联动。
8. 界面里没有任何自驱动微状态（呼吸灯/扫光/日志流），整页像一张死 PDF。

---

## 九、交付前 10 项客观验收清单（QA Checklist）

- [ ] **外框与分割**：桌面端 `1344px` 竖向参考轨道与板块间 `40px` 45° 斜纹带 + `+` 准星对齐无错位。
- [ ] **暗色与字阶**：背景为 `#000101` 暖调极暗阶梯，主标题双段渐变正常渲染且无裁切。
- [ ] **单色克制**：生态 Logo 墙均为单色统一质感，无刺眼外发光光晕。
- [ ] **收边细节**：Bento 双层倒角框、顶部 `1px` 内高光、底部 `mask-image` 羽化遮罩均已生效。
- [ ] **编码切片**：甘特图/流程图/柱状图为纯 DOM/SVG 渲染，高分屏放大无像素锯齿。
- [ ] **流光按钮**：StarBorder 光斑沿圆角路径匀速环绕且无溢出遮挡文字。
- [ ] **活体微动效**：状态灯呼吸、日志微滑切换、数据扫光或计数自增运行平滑且 CPU 占用低。
- [ ] **真交互闭环**：定价卡片独立 Switch 点击后轨道变绿、滑块位移、价格实时打折重算。
- [ ] **性能与降级**：窄屏（`<1024px`）无横向滚动条；开启 `prefers-reduced-motion: reduce` 时连续循环动效正确停止或降级。
- [ ] **真实浏览器实测**：在桌面与移动端视口下实际滚动并点击所有真交互控件确认可用。
