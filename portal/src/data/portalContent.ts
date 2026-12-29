import type {
  DeploymentModeId,
  GuideRoleId,
  GuideStepSpec,
  LocalizedText,
} from '@/types/portal';

/**
 * Verified repository, release, PWA, and documentation URLs.
 * Grounded directly in README.md and `git remote -v`.
 */
export const VERIFIED_PORTAL_LINKS = {
  githubRepo: 'https://github.com/Lucalmz/ScoutingPro27',
  githubReleases: 'https://github.com/Lucalmz/ScoutingPro27/releases',
  githubLatestRelease: 'https://github.com/Lucalmz/ScoutingPro27/releases/latest',
  cloudPwa: 'https://lucalmz.github.io/ScoutingPro27/',
  portalDocs: 'https://scoutingpro27.pages.dev/#/docs',
  portalPitHubDocs: 'https://scoutingpro27.pages.dev/#/docs?topic=pit-hub',
  contractMd: 'https://github.com/Lucalmz/ScoutingPro27/blob/master/CONTRACT.md',
  devToArticle:
    'https://dev.to/lucalmz/building-a-local-first-webrtc-p2p-tinybase-crdt-platform-for-offline-robotics-arenas-zero-cloud-4dfk',
  prometheusSyncNpm: 'https://www.npmjs.com/package/prometheus-sync',
  prometheusSyncRepo: 'https://github.com/Lucalmz/Prometheus-sync-core',
} as const;

export interface DeploymentProfileSpec {
  readonly modeLabel: LocalizedText;
  readonly statusTag: string;
  readonly cloudCost: string;
  readonly cloudCostNote: LocalizedText;
  readonly bindEndpoint: string;
  readonly portsAndTransport: string;
  readonly syncAndLatency: string;
  readonly securityGate: LocalizedText;
  readonly commandLabel: LocalizedText;
  readonly command: string;
}

export interface DeploymentModeConfig {
  readonly id: DeploymentModeId;
  readonly tabLabel: LocalizedText;
  readonly badge: string;
  readonly summary: LocalizedText;
  readonly offline: DeploymentProfileSpec;
  readonly hybrid: DeploymentProfileSpec;
}

export const DEPLOYMENT_MODES: readonly DeploymentModeConfig[] = [
  {
    id: 'desktop-host',
    tabLabel: {
      zh: '桌面端主机 .msi / .dmg',
      en: 'Desktop Host .msi/.dmg',
    },
    badge: 'JAVA 21 + JCEF 152',
    summary: {
      zh: '单进程内置 Javalin 7.3 与 H2 2.6 (127.0.0.1 回环)，托管比赛大厅、排班对账、官方 FTC API 代理与热备恢复。',
      en: 'Single-process Javalin 7.3 + loopback H2 2.6 (127.0.0.1) hosting lobby authority, official FTC sync, and split-brain-proof failover.',
    },
    offline: {
      modeLabel: {
        zh: '零云端纯离线',
        en: 'Zero-Cloud Offline',
      },
      statusTag: 'ZERO-CLOUD · LAN HOTSPOT',
      cloudCost: '$0/yr',
      cloudCostNote: {
        zh: '纯本地 H2 + 热点信令，零公网依赖',
        en: 'Local H2 + hotspot signaling, zero WAN',
      },
      bindEndpoint: '127.0.0.1:8080 (JCEF) · 0.0.0.0:8080 (LAN)',
      portsAndTransport: 'TCP 8080 (Hotspot QR) · WS /ws/signal/{room} · LAN UDP',
      syncAndLatency: '<15 ms LAN · 1500ms/5000ms H2 V11 dirtyRows (60 KiB guard)',
      securityGate: {
        zh: '127.0.0.1 回环守卫 + Fail-Closed 入站 RBAC + 关机强制刷盘',
        en: '127.0.0.1 loopback guard · fail-closed Host RBAC · shutdown flush',
      },
      commandLabel: {
        zh: '无头服务端 / 赛场热点模式启动命令',
        en: 'Headless / Arena Hotspot Launch Command',
      },
      command:
        'mvn compile exec:java -Dexec.mainClass="com.bear27570.app.Main" -Dexec.args="--headless --port=8080"',
    },
    hybrid: {
      modeLabel: {
        zh: '混合中继 + AI 副驾驶',
        en: 'Hybrid Relay + AI',
      },
      statusTag: 'HYBRID MESH · BYOK AI',
      cloudCost: '$0/yr',
      cloudCostNote: {
        zh: '无自有云主机费用 · 公共 MQTT WSS + 自带 AI Key / Ollama',
        en: 'Zero server rent · Public MQTT WSS + BYOK AI / local Ollama',
      },
      bindEndpoint: '127.0.0.1:8080 (JCEF 152) · BindUsingInterfaceIndex NIC',
      portsAndTransport:
        '50000-50009/UDP (UPnP, 198.18.* filtered) · WSS · 3.8s VDC',
      syncAndLatency: '<50 ms Direct P2P · 3-RTT Crystal HLC · 1.5s hostEpoch probe',
      securityGate: {
        zh: '4 位 SAS (60s) · PBKDF2 100k HMAC · AES-256-GCM · 零路由表篡改',
        en: '4-digit SAS (60s) · PBKDF2 100k HMAC · AES-256-GCM · 0 routing edits',
      },
      commandLabel: {
        zh: 'macOS Gatekeeper 首次启动放行命令（Windows 直接运行 .msi）',
        en: 'macOS Gatekeeper First-Launch Unlock (Windows runs .msi)',
      },
      command: 'xattr -cr /Applications/ScoutingPro27.app',
    },
  },
  {
    id: 'mobile-pwa',
    tabLabel: {
      zh: '看台零安装 PWA',
      en: 'Bleacher PWA',
    },
    badge: 'VUE 3.5 + WORKBOX',
    summary: {
      zh: '148 项静态资源离线预缓存，看台手机扫码即用单手五步计分向导，断网秒存 IndexedDB，有信号即反熵合流。',
      en: '148 Workbox precached assets with a thumb-first 5-step wizard: instant IndexedDB offline writes and automatic anti-entropy merge.',
    },
    offline: {
      modeLabel: {
        zh: '零云端纯离线',
        en: 'Zero-Cloud Offline',
      },
      statusTag: 'HOTSPOT PWA · IDB FIRST',
      cloudCost: '$0/yr',
      cloudCostNote: {
        zh: '由主机 :8080 热点直接下发，无任何外网流量',
        en: 'Served directly from Host :8080 hotspot, zero WAN',
      },
      bindEndpoint: 'http://<HOST_LAN_IP>:8080/ · IndexedDB (148 assets)',
      portsAndTransport: 'LAN WebRTC UDP + WS /ws/signal/{room} · IDB Offline Queue',
      syncAndLatency: '0 ms local IDB write · TinyBase 10-table cell CRDT',
      securityGate: {
        zh: 'ECDSA P-256 (SP27_REC_V1) · IndexedDB TOFU 信任存储',
        en: 'ECDSA P-256 (SP27_REC_V1) · IndexedDB TOFU trust store',
      },
      commandLabel: {
        zh: '断网场馆看台手机热点接入地址格式',
        en: 'Zero-Internet Bleacher Hotspot URL Pattern',
      },
      command: 'http://192.168.137.1:8080/#/join',
    },
    hybrid: {
      modeLabel: {
        zh: '混合中继 + AI 副驾驶',
        en: 'Hybrid Relay + AI',
      },
      statusTag: 'CLOUD PWA · WSS + P2P',
      cloudCost: '$0/yr',
      cloudCostNote: {
        zh: 'GitHub Pages 静态托管 + handleStaticHostFallback 零后端回退',
        en: 'GitHub Pages static PWA + zero-backend fallback',
      },
      bindEndpoint: 'https://lucalmz.github.io/ScoutingPro27/',
      portsAndTransport:
        'IPv6/IPv4 Direct · 3.8s ECDH AES-256-GCM Tunnel · Optional TURN',
      syncAndLatency: '64 KiB DataChannel · 16 KiB CRDT chunks · 3-RTT HLC',
      securityGate: {
        zh: 'ECDH P-256 + 4 位 SAS · NonceLruCache (5000) · 180s JWT 握手票据',
        en: 'ECDH P-256 + 4-digit SAS · NonceLruCache (5000) · 180s JWT ticket',
      },
      commandLabel: {
        zh: '构建独立静态 Cloud PWA 产物（dist-pwa）命令',
        en: 'Build Standalone Static Cloud PWA (dist-pwa)',
      },
      command: 'cd frontend && npm install && npm run build:pwa',
    },
  },
  {
    id: 'qr-airgapped',
    tabLabel: {
      zh: '物理隔绝局域网 / U 盘',
      en: 'Air-Gapped LAN/USB',
    },
    badge: 'AIR-GAPPED · RELAY',
    summary: {
      zh: '面对射频管制或主机突然断电，支持纯 U 盘 / AirDrop 离线数据包导入合并，以及由队友手机签名代传的见证接管。',
      en: 'Survives RF blackouts and host crashes via USB/AirDrop .event/.info packets or signed teammate witness relay.',
    },
    offline: {
      modeLabel: {
        zh: '零云端纯离线',
        en: 'Zero-Cloud Offline',
      },
      statusTag: 'USB / AIRDROP · ZERO RF',
      cloudCost: '$0/yr',
      cloudCostNote: {
        zh: '无需任何无线信令，物理介质导入即重挂载 12 张表与照片',
        en: 'Zero wireless signaling; imports reparent 12 tables + Pit photos',
      },
      bindEndpoint: 'ext_<CODE> local stub -> Authoritative Event UUID',
      portsAndTransport: 'USB / AirDrop (.event / .info / .pitbox.json) · 0 WAN bytes',
      syncAndLatency: '0 ms local TinyBase write · atomic JSON reparent',
      securityGate: {
        zh: '不可变 7 位 Luhn32 inviteCode · 二维码 &hp= 指纹钉扎 · ECDSA P-256',
        en: 'Immutable 7-char Luhn32 inviteCode · QR &hp= pin · ECDSA P-256',
      },
      commandLabel: {
        zh: '全离线赛事包与考察包流转路径',
        en: 'Air-Gapped Offline Sync Package Flow',
      },
      command: 'Dashboard -> Import Event (.event) | Offline USB Sync -> Export .info',
    },
    hybrid: {
      modeLabel: {
        zh: '混合中继 + AI 副驾驶',
        en: 'Hybrid Relay + AI',
      },
      statusTag: 'WITNESS RELAY · EPOCH',
      cloudCost: '$0/yr',
      cloudCostNote: {
        zh: '空备机输入 7 位校验邀请码即可经由队友手机见证恢复权威 UUID',
        en: 'Empty backup laptop recovers authoritative UUID via phone witness',
      },
      bindEndpoint: 'WS /ws/signal/{room} · Retained MQTT epoch-beacon',
      portsAndTransport:
        'Host :8080 QR + 50000-50099/UDP + Signed Teammate Relay (SP27_REC_V1)',
      syncAndLatency:
        '1.5s HOST_DISCOVERY · compareHostAuthority · epoch_superseded fence',
      securityGate: {
        zh: 'Host 签名背书 SP27_ID_V1 + 15s Device Takeover 身份接管确认',
        en: 'Host-endorsed SP27_ID_V1 + 15s Device Takeover confirmation',
      },
      commandLabel: {
        zh: '全栈构建前端进 Backend 并启动桌面/服务主机命令',
        en: 'Build Frontend into Backend & Package Fat JAR',
      },
      command: 'mvn package -DskipTests && java -jar target/ScoutingPro27.jar --port=8080',
    },
  },
] as const;

export interface RoleWorkflowConfig {
  readonly id: GuideRoleId;
  readonly roleLabel: LocalizedText;
  readonly deviceTag: LocalizedText;
  readonly uiTabsPath: string;
  readonly outcomeNote: LocalizedText;
  readonly steps: readonly GuideStepSpec[];
  readonly primaryCommandLabel: LocalizedText;
  readonly primaryCommand: string;
}

export const ROLE_WORKFLOWS: readonly RoleWorkflowConfig[] = [
  {
    id: 'head-scout',
    roleLabel: {
      zh: '领队 / 桌面主机',
      en: 'Head Scout',
    },
    deviceTag: {
      zh: '笔记本 · JCEF 桌面端',
      en: 'Laptop · Desktop Host',
    },
    uiTabsPath: 'Dashboard -> Mobile QR -> Schedule -> Scouts & Settings',
    outcomeNote: {
      zh: '统一房主权威、防脑裂 hostEpoch 接管与官方赛程对账。',
      en: 'Owns room authority, hostEpoch failover, and official FTC reconciliation.',
    },
    primaryCommandLabel: {
      zh: '快捷自托管命令（可选，安装包直接双击启动）',
      en: 'Optional Source Host Launch (Installers launch directly)',
    },
    primaryCommand:
      'mvn compile exec:java -Dexec.mainClass="com.bear27570.app.Main" -Dexec.args="--headless --port=8080"',
    steps: [
      {
        step: '01',
        title: {
          zh: '创建代号与不可变 7 位校验房间码',
          en: 'Create Callsign & 7-Char Room',
        },
        body: {
          zh: '打开软件即用考察员代号注册（免邮箱），点击「创建赛事」生成全局不可变 7 位 Luhn mod 32 inviteCode（6 位无歧义字符 + 1 位校验位，离线拦截误输）。',
          en: 'Register with callsign + password (no email needed), then click Create Event to mint an immutable 7-char Luhn mod 32 inviteCode (6 unambiguous payload chars + 1 check char).',
        },
        commandOrAction: 'Dashboard -> Create Event -> Copy 7-char inviteCode',
      },
      {
        step: '02',
        title: {
          zh: '扫码拉人与 4 位 SAS 核验',
          en: 'QR Onboarding & 4-Digit SAS',
        },
        body: {
          zh: '点击顶栏「手机扫码」，在「公网云端」或「赛场内网 / 热点」间一键切换；当面核对双方 4 位 SAS 数字并点击「确认一致（允许接入）」。',
          en: 'Open Mobile QR, choose Public Cloud or Arena LAN / Hotspot (Offline), verify matching 4-digit SAS codes within 60s, and click Confirm Match (Allow Access).',
        },
        commandOrAction: 'Mobile QR -> Arena LAN / Hotspot -> Confirm Match (Allow Access)',
      },
      {
        step: '03',
        title: {
          zh: '绑定 FTC 代码、拖拽排班与对账',
          en: 'FTC Sync, Drag-Assign & Audit',
        },
        body: {
          zh: '在「考察员与设置」绑定赛季与赛事代码（如 2025 + AUADQ）；在「赛程排班」左键拖拽多行并点「自动平均分配」，开启「自动预测」与「差额前 5 场」。',
          en: 'Bind FTC Season + Event Code in Scouts & Settings, drag-select Schedule rows and click Auto-Assign Evenly, then monitor Auto Forecast and Top 5 Discrepancies.',
        },
        commandOrAction: 'Schedule -> Import Schedule -> Auto-Assign Evenly -> Top 5 Discrepancies',
      },
      {
        step: '04',
        title: {
          zh: '自定义公式、导出与断电热备接管',
          en: 'Formulas, Exports & Host Failover',
        },
        body: {
          zh: '配置 27 种函数的同构公式与导出 CSV / USB .event/.info；若主笔记本断电，在备机登录同账号即可通过 hostEpoch 升格无损接管。',
          en: 'Configure 27-function custom formulas and export CSV or USB .event/.info packets; if the primary laptop dies, log into the same Host account on backup to take over via hostEpoch.',
        },
        commandOrAction: 'Dashboard -> Export Event (.event) | Backup Login -> Takeover',
      },
    ],
  },
  {
    id: 'field-scouter',
    roleLabel: {
      zh: '看台侦察员',
      en: 'Field Scouter',
    },
    deviceTag: {
      zh: '手机 · 零安装离线 PWA',
      en: 'Phone · Zero-Install PWA',
    },
    uiTabsPath: 'Scout -> History -> Inbox',
    outcomeNote: {
      zh: '单手拇指盲操录入，弱网/断网秒存本地，可随时回溯改单。',
      en: 'One-thumb bleacher entry, zero-signal local save, and instant edit recovery.',
    },
    primaryCommandLabel: {
      zh: '零安装云端 PWA 入口（也可直接扫 Host :8080 热点二维码）',
      en: 'Zero-Install Cloud PWA URL (Or scan Host :8080 QR)',
    },
    primaryCommand: 'https://lucalmz.github.io/ScoutingPro27/',
    steps: [
      {
        step: '01',
        title: {
          zh: '扫码入场与 10 秒赛前核对',
          en: 'Scan QR & 10s Pre-Match Check',
        },
        body: {
          zh: '手机相机扫码（含 &hp= 主机公钥钉扎）或输入 7 位校验码加入后核对 4 位 SAS；点击「表单」顶部排班横幅一键预填场次/红蓝阵营/队号，并对照实时 Pit 预览卡片。',
          en: 'Join via QR (with &hp= host key pin) or 7-char code and confirm 4-digit SAS; tap the 1-tap Next Match banner on Scout to pre-fill match, alliance, and Team # against the live Pit preview card.',
        },
        commandOrAction: 'Scout -> Tap Next Match Banner -> Verify Pit Intel Card',
      },
      {
        step: '02',
        title: {
          zh: '前 30 秒自动阶段与 Swarm 机动',
          en: '30s Autonomous & Swarm RP',
        },
        body: {
          zh: '单手五步向导第 2 步大号绿色 Hit (+1) 记录自动进球（+3 分/球），勾选 Leave (+3) 与 Loading Zone Park (+5) 计入 Swarm RP。',
          en: 'In Step 2 of the 5-step thumb wizard, tap the large green Hit (+1) pad (+3 pts/ball) and check Full Leave Wall (+3) + Loading Zone Park (+5) for Swarm RP.',
        },
        commandOrAction: 'Step 2 Auto -> Hit (+1) / 0-4 Chips -> Leave +3 -> Park +5',
      },
      {
        step: '03',
        title: {
          zh: '2 分钟手动节奏与 + Next Cycle',
          en: '2-Min TeleOp & + Next Cycle',
        },
        body: {
          zh: '使用 Hit (+1) 与 1–4 球快捷胶囊计数；每次机器人转身取球时按亮绿「+ Next Cycle」采集时间戳，满 ≥6 轮解锁真实 Predict Cycle Time。',
          en: 'Log balls with Hit (+1) or 1-4 preset chips; tap + Next Cycle each turnaround so >=6 logged cycles unlock outlier-trimmed Predict Cycle Time.',
        },
        commandOrAction: 'Step 3 TeleOp -> 1-4 Quick Chips -> + Next Cycle (>= 6 cycles)',
      },
      {
        step: '04',
        title: {
          zh: 'BIOBUZZ 终局、断网提交与改单',
          en: 'BIOBUZZ Endgame & History Edit',
        },
        body: {
          zh: '仅记录最后 60 秒 Nectars (+2)、Bottom Bonus (+5)、Pollens (+2)、Garden (+1) 与 G418/G410；提交后秒进离线队列，误触去「历史 -> 编辑」或导出 .info。',
          en: 'Log last-60s Nectars (+2), Bottom Bonus (+5), Pollens (+2), Garden (+1), and G418/G410; Submit saves to offline queue first, with History -> Edit or USB .info export anytime.',
        },
        commandOrAction: 'Step 4 Endgame -> Submit -> History -> Edit / Offline USB Sync',
      },
    ],
  },
  {
    id: 'pit-crew',
    roleLabel: {
      zh: 'Pit 维修与备战组',
      en: 'Pit Crew & CAD',
    },
    deviceTag: {
      zh: '平板 / 维修台 · Pit Scout & Pit Hub',
      en: 'Tablet · Pit Scout & Pit Hub',
    },
    uiTabsPath: 'Pit Scout -> Pit Hub (Assemblies / Kinematics / Battery Lab)',
    outcomeNote: {
      zh: '3D 机构透明化、5 大模型识别虚电、以及扣掉故障孤立点的发车倒计时。',
      en: '3D subassembly clarity, 5-family false-charge triage, and outlier-resistant countdown.',
    },
    primaryCommandLabel: {
      zh: 'Pit Hub 本地 IndexedDB 与跨设备分享包格式',
      en: 'Pit Hub Local CAD Store & Portable Bundle Extension',
    },
    primaryCommand: 'IndexedDB: sp27_cad_assets_v1 | Bundle: Export / Import .pitbox.json',
    steps: [
      {
        step: '01',
        title: {
          zh: '展位侦察与底盘尺寸/实拍归档',
          en: 'Pit Drawer Specs & WebP Photos',
        },
        body: {
          zh: '同步官方名单后逐队录入底盘类型、真实体重 (lbs)、占地尺寸 (Compact Small ≤15" / Wide Large ~18")、自述分与离线压缩 WebP 实车照。',
          en: 'Sync Official Roster, record drivetrain, weight (lbs), chassis footprint (Compact Small <=15" / Wide Large ~18"), claimed scores, and offline WebP photos in Pit Form Drawer.',
        },
        commandOrAction: 'Pit Scout -> View / Edit Pit Data -> Save Pit Record',
      },
      {
        step: '02',
        title: {
          zh: '导入 3D CAD、幽灵透视与爆炸拆解',
          en: '3D CAD, Ghost X-Ray & Explode',
        },
        body: {
          zh: '在 Pit Hub 导入 .3mf/.glb/.fbx 存入本机 IndexedDB（不占 WebRTC 带宽）；启用 0–100% 爆炸滑块、Ghost X-Ray (0.14)、Hinge/Slider 关节与 8 秒全屏轮播。',
          en: 'Import .3mf/.glb/.fbx into IndexedDB sp27_cad_assets_v1 (off WebRTC); scrub 0-100% Explode, Ghost X-Ray (0.14), Hinge/Slider DOF joints, and 8s Fullscreen Pit Display.',
        },
        commandOrAction: 'Pit Hub -> Ghost / X-Ray Focus -> Export .pitbox.json',
      },
      {
        step: '03',
        title: {
          zh: '12V 电池原子换电与 5 大防虚电诊断',
          en: 'Atomic Swap & 5-Family Battery Lab',
        },
        body: {
          zh: '用单事务「Mount / Swap」完成换电与 15m 冷却防热充互锁；通过 10Ω 负载测试、30m 静置与 DCIR 判别虚电，拦截 FALSE CHARGE 危险电池。',
          en: 'Use atomic Mount / Swap with 15m HOT_CHARGE_RISK interlock; run 10ohm load tests & 30m relaxation checks to block FALSE CHARGE packs before autonomous brownouts.',
        },
        commandOrAction: 'Battery Lab -> Load Test / Inspect -> Mount / Swap',
      },
      {
        step: '04',
        title: {
          zh: '<20m 换电预警与 Median+MAD 延误预测',
          en: '<20m Swap Alert & Pace Predictor',
        },
        body: {
          zh: '开启赛程「Auto Forecast」，用 Median + MAD 剔除单场故障停摆异常点，并在下一场倒计时 <20 分钟且在车电池待检时亮红灯提醒。',
          en: 'Enable Auto Forecast to strip sudden field crashes via Median+MAD (N incident(s) excluded) and trigger the red <20m Battery Swap Check alert automatically.',
        },
        commandOrAction: 'Pit Hub Countdown -> Auto Forecast ON -> < 20m Battery Swap Check',
      },
    ],
  },
  {
    id: 'strategist',
    roleLabel: {
      zh: '教练 / 战术与选联队',
      en: 'Strategist',
    },
    deviceTag: {
      zh: '决策台 · Rankings / Playoff / Whiteboard / AI',
      en: 'Coach Desk · Analytics & AI',
    },
    uiTabsPath: 'Rankings -> Playoff -> Whiteboard -> AI Copilot (Alt+I)',
    outcomeNote: {
      zh: '识破夸大自报的吹牛队，用 5,000 次蒙特卡洛与链式白板锁定胜率。',
      en: 'Spot inflated pit claims, simulate 5,000 playoff brackets, and animate match plans.',
    },
    primaryCommandLabel: {
      zh: '战术助手快捷键与语音直连路由',
      en: 'AI Copilot Shortcut & Full-Duplex Voice Endpoint',
    },
    primaryCommand: 'Alt+I (AI Copilot) | Space (Play Sim) | WS /ws/ai/voice',
    steps: [
      {
        step: '01',
        title: {
          zh: '天梯 4 大核心指标与吹牛指数核验',
          en: 'Rankings Ladder & Brag Index Audit',
        },
        body: {
          zh: '锁定首列 Rule A215 晋级分（含顺延状态徽章），交叉对比 SP-NP OPR、Predict Cycle Time、Swarm RP (≥16) 与 Brag Index（≤1.25x Realistic）。',
          en: 'Inspect pinned Rule A215 Adv. Pts with roll-down badges, cross-check SP-NP OPR, Predict Cycle Time, Swarm RP (>=16), and Brag Index (<=1.25x Realistic).',
        },
        commandOrAction: 'Rankings -> Filter by Tag -> Host Ban Team (>= 3 matches)',
      },
      {
        step: '02',
        title: {
          zh: '双败淘汰赛 5,000 次蒙特卡洛推演',
          en: 'Playoff 5,000-Iter Monte Carlo',
        },
        body: {
          zh: '一键同步官方 4/6/8 联队淘汰赛签表，在 Web Worker 后台跑 3,000–5,000 次模拟输出夺冠概率矩阵与关键 Swing Matches，不覆盖本地沙盒锁定。',
          en: 'One-click sync 4/6/8-alliance double-elim brackets; run 3k-5k Web Worker simulations for Title/Finals/Top-3 heatmaps and Swing Matches without losing What-If locks.',
        },
        commandOrAction: 'Playoff -> Official Sync -> Probability Matrix -> Export .playoff.json',
      },
      {
        step: '03',
        title: {
          zh: 'A1–F6 战术白板磁吸链与动画防撞',
          en: 'A1-F6 Whiteboard & Collision Sim',
        },
        body: {
          zh: '在 Auto / TeleOp / Endgame 三图层拖拽 R1/R2/B1/B2 图标并绘制磁吸序号轨迹链，按空格键以 0.5×/1×/2× 回放动画，提前排查中场撞车。',
          en: 'Sketch Auto/TeleOp/Endgame snap-chains on the A1-F6 grid with R1/R2/B1/B2 tokens, then press Space to animate at 0.5x/1x/2x and catch mid-field collisions early.',
        },
        commandOrAction: 'Whiteboard -> Chain Tool -> Space (Play Sim 0.5x / 1x / 2x)',
      },
      {
        step: '04',
        title: {
          zh: '多协议 AI Ask / ⚡ Turbo 与全双工语音',
          en: 'Multi-Protocol AI Ask / Turbo / Voice',
        },
        body: {
          zh: '按 Alt+I 绑定 Gemini / OpenAI / Claude / DeepSeek / Ollama；Ask 只读分析，Turbo 提供 25 个原生工具（预检暂存 + 风险确认卡 + 一键 LWW 回滚），或直连 Gemini Live Duplex 1 / Live 1 / OpenAI Realtime 语音工具调用。',
          en: 'Press Alt+I to bind Gemini, OpenAI, Claude, DeepSeek, or Ollama; Ask stays read-only, Turbo exposes 25 native tools (preflight staging + confirmation cards + LWW undo), and Duplex 1 / Live 1 / OpenAI Realtime support live voice tool calls.',
        },
        commandOrAction: 'Alt+I -> /pick | /compare | /audit | /playoff -> Live Voice',
      },
    ],
  },
] as const;

export interface EngineeringProofCard {
  readonly id: string;
  readonly eyebrow: string;
  readonly metric: string;
  readonly title: LocalizedText;
  readonly detail: LocalizedText;
  readonly sourceRef: string;
}

export const ENGINEERING_PROOF_CARDS: readonly EngineeringProofCard[] = [
  {
    id: 'automated-tests',
    eyebrow: 'QA GATE · CI VERIFIED',
    metric: '1,408',
    title: {
      zh: '自动化单测 + 11 套全栈 E2E',
      en: 'Automated Unit & 11 E2E Suites',
    },
    detail: {
      zh: '1,093 个 Vitest 5 前端用例（132 文件）+ 315 个 JUnit 6 后端通过用例（55 类，1 项实时 API 配额跳过，JaCoCo 82.04%）+ 11 套 Puppeteer E2E（另含 prometheus-sync@0.3.1 275 项内核单测）。',
      en: '1,093 Vitest 5 specs (132 files) + 315 passing JUnit 6 tests (55 classes, 1 live-API quota-skipped, JaCoCo 82.04%) + 11 Puppeteer E2E suites (plus 275 kernel tests in prometheus-sync@0.3.1).',
    },
    sourceRef: 'README.md · Backend/pom.xml',
  },
  {
    id: 'i18n-zero-cloud',
    eyebrow: 'BILINGUAL · $0 CLOUD COST',
    metric: '2,104',
    title: {
      zh: '双语词条 · 年云端运维 $0/yr',
      en: 'i18n Keys · $0/yr Cloud Hosting',
    },
    detail: {
      zh: 'en.json / zh.json 2,104 条中英双语键全覆盖，配合 Workbox 141 项离线资源预缓存，零云端数据库与后端月租。',
      en: 'Complete en.json / zh.json bilingual coverage across 2,104 keys plus 141 Workbox precached PWA assets — zero recurring cloud server fees.',
    },
    sourceRef: 'CONTRACT.md §16 · README.md',
  },
  {
    id: 'crdt-hlc',
    eyebrow: 'PROMETHEUS-SYNC 0.3.1 · CRDT',
    metric: '10-Table',
    title: {
      zh: 'TinyBase CRDT · 3-RTT 晶振时钟',
      en: 'TinyBase CRDT · 3-RTT HLC',
    },
    detail: {
      zh: '10 表单元格级合并，3 轮 min-RTT 校准（拒收 >300s 偏移包），内置 &hp= Host 指纹钉扎、发现心跳验签、60 KiB keepalive 守卫与关机刷盘至 H2 2.6。',
      en: '10 cell-level CRDT tables, 3-RTT clock calibration (rejects >300s skew), &hp= host key pinning, signed discovery heartbeats, 60 KiB keepalive guard, and shutdown flush to H2 2.6.',
    },
    sourceRef: 'CONTRACT.md §10 · prometheus-sync@0.3.1',
  },
  {
    id: 'analytics-ast',
    eyebrow: 'AI NATIVE TOOLS · MOTION >=200MS',
    metric: '25 Tools',
    title: {
      zh: '25 原生 AI 工具 · 27 函数公式 AST',
      en: '25 Native AI Tools · 27 AST Funcs',
    },
    detail: {
      zh: 'Java + TS 双端同步 Rule A215（ALPHA=1.07）与零 eval AST 引擎；AI 升级为 25 个原生工具配预检暂存与一键 LWW 回滚，全站动效受 >=200ms 扫描守卫。',
      en: 'Isomorphic Rule A215 (ALPHA=1.07) & zero-eval AST parser; 25 native AI tools with preflight staging & LWW undo, plus automated >=200ms motion-floor checks.',
    },
    sourceRef: 'turboAgent.ts · motionDurationFloor.test.ts',
  },
] as const;

export interface QuickstartStepSpec {
  readonly id: string;
  readonly badge: string;
  readonly title: LocalizedText;
  readonly description: LocalizedText;
  readonly command?: string;
  readonly note?: LocalizedText;
}

export interface QuickstartDistributionSpec {
  readonly id: 'installer' | 'android' | 'pwa' | 'source';
  readonly tabLabel: LocalizedText;
  readonly microBadge: string;
  readonly headline: LocalizedText;
  readonly summary: LocalizedText;
  readonly items: readonly QuickstartStepSpec[];
}

export const QUICKSTART_DISTRIBUTIONS: readonly QuickstartDistributionSpec[] = [
  {
    id: 'installer',
    tabLabel: {
      zh: '桌面安装包 (.msi / .dmg)',
      en: 'Release Installer (.msi / .dmg)',
    },
    microBadge: 'GITHUB RELEASES · WINDOWS & APPLE SILICON',
    headline: {
      zh: '领队主机一键安装（含 macOS Gatekeeper 放行）',
      en: 'One-click Desktop Host setup with Gatekeeper bypass',
    },
    summary: {
      zh: '从 GitHub Releases 下载原生安装包，内置 Java 21 运行时、JCEF Chromium 152 与本地 H2 2.6 数据库。',
      en: 'Download prebuilt native installers from GitHub Releases bundling Java 21, JCEF Chromium 152, and embedded H2 2.6 storage.',
    },
    items: [
      {
        id: 'win-msi',
        badge: 'WINDOWS · .MSI',
        title: {
          zh: 'Windows (ScoutingPro27-windows-<ver>.msi)',
          en: 'Windows (ScoutingPro27-windows-<ver>.msi)',
        },
        description: {
          zh: '运行 MSI 安装向导；若 SmartScreen 提示「Windows 已保护你的电脑」，点击「更多信息 -> 仍要运行」；首次启动批准 UAC 仅为 java.exe / jcef_helper.exe 添加 TCP 8080 与 UDP edge=yes 规则，绝不改动路由表，Clash/Sing-box TUN 代理可无感共存。',
          en: 'Run the MSI wizard; if SmartScreen prompts "Windows protected your PC", click More info -> Run anyway. One-time UAC adds scoped java.exe/jcef_helper.exe rules (TCP 8080 + UDP edge=yes) without touching routing tables, keeping Clash/Sing-box TUN proxies untouched.',
        },
      },
      {
        id: 'mac-dmg-settings',
        badge: 'MACOS · OPTION A',
        title: {
          zh: 'macOS Apple Silicon — 系统设置放行（推荐）',
          en: 'macOS Apple Silicon — System Settings (Recommended)',
        },
        description: {
          zh: '将应用拖入 Applications 后双击一次并点「完成」；打开「系统设置 -> 隐私与安全性 -> 安全性」，点击「仍要打开」即可（适用于 macOS 15 Sequoia / 26 Tahoe+）。',
          en: 'Drag ScoutingPro27 into Applications, double-click once and click Done; then open System Settings -> Privacy & Security -> Security -> Open Anyway (required on macOS 15 Sequoia / 26 Tahoe+).',
        },
      },
      {
        id: 'mac-dmg-xattr',
        badge: 'MACOS · OPTION B',
        title: {
          zh: 'macOS 终端一行命令清除隔离属性（最快）',
          en: 'macOS One-Line Terminal Quarantine Clear (Fastest)',
        },
        description: {
          zh: '由于开源包采用本地 ad-hoc 签名，也可直接在终端运行以下命令清除下载隔离属性，之后双击即开。',
          en: 'Open-source builds carry an ad-hoc Apple Silicon signature; run this once in Terminal to clear quarantine, then double-click normally.',
        },
        command: 'xattr -cr /Applications/ScoutingPro27.app',
        note: {
          zh: '或执行：xattr -dr com.apple.quarantine /Applications/ScoutingPro27.app',
          en: 'Alternative: xattr -dr com.apple.quarantine /Applications/ScoutingPro27.app',
        },
      },
    ],
  },
  {
    id: 'android',
    tabLabel: {
      zh: 'Android (.apk)',
      en: 'Android (.apk)',
    },
    microBadge: 'DUAL FLAVOR · FULL (GMS) & FOSS (NO GMS)',
    headline: {
      zh: '双版本 Android APK（按 GMS 与系统语言智能推荐，支持一键切换）',
      en: 'Dual Android APKs (auto-matched by GMS & locale, always switchable)',
    },
    summary: {
      zh: 'Portal 会依据设备信号、时区、系统语言与厂商字体自动高亮推荐版本；你随时可以改下另一变体。HarmonyOS 5+ 与 iOS 请直接打开 Cloud PWA。',
      en: 'Portal highlights the best APK variant from device signals, timezone, system locale, and OEM fonts while keeping both one click away. HarmonyOS 5+ and iOS use the Cloud PWA directly.',
    },
    items: [
      {
        id: 'android-foss',
        badge: 'ANDROID · FOSS (ZERO GMS)',
        title: {
          zh: 'FOSS 纯净版（零 GMS · AOSP Wi-Fi Direct / BLE）',
          en: 'FOSS Edition (Zero GMS · AOSP Wi-Fi Direct / BLE)',
        },
        description: {
          zh: '不含任何 Google 服务依赖，纯 AOSP Wi-Fi Direct / BLE 近场发现 + 局域网 WebRTC 同步。推荐给国行 Android（小米 / OPPO / vivo / 荣耀）、华为 / HarmonyOS 4.x / EMUI 及去谷歌设备。',
          en: 'Contains zero Google Play Services dependencies, using pure AOSP Wi-Fi Direct / BLE plus LAN WebRTC sync. Recommended for Mainland China Android phones (Xiaomi / OPPO / vivo / Honor), Huawei / HarmonyOS 4.x / EMUI, and de-Googled devices.',
        },
      },
      {
        id: 'android-full',
        badge: 'ANDROID · FULL (GMS NEARBY)',
        title: {
          zh: 'Full 完整版（Google Nearby + AOSP 自动回退）',
          en: 'Full Edition (Google Nearby + AOSP Auto-Fallback)',
        },
        description: {
          zh: '内置 Google Nearby Connections P2P 发现通道，在无 GMS 环境下仍会自动降级至 AOSP Wi-Fi Direct / BLE。推荐给 Pixel、三星及海外 / 繁体中文 GMS 设备。',
          en: 'Bundles Google Nearby Connections P2P discovery with automatic runtime fallback to AOSP Wi-Fi Direct / BLE. Recommended for Pixel, Samsung, and international GMS devices.',
        },
      },
      {
        id: 'harmony-ios-pwa',
        badge: 'HARMONYOS 5+ / IOS · PWA',
        title: {
          zh: 'HarmonyOS 5+ 与 iOS / iPadOS 请使用 Cloud PWA',
          en: 'HarmonyOS 5+ & iOS / iPadOS: Launch Cloud PWA',
        },
        description: {
          zh: '纯血鸿蒙 HarmonyOS 5+（OpenHarmony）已移除 Android 运行时无法安装 .apk，iOS / iPadOS 不支持侧载 APK。请在浏览器打开 Cloud PWA 并「添加到主屏幕」，同样支持离线缓存与点对点同步。',
          en: 'HarmonyOS 5+ (OpenHarmony / NEXT) dropped the Android AOSP runtime and cannot install .apk files, and iOS/iPadOS cannot sideload APKs. Open the Cloud PWA and tap Add to Home Screen for full offline caching and P2P sync.',
        },
      },
    ],
  },
  {
    id: 'pwa',
    tabLabel: {
      zh: '云端 / 局域网 PWA',
      en: 'Cloud / LAN PWA',
    },
    microBadge: 'WORKBOX · 148 PRECACHED ASSETS',
    headline: {
      zh: '看台侦察员零下载，扫码或浏览器直开',
      en: 'Zero-download bleacher scouting via Cloud PWA or Host hotspot',
    },
    summary: {
      zh: '打开 GitHub Pages 托管 PWA 或连接领队笔记本的 :8080 局域网热点，首次加载后即可完全离线运行。',
      en: 'Open the hosted Cloud PWA or scan the Host laptop :8080 hotspot QR in dead venues — caches locally for offline operation.',
    },
    items: [
      {
        id: 'cloud-pwa-url',
        badge: 'PUBLIC CLOUD PWA',
        title: {
          zh: '官方静态 Cloud PWA 网址',
          en: 'Official Hosted Cloud PWA URL',
        },
        description: {
          zh: '部署于 GitHub Pages（支持 github.io / pages.dev / vercel.app 零后端自动回退），所有记录存本地 IndexedDB 并走 WebRTC 点对点同步。',
          en: 'Hosted on GitHub Pages with handleStaticHostFallback (also works on pages.dev / vercel.app), persisting locally in IndexedDB and syncing over WebRTC.',
        },
        command: 'https://lucalmz.github.io/ScoutingPro27/',
      },
      {
        id: 'lan-hotspot-pwa',
        badge: 'ARENA LAN / HOTSPOT',
        title: {
          zh: '体育馆无网环境：主机 :8080 热点直接下发',
          en: 'Zero-Internet Venue: Served Directly from Host :8080',
        },
        description: {
          zh: '主机开启热点并在「手机扫码」切换「赛场内网 / 热点 (纯离线)」，队员手机扫码即可直接从桌面端内置 Javalin 拉取离线 PWA 与局域网 WS 信令。',
          en: 'Turn on a laptop hotspot and select Arena LAN / Hotspot (Offline) inside Mobile QR; phones fetch the PWA bundle from :8080 and signal over WS /ws/signal/{room}.',
        },
        command: 'http://192.168.137.1:8080/#/join',
      },
      {
        id: 'build-pwa-cmd',
        badge: 'SELF-HOST PWA',
        title: {
          zh: '自行构建独立静态 PWA（输出 frontend/dist-pwa）',
          en: 'Build Standalone Static PWA Bundle (dist-pwa)',
        },
        description: {
          zh: '可一键打包成纯静态文件部署至任意校内服务器、Cloudflare Pages 或 Vercel。',
          en: 'Outputs a self-contained static Workbox PWA ready for Cloudflare Pages, Vercel, Netlify, or school hosting.',
        },
        command: 'cd frontend && npm install && npm run build:pwa',
      },
    ],
  },
  {
    id: 'source',
    tabLabel: {
      zh: '从源码构建与验证',
      en: 'Build from Source',
    },
    microBadge: 'JDK 21+ · MAVEN 3.8+ · NODE >=22.18 / 24.12',
    headline: {
      zh: '前后端源码编译、无头启动与 1,408 项全量回归',
      en: 'Compile frontend into Backend classpath, launch, and verify',
    },
    summary: {
      zh: '需要二次开发、定制公式或校队自编译 Fat JAR？三步命令即可从源码构建并运行完整单测与 E2E。',
      en: 'Customize rules, inspect the AST engine, or package a standalone Fat JAR (target/ScoutingPro27.jar) directly from source.',
    },
    items: [
      {
        id: 'build-frontend',
        badge: 'STEP 1 · FRONTEND',
        title: {
          zh: '编译 Vue 3 前端资产进 Backend 静态资源目录',
          en: 'Build Vue 3 + PWA Assets into Backend Classpath',
        },
        description: {
          zh: '执行 vue-tsc 严格类型检查并输出至 Backend/src/main/resources/public（支持 --headless / --port=N / --data-dir=<path> / --jcef-prewarm 参数）。',
          en: 'Runs vue-tsc strict type-check and builds production bundles + Workbox service worker into Backend static resources.',
        },
        command: 'cd frontend && npm install && npm run build',
      },
      {
        id: 'run-backend',
        badge: 'STEP 2 · BACKEND HOST',
        title: {
          zh: '启动桌面 / 无头服务端并打包可执行 Fat JAR',
          en: 'Launch Backend Host & Package Fat JAR',
        },
        description: {
          zh: '通过 Maven 直接启动（带 --headless 跳过 JCEF 桌面窗），或打包为 target/ScoutingPro27.jar 分发。',
          en: 'Start Javalin + H2 directly via Maven (--headless skips the JCEF desktop shell), or assemble target/ScoutingPro27.jar.',
        },
        command:
          'cd ../Backend && mvn compile exec:java -Dexec.mainClass="com.bear27570.app.Main" -Dexec.args="--headless --port=8080"',
        note: {
          zh: '打包可执行 Fat JAR：mvn package -DskipTests',
          en: 'Package standalone Fat JAR: mvn package -DskipTests',
        },
      },
      {
        id: 'verify-suites',
        badge: 'STEP 3 · QA SUITES',
        title: {
          zh: '运行 1,408 项单元与 11 套 Puppeteer E2E 套件',
          en: 'Run 1,408 Unit Tests & 11 Puppeteer E2E Suites',
        },
        description: {
          zh: '分别在 frontend/ 与 Backend/ 运行 Vitest 5（1,093）、JUnit 6（315 通过，1 项实时 API 配额跳过，JaCoCo 82.04%）与 11 套全栈 E2E。',
          en: 'Execute frontend Vitest 5 (1,093), backend JUnit 6 (315 passing, 1 live-API quota-skipped, JaCoCo 82.04%), and 11 full-stack Puppeteer E2E suites.',
        },
        command: 'cd frontend && npm run type-check && npx vitest run',
        note: {
          zh: '后端单测：cd Backend && mvn test · 全栈 E2E：cd frontend && npm run test:e2e',
          en: 'Backend: cd Backend && mvn test | E2E: cd frontend && npm run test:e2e',
        },
      },
    ],
  },
] as const;
