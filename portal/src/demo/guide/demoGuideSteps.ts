export type DemoGuideTabId =
  | 'scout'
  | 'pit'
  | 'pitbox'
  | 'schedule'
  | 'whiteboard'
  | 'rankings'
  | 'playoff'
  | 'history'
  | 'scouts';

export interface GuideLocalizedText {
  readonly zh: string;
  readonly en: string;
}

export interface DemoGuideStep {
  readonly id: string;
  readonly tab: DemoGuideTabId;
  readonly openAiDock: boolean;
  readonly targetSelectors: readonly string[];
  readonly badge: GuideLocalizedText;
  readonly calloutTag: GuideLocalizedText;
  readonly title: GuideLocalizedText;
  readonly instruction: GuideLocalizedText;
  readonly actionHint: GuideLocalizedText;
}

export const DEMO_GUIDE_STEPS: readonly DemoGuideStep[] = [
  {
    id: 'scout-cycles',
    tab: 'scout',
    openAiDock: false,
    targetSelectors: [
      '.scouting-form .phase-teleop',
      '.mobile-wizard-container .wizard-stepper',
      '.scouting-form',
      '.mobile-wizard-container',
    ],
    badge: { zh: '01 · 赛场正赛采集', en: '01 · LIVE MATCH SCOUTING' },
    calloutTag: { zh: '下一步：点按记球并提交', en: 'DO NEXT: LOG CYCLES & SUBMIT' },
    title: {
      zh: '记录 TeleOp 轮次并实时估算单轮节奏',
      en: 'Log TeleOp Cycles & Predict Cycle Time',
    },
    instruction: {
      zh: '当前位于「表单」页签。上方的手动遥控阶段记分板采用大触控命中键与防误触分轮设计；填完场次、队伍与红蓝联盟后，点击底部的提交按钮即可立即写入本地台账并触发全榜重算。',
      en: 'You are on the Scout tab. Tap the oversized Hit/Miss and New Cycle controls inside TeleOp, pick your alliance and match info, then submit at the bottom to write directly into the local tournament ledger.',
    },
    actionHint: {
      zh: '点击高亮区域的「+ 进球」记录 1–2 轮，再点底部的提交记录按钮',
      en: 'Tap Hit / New Cycle in the highlighted panel, then click Submit below',
    },
  },
  {
    id: 'pit-audit',
    tab: 'pit',
    openAiDock: false,
    targetSelectors: [
      '.pit-scout-view .team-roster-card',
      '.pit-scout-view .roster-grid',
      '.pit-scout-view .pit-toolbar',
      '.pit-scout-view',
    ],
    badge: { zh: '02 · 展位侦察与吹牛审计', en: '02 · PIT SCOUT & BRAG INDEX' },
    calloutTag: { zh: '下一步：点开战队卡片抽屉', en: 'DO NEXT: OPEN A TEAM CARD' },
    title: {
      zh: '走访战队展位并核查 Brag Index 一致性',
      en: 'Inspect Pit Cards & Audit Brag Index',
    },
    instruction: {
      zh: '这里是「展位侦察」花名册，每张战队卡片都展示底盘构型、发射器与宣称得分能力；工具栏可按「吹牛指数」排序，对比赛前宣称与正赛实测表现的偏差。',
      en: 'The Pit Scout roster aggregates drivetrain, launcher specs, and claimed scores for every team. Use the Brag Index sort in the toolbar to spot mismatches between pit claims and real match output.',
    },
    actionHint: {
      zh: '点击任意高亮战队卡片（如 #27570）打开走访抽屉查看或修改硬件参数',
      en: 'Click any highlighted team card (e.g., #27570) to open its Pit Scout drawer',
    },
  },
  {
    id: 'pitbox-cad',
    tab: 'pitbox',
    openAiDock: false,
    targetSelectors: [
      '[data-testid="robot-cad-stage"]',
      '.cad-stage-shell',
      '[data-testid="pitbox-view"]',
    ],
    badge: { zh: '03 · 3D 机械臂备战展台', en: '03 · PIT HUB 3D CAD STAGE' },
    calloutTag: { zh: '下一步：拖拽旋转或拉动爆炸视图', en: 'DO NEXT: ORBIT & EXPLODE CAD' },
    title: {
      zh: '交互式 Three.js 3D 整车结构与运动学关节',
      en: 'Inspect 3D Robot Subassemblies & Kinematics',
    },
    instruction: {
      zh: 'Pit Hub 内置轻量 Three.js 3D 整车检视舞台：支持视角快捷键（等轴测/前/侧/顶）、0–100% 子装配体爆炸分离、Ghost X-Ray 透视以及多自由度关节联动测试。',
      en: 'Pit Hub embeds a live Three.js CAD stage with Iso/Front/Side/Top camera presets, a 0–100% subassembly explode slider, Ghost X-Ray isolation, and live DOF joint controls.',
    },
    actionHint: {
      zh: '在画布中拖拽旋转模型，并尝试拖动爆炸滑块或开启 Ghost X-Ray',
      en: 'Drag on the 3D canvas to orbit, and scrub Explode or Ghost X-Ray controls',
    },
  },
  {
    id: 'pitbox-battery',
    tab: 'pitbox',
    openAiDock: false,
    targetSelectors: [
      '[data-testid="battery-manager-panel"]',
      '.pitbox-right-col',
      '[data-testid="pitbox-view"]',
    ],
    badge: { zh: '04 · 电池防虚电与下一场倒计时', en: '04 · BATTERY LAB & PACE' },
    calloutTag: { zh: '下一步：核查电池状态与预警', en: 'DO NEXT: CHECK BATTERY HEALTH' },
    title: {
      zh: '10Ω 负载防虚电诊断与抗离群赛程预测',
      en: 'False-Charge Battery Triage & MAD Countdown',
    },
    instruction: {
      zh: '右侧「电池管理」面板根据空载电压、10Ω/18A 负载内阻 DCIR 与静置时长自动识别虚电告警（如 B-03），上方的下一场倒计时结合 Median+MAD 剔除异常延迟后给出上场准备时间。',
      en: 'The Battery Manager computes DCIR load drop to catch false-charge packs (look for alert badges), while the Next-Match card above uses Median+MAD pace estimation to protect prep countdowns.',
    },
    actionHint: {
      zh: '切换顶部「全部 / 告警」筛选胶囊，或点击「+ 录入电池」测试诊断结论',
      en: 'Toggle the Alert filter chip or click Add Battery to test diagnostics',
    },
  },
  {
    id: 'schedule-sync',
    tab: 'schedule',
    openAiDock: false,
    targetSelectors: [
      '.schedule-manager .schedule-toolbar',
      '.schedule-manager',
    ],
    badge: { zh: '05 · 赛程排班与官方对账', en: '05 · SCHEDULE & AUDIT' },
    calloutTag: { zh: '下一步：筛选场次或跳去采集/白板', en: 'DO NEXT: FILTER OR LAUNCH MATCH' },
    title: {
      zh: '管理资格赛排班并定位官方比分差额',
      en: 'Filter Assignments & Audit Match Discrepancies',
    },
    instruction: {
      zh: '在「赛程排班」中可快速切换「全部 / 指派给我 / 待录入 / 存在差额」，直接查看每场红蓝四支队伍的排班归属，并可一键跳转到该场次的正赛表单或战术白板。',
      en: 'Switch between All, Mine, Pending, and Discrepancy filters in Schedule to track scout assignments across Q1–Q6 and jump directly into scoring or tactical planning for any match.',
    },
    actionHint: {
      zh: '点击高亮工具栏中的筛选胶囊（如「指派给我」或「存在差额」）查看对应场次',
      en: 'Click filter pills in the highlighted toolbar (Mine / Discrepancy) to inspect matches',
    },
  },
  {
    id: 'whiteboard-sim',
    tab: 'whiteboard',
    openAiDock: false,
    targetSelectors: [
      '.wb-studio-bar',
      '.wb-canvas-column',
      '[data-testid="tactical-whiteboard-view"]',
    ],
    badge: { zh: '06 · A1–F6 战术白板与推演', en: '06 · TACTICAL WHITEBOARD' },
    calloutTag: { zh: '下一步：画一条路径并点按回放', en: 'DO NEXT: DRAW & PLAY SIMULATION' },
    title: {
      zh: '磁吸链式轨迹绘制与多倍速场上推演',
      en: 'Draw Snap-Chained Paths & Run Play Sim',
    },
    instruction: {
      zh: '战术白板提供 A1–F6 场地网格、红蓝四台机器人棋子以及 Auto / TeleOp / Endgame 三阶段分层画布。绘制折线或箭头后，可按 Space 或点击 Play Sim 以 0.5x / 1x / 2x 回放联动路线。',
      en: 'Tactical Whiteboard provides an A1–F6 field grid, movable R1/R2/B1/B2 tokens, and separate Auto/TeleOp/Endgame layers. Sketch chained paths and press Space or Play Sim to animate them.',
    },
    actionHint: {
      zh: '在画布拖拽机器人或画线，随后点击控制条上的 Play Sim 观看 1x 推演',
      en: 'Drag robots or sketch on the field, then click Play Sim on the highlighted bar',
    },
  },
  {
    id: 'rankings-opr',
    tab: 'rankings',
    openAiDock: false,
    targetSelectors: [
      '.rankings-panel .table-wrapper',
      '.rankings-panel',
    ],
    badge: { zh: '07 · 排名天梯与 SP-NP OPR', en: '07 · RANKINGS & RULE A215' },
    calloutTag: { zh: '下一步：排序或点击队伍进详情', en: 'DO NEXT: SORT OR OPEN TEAM DETAIL' },
    title: {
      zh: '查看 SP-NP OPR、Rule A215 晋级分与自定义列',
      en: 'Explore SP-NP OPR, Rule A215 & Team Intel',
    },
    instruction: {
      zh: '「排名」汇总了场均分段得分、非惩罚 OPR（SP-NP OPR）、Rule A215 顺延晋级状态与置信度徽章。点击任意表头即可重排，点击队伍行将滑出完整战队档案页。',
      en: 'Rankings computes phase averages, non-penalty SP-NP OPR, and Rule A215 advancement roll-down badges. Click any column header to sort, or click a team row to open its full Team Detail sheet.',
    },
    actionHint: {
      zh: '点击高亮榜单中的任意表头排序，或点击第 1 名队伍打开详情抽屉',
      en: 'Sort by any highlighted column header or click a team row to inspect its profile',
    },
  },
  {
    id: 'playoff-mc',
    tab: 'playoff',
    openAiDock: false,
    targetSelectors: [
      '.po-stage-panel',
      '[data-testid="playoff-simulator-view"]',
    ],
    badge: { zh: '08 · 淘汰赛蒙特卡洛推演', en: '08 · PLAYOFF MONTE CARLO' },
    calloutTag: { zh: '下一步：点选胜负手重算概率', en: 'DO NEXT: PICK WHAT-IF WINNERS' },
    title: {
      zh: '双败淘汰赛 What-If 推演与胜率矩阵',
      en: 'Run What-If Bracket Monte Carlo Simulations',
    },
    instruction: {
      zh: '淘汰赛沙盒基于当前战队实力执行离线蒙特卡洛模拟。点击对阵树上的红/蓝联队即可锁定 What-If 胜负结果，实时观察各联队夺冠率、决赛率与关键 Swing Match 变化。',
      en: 'Playoff Simulator runs local Monte Carlo iterations over current team strengths. Click Red or Blue alliances inside the highlighted bracket to lock What-If outcomes and recompute title odds.',
    },
    actionHint: {
      zh: '点击高亮对阵节点上的任意联队设置胜方，并可切换上方「矩阵 / 路径」视图',
      en: 'Click an alliance inside the bracket to set a What-If winner or switch Matrix/Path views',
    },
  },
  {
    id: 'history-edit',
    tab: 'history',
    openAiDock: false,
    targetSelectors: [
      '.history-panel .history-card',
      '.history-panel',
    ],
    badge: { zh: '09 · 历史台账核对与改单', en: '09 · HISTORY & RECORD EDIT' },
    calloutTag: { zh: '下一步：点击「编辑」修正分数', en: 'DO NEXT: CLICK EDIT TO RE-SCORE' },
    title: {
      zh: '逐场核对分段拆解并原地编辑重算排名',
      en: 'Audit Phase Breakdowns & Edit Any Record',
    },
    instruction: {
      zh: '「历史」列出了每条采集记录的 Auto / TeleOp / Endgame 分项得分、BIOBUZZ 详情徽章与采集人署名。若发现录错场次或得分，点击卡片上的「编辑」即可回填表单修正并重算全榜。',
      en: 'History lists every match submission with Auto/TeleOp/Endgame splits and BIOBUZZ pills. Click Edit on any highlighted card to reload it into the scouting form, correct scores, and recalculate rankings.',
    },
    actionHint: {
      zh: '查看高亮记录卡片的 BIOBUZZ 胶囊，并可点击右下角「编辑」体验改单回流',
      en: 'Inspect BIOBUZZ pills on the highlighted card or click Edit to modify a submission',
    },
  },
  {
    id: 'manage-ai',
    tab: 'scouts',
    openAiDock: true,
    targetSelectors: [
      '.demo-ai-workspace',
      '.event-scouts-panel .btn-action-green',
      '.event-scouts-panel',
    ],
    badge: { zh: '10 · 自定义字段与 AI Copilot', en: '10 · CUSTOM FIELDS & AI COPILOT' },
    calloutTag: { zh: '下一步：打开公式管理或浏览 AI', en: 'DO NEXT: OPEN AST FIELDS OR AI DOCK' },
    title: {
      zh: '自定义 AST 公式字段、CSV 导出与右侧 AI 副驾驶',
      en: 'Custom AST Fields, CSV Export & AI Copilot Dock',
    },
    instruction: {
      zh: '「管理」页提供自定义采集字段与公式表达式管理器（内置 27 个函数沙盒）以及 Rankings / Records CSV 导出；桌面端右侧同步展开了 AI Copilot 面板（快捷键 Alt+I），展示完整版 Ask / Turbo / 语音能力边界。',
      en: 'Manage lets you author custom fields & AST formulas and export Rankings/Records CSVs. On desktop, the right-side AI Copilot dock (Alt+I) is open to preview Ask, Turbo actions, and Live Voice capabilities.',
    },
    actionHint: {
      zh: '点击左侧「管理自定义字段」或查看右侧 AI 副驾驶说明，完成后点「完成引导」',
      en: 'Open Custom Fields in Manage or inspect the AI Copilot dock, then click Finish Tour',
    },
  },
] as const;
