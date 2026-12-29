import type { DemoTabId, LocalizedText, TutorialDeviceId, TutorialTopicId } from '@/types/portal';

export interface DeviceTutorialStep {
  readonly step: string;
  readonly title: LocalizedText;
  readonly action: LocalizedText;
  readonly verify: LocalizedText;
  readonly warning?: LocalizedText;
  readonly command?: string;
}

export interface DeviceTutorialTrack {
  readonly id: TutorialDeviceId;
  readonly badge: string;
  readonly shortLabel: LocalizedText;
  readonly title: LocalizedText;
  readonly subtitle: LocalizedText;
  readonly recommendedFor: LocalizedText;
  readonly downloadKind: 'windows' | 'mac-arm64' | 'android-foss' | 'android-full' | 'pwa';
  readonly steps: readonly DeviceTutorialStep[];
}

export interface TutorialTableBlock {
  readonly kind: 'table';
  readonly caption?: LocalizedText;
  readonly headers: readonly LocalizedText[];
  readonly rows: readonly (readonly LocalizedText[])[];
}

export interface TutorialStepsBlock {
  readonly kind: 'steps';
  readonly items: readonly {
    readonly badge?: string;
    readonly title: LocalizedText;
    readonly body: LocalizedText;
    readonly command?: string;
  }[];
}

export interface TutorialCalloutBlock {
  readonly kind: 'callout';
  readonly tone: 'info' | 'warning' | 'tip';
  readonly title: LocalizedText;
  readonly body: LocalizedText;
  readonly command?: string;
}

export interface TutorialFaqBlock {
  readonly kind: 'faq';
  readonly items: readonly {
    readonly q: LocalizedText;
    readonly a: LocalizedText;
  }[];
}

export type TutorialContentBlock =
  | TutorialTableBlock
  | TutorialStepsBlock
  | TutorialCalloutBlock
  | TutorialFaqBlock;

export interface TutorialSection {
  readonly id: string;
  readonly badge: string;
  readonly title: LocalizedText;
  readonly summary: LocalizedText;
  readonly blocks: readonly TutorialContentBlock[];
}

export interface TutorialTopicArea {
  readonly id: TutorialTopicId;
  readonly badge: string;
  readonly shortLabel: LocalizedText;
  readonly title: LocalizedText;
  readonly subtitle: LocalizedText;
  readonly demoTab?: DemoTabId;
  readonly sections: readonly TutorialSection[];
}

export const DEVICE_TUTORIAL_TRACKS: readonly DeviceTutorialTrack[] = [
  {
    id: 'windows',
    badge: 'DESKTOP HOST · .MSI',
    shortLabel: { zh: 'Windows 主机', en: 'Windows Host' },
    title: {
      zh: 'Windows 笔记本主机（.msi 安装包）',
      en: 'Windows Laptop Host (.msi Installer)',
    },
    subtitle: {
      zh: '全队唯一的主控大脑：内置 Java 21 + Javalin 7.3 + H2 嵌入式数据库 + JCEF 浏览器，零云端成本开箱即用。',
      en: 'The arena authority laptop: bundled Java 21 + Javalin 7.3 + loopback H2 database + JCEF browser at $0/yr hosting cost.',
    },
    recommendedFor: {
      zh: 'Windows 10 / 11 (x64) · 队长 / 排班主机 / 维修区大屏',
      en: 'Windows 10 / 11 (x64) · Head Scout / Host Laptop / Pit Display',
    },
    downloadKind: 'windows',
    steps: [
      {
        step: '01',
        title: { zh: '下载并放行 SmartScreen', en: 'Download & Pass SmartScreen' },
        action: {
          zh: '点击上方按钮下载 ScoutingPro27-windows-x.x.x.msi。若弹出蓝色「Windows 已保护你的电脑」拦截提示，点「更多信息」→「仍要运行」，按向导选择安装目录完成安装。',
          en: 'Download ScoutingPro27-windows-x.x.x.msi above. If SmartScreen shows "Windows protected your PC", click "More info" → "Run anyway" and finish the setup wizard.',
        },
        verify: {
          zh: '桌面与开始菜单出现 ScoutingPro27 图标，双击后正常弹出圆角深色工作台窗口。',
          en: 'ScoutingPro27 shortcut appears in the Start Menu and launches the dark frameless workbench window.',
        },
        warning: {
          zh: '开源发行版暂未购置商用 EV 代码签名证书，SmartScreen 提示属正常现象；请仅从本官网或官方 GitHub Releases 下载并核对 SHA256SUMS.txt。',
          en: 'Open-source builds are not EV-signed, so SmartScreen warns on first run. Download exclusively from this portal or GitHub Releases and verify SHA256SUMS.txt.',
        },
      },
      {
        step: '02',
        title: { zh: '批准一次受限 UAC 防火墙规则', en: 'Approve Scoped UAC Firewall Rules' },
        action: {
          zh: '首次启动弹出 UAC 提权询问时点击「是」。程序仅针对当前 java.exe 与内置 jcef_helper.exe 添加 TCP 8080（局域网扫码）与 WebRTC UDP（含 edge=yes 边缘穿透）的入站允许规则。',
          en: 'Click "Yes" on the first-launch UAC prompt. Rules are strictly scoped to the bundled java.exe and jcef_helper.exe for TCP 8080 (LAN QR) and edge-traversal WebRTC UDP.',
        },
        verify: {
          zh: '不会修改 Windows 路由表、InterfaceMetric 或 WeakHost，Clash / Mihomo / Sing-box 等代理软件照常联网不断流。',
          en: 'OS routing tables, InterfaceMetric, and WeakHost remain untouched — Clash / Mihomo / Sing-box stay completely functional.',
        },
      },
      {
        step: '03',
        title: { zh: '体育馆无外网：开移动热点组纯离线局域网', en: 'Zero-Internet Venue: Mobile Hotspot LAN' },
        action: {
          zh: '打开 Windows 设置 → 网络和 Internet → 移动热点（开启后默认网关通常为 192.168.137.1）。回到软件建赛后点顶栏「手机扫码」，切至「赛场内网 / 热点 (纯离线)」。',
          en: 'Enable Windows Settings → Network & Internet → Mobile hotspot (typically 192.168.137.1). Inside your event, click "QR Code" and switch to "Arena LAN / Hotspot (Offline)".',
        },
        verify: {
          zh: '手机无需外网流量，扫码直接从电脑 :8080 拉取页面并通过 /ws/signal/{room} 完成毫秒级 P2P 同步。',
          en: 'Phones scan without internet, load the offline bundle from :8080, and sync over /ws/signal/{room}.',
        },
      },
      {
        step: '04',
        title: { zh: '内置数据落盘与一键检查更新', en: 'Local H2 Durability & In-App Updates' },
        action: {
          zh: '所有赛事、记录、自定义字段与照片自动写入本机回环 H2 2.6 数据库（127.0.0.1），关机退出前会自动强制刷盘脏行。点击顶栏「检查更新」即可检测新版本。',
          en: 'All events, records, custom fields, and photos persist in the loopback H2 2.6 DB (127.0.0.1) with automatic shutdown flush. Use the topbar "Updates" button to check releases.',
        },
        verify: {
          zh: '重启电脑后历史比赛与排班原样恢复；如有备机，可在另一台电脑登录同一房主账号发起 hostEpoch 防脑裂接管。',
          en: 'Everything survives reboots; on crash, log into the same Host account on a backup laptop for split-brain-proof hostEpoch takeover.',
        },
      },
    ],
  },
  {
    id: 'macos',
    badge: 'APPLE SILICON · .DMG',
    shortLabel: { zh: 'macOS 主机', en: 'macOS Host' },
    title: {
      zh: 'macOS Apple Silicon 主机（.dmg · 含 Gatekeeper 放行）',
      en: 'macOS Apple Silicon Host (.dmg · Gatekeeper Bypass)',
    },
    subtitle: {
      zh: '专为 M1 / M2 / M3 / M4 Mac 优化。首次启动需按下列任一方式放行一次 ad-hoc 签名。',
      en: 'Built for M1 / M2 / M3 / M4 Macs. Approve the ad-hoc signature once using any method below.',
    },
    recommendedFor: {
      zh: 'macOS 15 Sequoia / 26 Tahoe+ & 14 Sonoma（Apple Silicon）',
      en: 'macOS 15 Sequoia / 26 Tahoe+ & 14 Sonoma (Apple Silicon)',
    },
    downloadKind: 'mac-arm64',
    steps: [
      {
        step: '01',
        title: { zh: '拖入「应用程序」文件夹', en: 'Drag Into Applications' },
        action: {
          zh: '下载 ScoutingPro27-mac-arm64-x.x.x.dmg 后双击挂载，将 ScoutingPro27 图标拖入 Applications（应用程序）文件夹，然后推出磁盘映像。',
          en: 'Open ScoutingPro27-mac-arm64-x.x.x.dmg, drag ScoutingPro27 into Applications, and eject the disk image.',
        },
        verify: {
          zh: '访达 → 应用程序 中能看到 ScoutingPro27.app。',
          en: 'ScoutingPro27.app appears inside Finder → Applications.',
        },
        warning: {
          zh: 'Intel x86_64 Mac 暂不提供预编译 .dmg，请使用 Cloud PWA 或在本地按源码编译启动（mvn + npm）。',
          en: 'Intel x86_64 Macs do not have a prebuilt .dmg — use the Cloud PWA or run from source via Maven + npm.',
        },
      },
      {
        step: '02',
        title: { zh: '方法一（推荐）：系统设置 →「仍要打开」', en: 'Method 1 (Recommended): Privacy & Security → Open Anyway' },
        action: {
          zh: '先双击打开一次 ScoutingPro27（被拦截后点「完成/好」以登记记录）→ 打开「系统设置」→「隐私与安全性」→ 滑到底部「安全性」→ 点击「仍要打开」→ 验证指纹/密码并点「打开」。',
          en: 'Double-click ScoutingPro27 once and dismiss the prompt → open System Settings → Privacy & Security → scroll to Security → click "Open Anyway" → authenticate and confirm "Open".',
        },
        verify: {
          zh: '只需放行这一次，以后双击图标直接启动无任何弹窗（完全兼容 macOS 15 Sequoia / 26 Tahoe+）。',
          en: 'Required only once; future launches open normally on macOS 15 Sequoia / 26 Tahoe+.',
        },
      },
      {
        step: '03',
        title: { zh: '方法二（最快）：终端一行命令清除隔离属性', en: 'Method 2 (Fastest): Clear Quarantine Attribute' },
        action: {
          zh: '打开「终端 (Terminal)」，复制并执行下方命令，仅需运行一次，即可跳过系统设置直接双击打开。',
          en: 'Open Terminal and run the command below once to clear the download quarantine flag.',
        },
        command: 'xattr -cr /Applications/ScoutingPro27.app',
        verify: {
          zh: '命令无报错返回后，直接双击应用程序中的 ScoutingPro27 即可启动。',
          en: 'After returning cleanly, double-click ScoutingPro27 to launch immediately.',
        },
        warning: {
          zh: '旧版 macOS 14 Sonoma 还可按住 Control 单击应用选「打开」；但苹果自 macOS 15 起已移除右键绕过入口，请使用方法一或方法二。',
          en: 'macOS 14 Sonoma also supports Control-click → Open; macOS 15+ removed that shortcut — use Method 1 or 2.',
        },
      },
      {
        step: '04',
        title: { zh: '授权摄像头与麦克风（TCC 隐私）', en: 'Grant Camera & Mic Permissions (TCC)' },
        action: {
          zh: '使用「扫码加入」或「AI 实时语音」时，macOS 会自动弹出摄像头/麦克风权限提示，点「允许」即可；若误点拒绝，前往 系统设置 → 隐私与安全性 手动勾选 ScoutingPro27。',
          en: 'Allow Camera (QR scan) and Microphone (AI Live Voice) when prompted. Re-enable anytime under System Settings → Privacy & Security.',
        },
        verify: {
          zh: '扫码弹窗能看到实时取景画面，AI 语音按键可正常收音响应。',
          en: 'QR scanner preview renders live video and AI voice captures audio cleanly.',
        },
      },
    ],
  },
  {
    id: 'android-foss',
    badge: 'NO GMS · FOSS .APK',
    shortLabel: { zh: 'Android 国行 / 鸿蒙 4.x', en: 'Android FOSS (No GMS)' },
    title: {
      zh: 'Android 国行 & 华为鸿蒙 4.x（FOSS 零 GMS 版 .apk）',
      en: 'China-ROM Android & HarmonyOS 4.x (Zero-GMS FOSS .apk)',
    },
    subtitle: {
      zh: '字节码级零 Google Play 服务依赖（DEX 0 GMS 引用），内置纯 AOSP 蓝牙/Wi-Fi Direct 近场信使、NFC 电池防虚电、锁屏强提醒与 USB 串口曲线骨架。',
      en: 'Zero Google Play Services bytecode (0 GMS DEX refs) with AOSP BLE/Wi-Fi Direct sync, anti-false-charge NFC, lock-screen alarms, and pluggable USB Serial.',
    },
    recommendedFor: {
      zh: '小米 / 红米 / OPPO / 一加 / vivo / iQOO / 荣耀国行 · 华为 EMUI / HarmonyOS 2–4',
      en: 'Xiaomi / OPPO / vivo / Honor CN ROM · Huawei EMUI / HarmonyOS 2–4',
    },
    downloadKind: 'android-foss',
    steps: [
      {
        step: '01',
        title: { zh: '跳出微信 / QQ 内置浏览器再下载', en: 'Leave WeChat / QQ In-App Browser First' },
        action: {
          zh: '若你是从微信、QQ 或微博点开本页，内置浏览器会拦截 .apk 安装包。请点击右上角「···」→「在浏览器打开」，再下载 ScoutingPro27-android-foss-x.x.x.apk 与 SHA256SUMS.txt。',
          en: 'WeChat/QQ/Weibo block direct .apk downloads. Tap "···" → "Open in Browser", then download ScoutingPro27-android-foss-x.x.x.apk (and optional SHA256SUMS.txt).',
        },
        verify: {
          zh: '文件成功保存至系统「下载」目录（约 2.6 MB）。如当前 Release 尚未挂载 APK，请先点卡片改用 Cloud PWA。',
          en: 'APK saves to Downloads (~2.6 MB). If the current release has not attached APKs yet, launch the Cloud PWA fallback.',
        },
        warning: {
          zh: '华为用户注意：HarmonyOS 2–4（带 Android 底层）可正常安装本 FOSS .apk；若你的手机已升级纯血鸿蒙 HarmonyOS 5+（NEXT / OpenHarmony），请切换至「iOS / 纯血鸿蒙 5+」标签页使用 Cloud PWA。',
          en: 'Huawei note: HarmonyOS 2–4 runs AOSP and installs this FOSS .apk. Pure HarmonyOS 5+ (NEXT/OpenHarmony) dropped AOSP — switch to the iOS / HarmonyOS 5+ PWA tab.',
        },
      },
      {
        step: '02',
        title: { zh: '允许安装未知应用 & 关闭纯净模式误拦', en: 'Allow Unknown Apps & Install APK' },
        action: {
          zh: '点击下载好的 .apk，按系统提示开启「允许来自此来源的应用」。小米 HyperOS / 华为鸿蒙 4.x / OPPO ColorOS / vivo OriginOS 若提示风险校验，可核对官网 SHA256SUMS.txt 后选「继续安装 / 了解风险仍安装」。',
          en: 'Tap the downloaded .apk and enable "Install unknown apps" for your browser. On HyperOS / HarmonyOS 4.x / ColorOS / OriginOS, verify against SHA256SUMS.txt and proceed.',
        },
        verify: {
          zh: '桌面生成 ScoutingPro 27 图标，打开后无需 Google 账号、无任何 GMS 弹窗即可进入赛事大厅。',
          en: 'App launches directly into the lobby with zero Google account prompts or missing-GMS dialogs.',
        },
      },
      {
        step: '03',
        title: { zh: '完成赛场防杀后台与锁屏闹钟体检', en: 'Complete Background & Lock-Screen Alarm Checklist' },
        action: {
          zh: '要保证比赛 <20m 换电闹钟在黑屏/深度休眠下准时亮屏响铃，请依次开启：① 通知权限 ② 锁屏全屏意图 (Full-Screen Intent) ③ 精确闹钟 ④ 忽略电池优化，并在国产 ROM 设置中开启「允许自启动 + 允许后台高耗电 + 锁屏显示」。',
          en: 'For reliable <20m swap alarms in Deep Doze, enable: (1) Notifications (2) Full-Screen Intent (3) Exact Alarms (4) Unrestricted Battery, plus OEM Autostart / Lock-screen display.',
        },
        verify: {
          zh: '应用内触发测试告警时，锁屏界面能在 <100ms 内亮屏显示深色高对比「Open Pit Hub」全屏提醒页。',
          en: 'Test alarm wakes the lock screen in <100ms with the dark high-contrast "Open Pit Hub" alert.',
        },
      },
      {
        step: '04',
        title: { zh: '无网近场互传 & NFC / USB 电池操作', en: 'Offline Near-Field Sync, NFC & USB OTG' },
        action: {
          zh: '① 无网零路由器：开启蓝牙/Wi-Fi，在近场同步中使用「AOSP 兼容模式」（BLE 广播 + Wi-Fi Direct + ECDH AES-256-GCM 加密，国行与海外 Pixel/三星全队互通）；② NFC：贴触抗金属 NTAG215 电池标签即读即诊，虚电触发急促三连震+提示音；③ USB：OPPO/vivo/一加连接 OTG 串口前需先在系统设置打开「OTG 连接」（10 分钟无连接自动关闭）。',
          en: '(1) Offline P2P: enable Bluetooth/Wi-Fi and pick AOSP Compat mode (BLE + Wi-Fi Direct + AES-256-GCM, interoperable across all brands). (2) NFC: tap anti-metal NTAG215 tags; false charge triggers triple buzz. (3) USB: toggle OTG ON on OPPO/vivo/OnePlus (auto-off after 10 min).',
        },
        verify: {
          zh: '扫码连上桌面主机 :8080 后自动走原生 OkHttp 中继无 Mixed Content；后续更新直接在 App 内「检查更新」自动校验 SHA-256 与证书指纹后覆盖安装。',
          en: 'Scanning the Desktop Host :8080 QR enables OkHttp LAN relay without Mixed Content; future updates verify SHA-256 + signer continuity in-app.',
        },
      },
    ],
  },
  {
    id: 'android-full',
    badge: 'GMS NEARBY · FULL .APK',
    shortLabel: { zh: 'Android 海外 / GMS', en: 'Android Full (GMS)' },
    title: {
      zh: 'Android 海外 / GMS 机型（Full 版 .apk）',
      en: 'International / GMS Android (Full Edition .apk)',
    },
    subtitle: {
      zh: '集成 Google Nearby Connections 19.5.1（P2P_CLUSTER + 4 位 SAS + 在线自动非破坏模式）并在无 GMS 时自动降级至 AOSP 引擎。',
      en: 'Includes Google Nearby Connections 19.5.1 (P2P_CLUSTER + 4-digit SAS + non-disruptive LAN protection) with automatic AOSP fallback if GMS is absent.',
    },
    recommendedFor: {
      zh: 'Google Pixel / 三星国际版 / 摩托罗拉 / 索尼 / 含完整 Google Play 服务机型',
      en: 'Google Pixel / Global Samsung / Motorola / Sony / devices with Google Play Services',
    },
    downloadKind: 'android-full',
    steps: [
      {
        step: '01',
        title: { zh: '下载并安装 Full 版 .apk', en: 'Download & Install Full .apk' },
        action: {
          zh: '下载 ScoutingPro27-android-full-x.x.x.apk（约 3.1 MB），按系统提示授予浏览器「Install unknown apps」权限完成安装。',
          en: 'Download ScoutingPro27-android-full-x.x.x.apk (~3.1 MB) and allow "Install unknown apps" for your browser.',
        },
        verify: {
          zh: '启动后顶部/系统诊断显示 flavor = full 且 gmsAvailable = true（若某台手机无 GMS，会自动无感回退到 AOSP 引擎）。',
          en: 'Diagnostics report flavor = full and gmsAvailable = true (automatically falls back to AOSP if GMS is unavailable).',
        },
      },
      {
        step: '02',
        title: { zh: '扫码绑定主机或开启 Google Nearby 近场摆渡', en: 'Scan Host QR or Start Nearby Cluster' },
        action: {
          zh: '有热点/路由时扫描桌面主机 :8080 二维码，原生 OkHttp 自动中继全部 API 与信令（同时 Nearby 自动切为 NON_DISRUPTIVE，不抢占 Wi-Fi）。无网无路由时开启蓝牙+Wi-Fi 直接近场发现并核对 4 位校验码（authenticationDigits）。',
          en: 'Scan the Desktop Host :8080 QR for OkHttp relay (Nearby switches to NON_DISRUPTIVE so Wi-Fi never drops). In pure offline venues, use Nearby discovery and confirm the 4-digit SAS code.',
        },
        verify: {
          zh: '跨品牌混用提示：若队内同时有国行无 GMS 手机，请在两端统一勾选「AOSP 兼容模式」实现跨品牌直连互传。',
          en: 'Mixed-team tip: switch both phones to "AOSP Compat Mode" when pairing Full phones with zero-GMS China-ROM phones.',
        },
      },
      {
        step: '03',
        title: { zh: '授权近场、通知、全屏意图与 NFC / USB', en: 'Grant Nearby, Alarm, NFC & USB Permissions' },
        action: {
          zh: '在 Android 12–16 上授予蓝牙（neverForLocation，不强求定位）、Nearby Wi-Fi Devices、通知、Full-Screen Intent 与精确闹钟。NFC 与 USB OTG 支持与 FOSS 版完全一致。',
          en: 'Grant Bluetooth (neverForLocation), Nearby Wi-Fi Devices, Notifications, Full-Screen Intent, and Exact Alarms. NFC and USB OTG features match the FOSS build.',
        },
        verify: {
          zh: '赛场驻留采用 connectedDevice 前台服务（规避 Android 15 dataSync 6 小时硬帽），可全天稳定待命。',
          en: 'Standby uses connectedDevice FGS type (avoiding Android 15\'s 6-hour dataSync cap) for full-day tournaments.',
        },
      },
      {
        step: '04',
        title: { zh: '应用内签名校验自动更新', en: 'Verified In-App Updates' },
        action: {
          zh: '打开赛事大厅顶栏「检查更新」，App 会拉取对应 full 版 APK、校验 SHA256SUMS.txt 并核对新旧 APK 签名证书指纹一致（fail-closed 防篡改）后拉起系统安装器。',
          en: 'Tap "Updates" in the dashboard. The updater fetches the matching full APK, checks SHA256SUMS.txt, and enforces signing-certificate continuity before installing.',
        },
        verify: {
          zh: '升级后本地 IndexedDB 记录、身份密钥与电池闹钟全部无损保留。',
          en: 'Local IndexedDB records, ECDSA identity keys, and persisted alarms remain intact after updating.',
        },
      },
    ],
  },
  {
    id: 'ios-harmony',
    badge: 'CLOUD PWA · NO INSTALL',
    shortLabel: { zh: 'iOS / 纯血鸿蒙 5+', en: 'iOS / HarmonyOS 5+' },
    title: {
      zh: 'iPhone / iPad & 纯血鸿蒙 HarmonyOS 5+（Cloud PWA）',
      en: 'iPhone / iPad & Pure HarmonyOS 5+ (Cloud PWA)',
    },
    subtitle: {
      zh: '无需侧载、无需证书、打开即用：Workbox 预缓存 141 项静态资源，断网照样零延迟打分并存入本机 IndexedDB。',
      en: 'Zero-install offline-first PWA with 141 Workbox-precached assets and persistent local IndexedDB storage.',
    },
    recommendedFor: {
      zh: 'iPhone / iPad (iOS / iPadOS Safari) · 华为纯血鸿蒙 HarmonyOS 5+ / NEXT（OpenHarmony）',
      en: 'iPhone / iPad (Safari) · Huawei HarmonyOS 5+ / NEXT (OpenHarmony)',
    },
    downloadKind: 'pwa',
    steps: [
      {
        step: '01',
        title: { zh: '为什么这里不安装 .apk？', en: 'Why Cloud PWA Instead of .apk?' },
        action: {
          zh: 'iOS / iPadOS 不支持侧载 Android .apk；华为纯血鸿蒙 HarmonyOS 5+（NEXT / OpenHarmony，UA 不含 Android）已移除安卓运行时，同样无法装 .apk。使用 Cloud PWA 可获得完整侦察、展位、白板、排名、Pit Hub 与 WebRTC P2P 同步体验。',
          en: 'iOS/iPadOS cannot sideload APKs, and HarmonyOS 5+ (NEXT/OpenHarmony, no Android token) dropped the AOSP runtime. The Cloud PWA delivers full scouting, Pit Hub, whiteboard, rankings, and WebRTC P2P sync.',
        },
        verify: {
          zh: '打开 https://lucalmz.github.io/ScoutingPro27/（建议在有网时预先打开一次完成离线资源缓存）。',
          en: 'Open https://lucalmz.github.io/ScoutingPro27/ once while online so Workbox caches all 141 assets offline.',
        },
      },
      {
        step: '02',
        title: { zh: '添加到主屏幕变成全屏 App', en: 'Add to Home Screen for Full-Screen Mode' },
        action: {
          zh: 'iPhone / iPad（Safari）：点底部「分享」图标 →「添加到主屏幕」→「添加」。华为鸿蒙 5+（华为浏览器）：点底部菜单 →「添加至桌面」。',
          en: 'iOS/iPadOS Safari: tap Share → Add to Home Screen → Add. HarmonyOS 5+ Huawei Browser: tap Menu → Add to home screen.',
        },
        verify: {
          zh: '从桌面图标启动后隐藏浏览器地址栏，获得接近原生的竖屏大拇指单手向导体验。',
          en: 'Launching from the home icon hides browser chrome and opens the single-handed scouting wizard.',
        },
      },
      {
        step: '03',
        title: { zh: '已知系统边界：后台暂停与物理兜底', en: 'Known OS Limits & Offline Fallbacks' },
        action: {
          zh: 'iOS WebKit 切到后台时会自动暂停 WebRTC 与屏幕常亮；回到前台后本地数据零丢失，系统会在数秒内自动反熵补齐。若场馆严封外网且无热点，可用「U 盘离线同步」导出 .info 经隔空投送 (AirDrop) 交给队长电脑合并。',
          en: 'iOS WebKit pauses WebRTC/Wake Lock while backgrounded; IndexedDB writes stay safe and anti-entropy resumes automatically. In zero-WAN venues, share exported .info files via AirDrop.',
        },
        verify: {
          zh: '状态栏显示绿色在线指示或「已离线缓存」角标，记录提交后绝不会因锁屏切后台而丢失。',
          en: 'Local IndexedDB writes never drop on lock/backgrounding and sync once you return to the tab.',
        },
        warning: {
          zh: '若赛场使用纯离线电脑热点（http://192.168.137.1:8080），直接用系统相机扫电脑二维码即可，无需访问 GitHub Pages。',
          en: 'In zero-WAN hotspot venues (e.g. http://192.168.137.1:8080), scan the Host QR directly with the camera app.',
        },
      },
    ],
  },
];

export const TUTORIAL_TOPIC_AREAS: readonly TutorialTopicArea[] = [
  {
    id: 'onboarding',
    badge: 'PART 01 · CH 1–2',
    shortLabel: { zh: '开场组网与分工', en: 'Setup & Pairing' },
    title: {
      zh: '30 秒赛场分工、免邮箱登录、扫码组网与防脑裂接管',
      en: '30s Role Matrix, Instant Signup, QR Pairing & Failover',
    },
    subtitle: {
      zh: '零基础队员第一次打开软件只需 1 分钟完成起名、扫码进房、核对 4 位 SAS 安全码。',
      en: 'Go from cold launch to verified P2P scouting room in under 60 seconds.',
    },
    demoTab: 'scouts',
    sections: [
      {
        id: 'role-matrix',
        badge: '30-SEC CARD',
        title: { zh: '赛场五岗位极速分工卡', en: '30-Second Arena Role Matrix' },
        summary: {
          zh: '上场前先确认自己的岗位，只盯对应页签，零学习负担。',
          en: 'Confirm your role before qualification matches begin.',
        },
        blocks: [
          {
            kind: 'table',
            headers: [
              { zh: '赛场岗位', en: 'Role' },
              { zh: '常用页签', en: 'Primary Tabs' },
              { zh: '核心职责', en: 'Core Tasks' },
            ],
            rows: [
              [
                { zh: '主机 / 队长（1 台电脑）', en: 'Host / Lead (1 laptop)' },
                { zh: '手机扫码 · 赛程排班 · 考察员与设置', en: 'QR Code · Schedule · Manage' },
                {
                  zh: '建赛、拉人核验 4 位 SAS、绑 FTC 官方代码、拖拽批量排班、开自动延误预测、差额对账、自定义字段/TURN、导出 CSV/.event',
                  en: 'Create event, verify 4-digit SAS, bind FTC Event Code, batch-assign, toggle Auto Forecast, audit scores, manage fields/TURN & exports',
                },
              ],
              [
                { zh: '看台计分员（手机）', en: 'Bleacher Scouter (Phone)' },
                { zh: '表单 · 历史 · 消息箱', en: 'Scout · History · Inbox' },
                {
                  zh: '点顶部排班横幅秒开计分，用大拇指单手向导盲按记录，点错去「历史 → 编辑」修正',
                  en: 'Tap assignment banner, score via 5-step single-handed wizard, fix typos anytime via History → Edit',
                },
              ],
              [
                { zh: '维修区侦察员 (Pit Scout)', en: 'Pit Scouter' },
                { zh: '展位侦察', en: 'Pit Scout' },
                {
                  zh: '抽屉表单登记底盘构型、整机重量、大车/小车体型、放花机构、拍照定妆照与自述分数',
                  en: 'Log drivetrain, weight, footprint, scoring mech, offline WebP photos, and claimed capabilities',
                },
              ],
              [
                { zh: '备战展台 / 电池与 CAD 主管', en: 'Pit Hub / Battery Lead' },
                { zh: '备战展台 (Pit Hub)', en: 'Pit Hub' },
                {
                  zh: '离线加载 .3mf/.glb/.fbx 3D 模型、管理 NiMH/SLA 电池防虚电测试、盯 <20m 换电警报与延误预测（Android 支持 NFC/USB）',
                  en: 'Load offline 3D CAD, run NiMH/SLA false-charge lab, monitor <20m swap alarms & forecast (NFC/USB on Android)',
                },
              ],
              [
                { zh: '教练 / 选联队决策手', en: 'Coach / Strategist' },
                { zh: '排名 · 淘汰赛 · 战术白板 · AI 助手', en: 'Rankings · Playoff · Whiteboard · AI' },
                {
                  zh: '看晋级分（含顺延）、Predict Cycle Time、Swarm RP、吹牛指数、标签/Ban 队、双败蒙特卡洛与 AI 战术问答',
                  en: 'Review Adv. Pts, Predict Cycle Time, Swarm RP, Brag Index, tags/Ban, Playoff MC & AI Copilot',
                },
              ],
            ],
          },
        ],
      },
      {
        id: 'login-and-account',
        badge: 'CH 01',
        title: { zh: '秒建账号、改名/改密码、合并账号与清缓存', en: 'Instant Account, Profile Rename, Merge & Cache' },
        summary: {
          zh: '不需要邮箱，不需要手机号，离线期间依然保持登录态。',
          en: 'No email or phone required — identity persists offline across reloads.',
        },
        blocks: [
          {
            kind: 'steps',
            items: [
              {
                badge: '1',
                title: { zh: '切换语言 & 注册/登录', en: 'Language & Sign Up / Log In' },
                body: {
                  zh: '右上角地球图标随时切换中文/EN；输入队员可识别的昵称和密码（首次使用自动弹出「确认密码」），点「注册并开始」即刻进入赛事大厅。',
                  en: 'Toggle ZH/EN top-right. Enter a recognizable name and password (first-time names prompt Confirm Password) and tap Register & Start.',
                },
              },
              {
                badge: '2',
                title: { zh: '加入或创建赛事', en: 'Join or Create Event' },
                body: {
                  zh: '队员点「加入赛事」（手机端可点「扫码加入」），输入队长给的 7 位 Luhn mod 32 校验邀请码（如 RPC226H，兼容旧版 6 位房）；主机点「创建赛事」或「导入赛事 (.event)」。',
                  en: 'Scouts tap Join Event (or Scan QR) and enter the 7-char Luhn mod 32 invite code (legacy 6-char rooms remain supported). Hosts create or import an .event file.',
                },
              },
              {
                badge: '3',
                title: { zh: '改资料、合并旧账号与清空缓存', en: 'Rename, Merge Accounts & Clear Cache' },
                body: {
                  zh: '点顶栏用户名胶囊可改昵称/密码（房内历史自动重绑定），或点击「合并已有账号数据...」归并旧设备记录；公用设备交接时点大厅右上角「清空缓存」。',
                  en: 'Click your username pill to rename/change password or merge records from an older device. On shared devices, use "Clear Cache" top-right.',
                },
              },
            ],
          },
        ],
      },
      {
        id: 'qr-sas-failover',
        badge: 'CH 02',
        title: { zh: '扫码入场、5 级传输状态、SAS 核验与主机接管', en: 'QR Pairing, 5 Transport Tiers, SAS & Failover' },
        summary: {
          zh: '看懂顶部连接胶囊颜色、4 位安全核验码与主机断电接管流程。',
          en: 'Understand link badges, anti-MITM 4-digit SAS verification, and host crash recovery.',
        },
        blocks: [
          {
            kind: 'table',
            headers: [
              { zh: '状态标签', en: 'Link Badge' },
              { zh: '说明', en: 'Meaning' },
            ],
            rows: [
              [{ zh: 'IPv6 直连 / 局域网直连 / IPv4 打洞', en: 'IPv6 / LAN / IPv4 Direct' }, { zh: '真正的 P2P 毫秒级直连，主机启动时自动尝试 UPnP/PCP 映射 UDP 50000–50009。', en: 'Native P2P milliseconds link; host attempts UPnP/PCP mapping for UDP 50000–50009.' }],
              [{ zh: 'ECDH 加密通道', en: 'ECDH Encrypted Tunnel' }, { zh: '场馆严封 UDP 或手机开 VPN 时 3.8s 自动启用（零 TURN 流量消耗），后台静默探测热切回直连。', en: 'Activates after 3.8s when UDP/VPN blocks punching (0 TURN quota) while probing for direct upgrade.' }],
              [{ zh: 'TURN 中继', en: 'TURN Relay' }, { zh: '仅在前两级均不可用时作为最后保底，房主可在设置中绑定私有 TURN。', en: 'Last-resort fallback; hosts can configure a private encrypted TURN server.' }],
            ],
          },
          {
            kind: 'callout',
            tone: 'info',
            title: { zh: '4 位 SAS 安全核验 & 主机断电防脑裂接管', en: '4-Digit SAS & Split-Brain-Proof Host Takeover' },
            body: {
              zh: '新设备经公网信令入房时会弹出 60 秒倒计时的 4 位数字安全码，当面/语音核对一致后双端点击确认才放行业务同步。若主电脑没电死机，只需在备机登录同一房主账号并点击原赛事，系统即收集手机 Witness 自动晋升 hostEpoch 接管全队数据；若旧主机复活，会自动降级并反熵补齐断电前的独占记录。',
              en: 'New WAN peers confirm a 60s 4-digit SAS code before business data syncs. If the Host laptop dies, log into the same Host account on a backup laptop to gather mobile witnesses and promote hostEpoch — revived old hosts auto-demote and merge exclusive pre-crash records.',
            },
          },
        ],
      },
    ],
  },
  {
    id: 'match-scouting',
    badge: 'PART 02 · CH 3–7, 12',
    shortLabel: { zh: '看台正赛打分', en: 'Match Scouting' },
    title: {
      zh: 'BIOBUZZ 赛季正赛打分（Auto / TeleOp / 无爬升终局 / 手机盲操 / 改单）',
      en: 'BIOBUZZ Match Scoring (Auto / TeleOp / Endgame / Mobile / History)',
    },
    subtitle: {
      zh: '先核对队号防串行，再掌握 Cycle 打卡与「无爬升」BIOBUZZ 终局最后 60 秒规则。',
      en: 'Verify team identity in 10s, log cycles for Predict Cycle Time, and avoid Endgame scoring traps.',
    },
    demoTab: 'scout',
    sections: [
      {
        id: 'prematch-auto',
        badge: 'CH 03–04',
        title: { zh: '赛前 10 秒核对 & 前 30 秒自动阶段 (Auto)', en: '10s Pre-Match Check & 30s Autonomous' },
        summary: {
          zh: '排班指派的队员可直接点击表单顶部横幅自动填好场次、红蓝阵营与队号。',
          en: 'Assigned scouts tap the top banner to autofill match, alliance color, and team number.',
        },
        blocks: [
          {
            kind: 'steps',
            items: [
              {
                badge: '01',
                title: { zh: '选「单队」+ 拨红蓝开关 + 对照蓝卡', en: 'Single Team + Alliance Color + Pit Hint Card' },
                body: {
                  zh: '新手务必选「单队」只盯 1 台车；切红/蓝后整表边框变色防记串。输完队号立刻抬头核对浅蓝展位提示卡（尺寸/机构），100% 避免输错队号。',
                  en: 'New scouts should always use Single Team mode. Switch Red/Blue to tint the form border, then confirm the physical robot matches the Pit Scout hint card.',
                },
              },
              {
                badge: '02',
                title: { zh: 'Auto 进球 +3 / 未进 +1 / 离墙 +3 / 停泊 +5', en: 'Auto: HIT +3 / MISS +1 / Leave +3 / Park +5' },
                body: {
                  zh: '进 1 球点大绿键「HIT +1」（+3 分），打偏点红键「MISS +1」用于统计命中率；完全离开起始墙勾「Leave (+3)」；结束停回装载区勾「Park (+5)」，两者均计入 Swarm RP。点错点「↩ 撤销」。',
                  en: 'Tap HIT +1 (+3 pts) or MISS +1 (accuracy). Check Leave (+3) if completely off the wall and Park (+5) in the loading zone (both count toward Swarm RP). Tap Undo to revert mistakes.',
                },
              },
            ],
          },
        ],
      },
      {
        id: 'teleop-cycle',
        badge: 'CH 05',
        title: { zh: '2 分钟手动阶段 (TeleOp) & 预测单轮耗时计算', en: '2m TeleOp & Predict Cycle Time Math' },
        summary: {
          zh: '每跑完一趟捡球→投球掉头走时，务必点击「▶| 记录新轮次」（满 4 球自动切轮）。',
          en: 'Tap Record New Cycle whenever the robot returns to pick up (auto-advances at 4 balls).',
        },
        blocks: [
          {
            kind: 'callout',
            tone: 'tip',
            title: { zh: '为什么必须打满 ≥ 6 轮才会显示「预测单轮耗时」？', en: 'Why does Predict Cycle Time require >= 6 cycles?' },
            body: {
              zh: '1 个轮次只是时间点，第 1 与第 2 轮之间才是 1 个间隔耗时。系统要求手动阶段有效轮次 ≥ 6 轮（≥ 5 个 ≤120s 有效间隔），自动剔除最快的 1 次极端手滑爆发后，取接下来最快前 4 次间隔的均值。不足 6 轮会诚实显示「— (不足6轮)」。',
              en: 'One cycle is a timestamp; intervals live between cycles. Requiring >= 6 valid cycles (>= 5 gaps <= 120s), the engine drops the single fastest outlier and averages the next 4 fastest gaps.',
            },
          },
        ],
      },
      {
        id: 'endgame-biobuzz',
        badge: 'CH 06',
        title: { zh: 'BIOBUZZ 终局最后 60 秒规则（无爬升！）', en: 'BIOBUZZ Endgame Final 60s (NO Climbing!)' },
        summary: {
          zh: '仅计倒计时进入最后 60 秒（1:00 提示音后）放入花朵的大球 Nectar！',
          en: 'Count Flower Nectar ONLY after the 1:00 final-minute cue!',
        },
        blocks: [
          {
            kind: 'table',
            headers: [
              { zh: '项目', en: 'Scoring Item' },
              { zh: '分值 / 上限', en: 'Points / Cap' },
              { zh: '关键判定说明', en: 'Key Rule' },
            ],
            rows: [
              [{ zh: '花朵大球 (Nectar)', en: 'Flower Nectar' }, { zh: '+2 分/颗 (0–8)', en: '+2/ea (0–8)' }, { zh: '仅计最后 60 秒内投放；联盟全场最多 8 颗。', en: 'Only after 1:00 cue; 8 max per alliance.' }],
              [{ zh: '花朵占底数 (Bottom Nectar)', en: 'Bottom Nectar' }, { zh: '+5 分/朵 (0–4)', en: '+5/ea (0–4)' }, { zh: '哪几朵花底由己方 Nectar 占据；防呆限制 ≤ Nectar 数且 ≤ 4。', en: 'Flowers anchored at bottom by your Nectar; capped by Nectar count and 4.' }],
              [{ zh: '花朵小球 (Pollen) / Garden 推球', en: 'Pollen / Garden' }, { zh: 'Pollen +2 (0–12) · Garden +1 (0–12)', en: 'Pollen +2 · Garden +1' }, { zh: '入花小球记 Pollen；推入角落 Garden 记 Garden。', en: 'Balls in flowers go to Pollen; ground pushes go to Garden.' }],
              [{ zh: '终局停泊 (Park)', en: 'Endgame Park' }, { zh: '+5 分', en: '+5 pts' }, { zh: '停回己方装载区，计入 Swarm RP（联盟合计机动分 ≥16 拿 RP）。', en: 'Parked in loading zone; counts toward Swarm RP (>=16 combined).' }],
              [{ zh: 'G418 掏球 / G410 误投 / Is Broken', en: 'G418 / G410 / Is Broken' }, { zh: '标记开关', en: 'Flags' }, { zh: 'G418：从敌花底口合法掏出 Pollen；G410：60s 前偷放 Nectar（送对手 +20 Major Foul）；Is Broken：半路坏车。', en: 'G418: legal bottom descore; G410: early Nectar (<60s, +20 opponent Major Foul); Is Broken: robot died.' }],
            ],
          },
          {
            kind: 'callout',
            tone: 'info',
            title: { zh: '手机 5 步单手盲操向导 & 历史改单权限（Ch 7 & Ch 12）', en: 'Mobile 5-Step Wizard & History Edits (Ch 7 & 12)' },
            body: {
              zh: '竖屏手机自动切为大拇指盲操向导（1 准备 → 2 自动 → 3 手动 → 4 终局 → 5 提交），断网提交自动加密存入本地队列，有信号秒补传。提交错数随时去「历史 → 编辑」还原整张表单修改；队员可改自己记录，房主可改全场记录。',
              en: 'Portrait phones switch to a thumb-friendly 5-step wizard with offline write queuing. Fix mistakes anytime under History → Edit (scouts edit their own; Hosts edit any record).',
            },
          },
        ],
      },
    ],
  },
  {
    id: 'pit-scout',
    badge: 'PART 03 · CH 8',
    shortLabel: { zh: '维修区展位侦察', en: 'Pit Scout' },
    title: {
      zh: '展位侦察 (Pit Scout)：硬件家底、离线多图与吹牛照妖镜',
      en: 'Pit Scout: Hardware Specs, Offline Photos & Brag Index',
    },
    subtitle: {
      zh: '赛前走访各队展位，把对方「自述理论分」与场上「真实均分」摆在同一张卡片对比。',
      en: 'Audit chassis specs and pit claims before alliances compare them against live match averages.',
    },
    demoTab: 'pit',
    sections: [
      {
        id: 'pit-drawer',
        badge: 'DRAWER FORM',
        title: { zh: '抽屉录入 4 步走与离线拍照', en: '4-Step Drawer Entry & Offline Photos' },
        summary: {
          zh: '筛选器支持快速筛「未录入」与底盘尺寸大小，确保维修区走访零漏队。',
          en: 'Filter unvisited teams or chassis footprint so no pit gets skipped.',
        },
        blocks: [
          {
            kind: 'steps',
            items: [
              { badge: '1', title: { zh: '核对队号 & 核心硬件', en: 'Verify Team # & Hardware' }, body: { zh: '选择底盘构型（麦克纳姆轮 / 全向舵轮 Swerve / 差速 Tank）、填写整机重量 (lbs)、点选车体尺寸（紧凑小车 ≤15" / 标准 16"-17" / 宽体大车 ~18"）。', en: 'Log drivetrain (Mecanum/Swerve/Tank), weight (lbs), and chassis footprint (Compact/Medium/Wide).' } },
              { badge: '2', title: { zh: '勾选关键机构特征', en: 'Toggle Key Mechanisms' }, body: { zh: '大小球通用吞吐 (Universal)、颜色传感器、花底口掏球拆台 (G418)、AprilTag 自动瞄准及抬升/发射机构构型。', en: 'Check Universal intake, color sensor, G418 bottom descore, AprilTag vision, and lift/shooter type.' } },
              { badge: '3', title: { zh: '记录自述分数基线', en: 'Record Claimed Baseline' }, body: { zh: '填写对方声称的 Auto 分、TeleOp 轮次、Nectar/Pollen 与停泊能力，系统会自动与实测成绩比对生成「吹牛指数」。', en: 'Enter claimed Auto/TeleOp/Endgame numbers to anchor the automated Brag Index ratio.' } },
              { badge: '4', title: { zh: '离线多图定妆照', en: 'Offline WebP Multi-Photos' }, body: { zh: '点「+ 拍照 / 选图」随时拍摄，断网暂存本机，联网自动压缩 WebP 同步给全队；点击缩略图放大预览。', en: 'Capture photos offline — compressed to WebP and synced over WebRTC/LAN once back online.' } },
            ],
          },
          {
            kind: 'table',
            caption: { zh: '吹牛指数（Brag Index）快速解读', en: 'Brag Index Ratio Guide' },
            headers: [{ zh: '倍率区间', en: 'Ratio' }, { zh: '徽章含义', en: 'Meaning' }],
            rows: [
              [{ zh: '≤ 1.25x', en: '≤ 1.25x' }, { zh: '真实守信（说到做到，优先考察）', en: 'Honest / Verified (trustworthy claim)' }],
              [{ zh: '1.26x ~ 1.65x', en: '1.26x–1.65x' }, { zh: '偏乐观（理论值高于均值）', en: 'Optimistic (slightly above actual)' }],
              [{ zh: '1.66x ~ 2.20x', en: '1.66x–2.20x' }, { zh: '夸大其词（注意查实单场稳定性）', en: 'Exaggerated (verify consistency)' }],
              [{ zh: '> 2.20x', en: '> 2.20x' }, { zh: '吹破牛皮（紫色/红色预警，慎选）', en: 'Heavily Overclaimed (high risk)' }],
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'pit-hub',
    badge: 'PART 04 · PIT HUB & HW',
    shortLabel: { zh: 'Pit Hub 3D / 电池', en: 'Pit Hub 3D & Battery' },
    title: {
      zh: 'Pit Hub 备战展台：3D CAD 运动学、防虚电 5 大模型与 NFC/USB',
      en: 'Pit Hub: 3D CAD Kinematics, False-Charge Lab & NFC/USB',
    },
    subtitle: {
      zh: '完整涵盖 3D CAD 运动学、防虚电 5 大电化学模型、赛程延误预测及 Android 抗金属 NFC / USB 压降曲线流程。',
      en: 'Complete 3D CAD kinematics, 5-family false-charge model, delay auto-forecast, and Android anti-metal NTAG215 NFC / USB load-curve workflows.',
    },
    demoTab: 'pitbox',
    sections: [
      {
        id: 'pithub-sync-boundary',
        badge: '§1 SYNC BOUNDARY',
        title: { zh: '同步边界：哪些走全队 CRDT，哪些只留本机？', en: 'Sync Boundary: CRDT vs Local IndexedDB' },
        summary: { zh: '避免 5–50 MB 3D 模型挤占看台 WebRTC 数据通道带宽。', en: 'Keeps 5–50 MB CAD binaries off the 64 KiB WebRTC DataChannel.' },
        blocks: [
          {
            kind: 'table',
            headers: [{ zh: '模块', en: 'Module' }, { zh: '存储/同步', en: 'Storage / Sync' }, { zh: '原因', en: 'Design Rationale' }],
            rows: [
              [{ zh: '电池台账 & 赛程运维状态', en: 'Battery Ledger & Pit Ops' }, { zh: 'TinyBase CRDT + WebRTC P2P + H2', en: 'TinyBase CRDT + WebRTC + H2' }, { zh: '单赛事上限 64 块电池，多端秒级无损对齐。', en: 'Up to 64 packs/event; cell-level offline merge.' }],
              [{ zh: '3D CAD 二进制 / DOF 关节 / 预设', en: '3D CAD / DOF / Presets' }, { zh: '本机 IndexedDB + .pitbox.json 打包', en: 'Local IndexedDB + .pitbox.json' }, { zh: '避免占用 P2P 带宽；通过单文件离线共享。', en: 'Protects match sync bandwidth; share via file.' }],
              [{ zh: '电池负载/充放电趋势日志', en: 'Telemetry Trend Logs' }, { zh: '本机 localStorage（每块保留 24 条）', en: 'localStorage (24 pts/pack)' }, { zh: '轻量驱动 Sparkline 折线与近期 5 次核验。', en: 'Drives lightweight voltage/IR sparklines.' }],
            ],
          },
        ],
      },
      {
        id: 'pithub-cad',
        badge: '§2–§5 3D CAD',
        title: { zh: '3D 模型导出、幽灵透视、DOF 运动学与全屏展台', en: 'CAD Export, Ghost X-Ray, DOF & Pit Display' },
        summary: { zh: '优先导出 .glb / .fbx / .3mf（保留子装配体层级），控制 < 250,000 面并开启 Draco 离线压缩。', en: 'Prefer .glb / .fbx / .3mf with hierarchy intact, < 250k tris, and offline Draco compression.' },
        blocks: [
          {
            kind: 'steps',
            items: [
              { badge: 'CAD', title: { zh: '四大软件导出路径', en: 'CAD Software Export Paths' }, body: { zh: 'Onshape：导出 glTF（散文件可经 Blender 合单文件 .glb）；Fusion 360：导出 Binary FBX 7.x 或 3MF；SolidWorks：另存 .glb 或经 .step 转；Blender：设好 +Y Up、Origin 放铰链孔并勾 Draco 导出 .glb（已内置离线解码器）。', en: 'Onshape → glTF (re-export .glb in Blender if split); Fusion 360 → Binary FBX / 3MF; SolidWorks → .glb; Blender → +Y Up + Draco .glb (offline decoder bundled).' } },
              { badge: 'X-Ray', title: { zh: '子装配体幽灵透视 & 0–100% 爆炸视图', en: 'Ghost X-Ray Focus & Explode' }, body: { zh: '在「子装配体」点击任意节点（或直接点 3D 部件）→ 点「幽灵透视隔离」，其余外壳变为 opacity 0.14 半透明；在「爆炸与单位」切换米/毫米/厘米/英寸并拖动 0–100% 爆炸滑块。', en: 'Select any node in Assemblies → Ghost X-Ray Focus dims shells to 0.14 opacity. Calibrate m/mm/cm/in and drag the 0–100% Explode slider.' } },
              { badge: 'DOF', title: { zh: '旋转铰链 / 平移滑轨 & 枢轴跑偏修复', en: 'DOF Hinge/Slider & Pivot Fix' }, body: { zh: '「关节运动 → + 新增关节」绑定 X/Y/Z 轴（红 X 绿 Y 蓝 Z）。若旋转绕远处原点甩动，编辑关节 →「模型取枢轴点」点铰链孔 →「填入拾取枢轴」保存即可锁定转轴。', en: 'Bind Hinge (°) or Slider (mm) along local/parent axes. If a hinge orbits the chassis origin, click Pick Pivot on the 3D hinge hole and save.' } },
              { badge: 'Show', title: { zh: '全屏展台 8s 轮播 & .pitbox.json 分享', en: '8s Pit Display & .pitbox.json' }, body: { zh: '录制 Stowed / Intake / High Score 预设后点「全屏 Pit 展台」自动匀速旋转并每 8 秒轮播姿态、联动 <20m 换电警报。点「导出 .pitbox.json」可把模型与关节离线分发给平板。', en: 'Record presets, then launch Fullscreen Pit Display for 8s pose cycling + <20m swap alerts. Export .pitbox.json to clone setups offline.' } },
            ],
          },
          {
            kind: 'table',
            caption: { zh: '3D 常见问题速查', en: '3D Quick Troubleshooting' },
            headers: [{ zh: '现象', en: 'Symptom' }, { zh: '解决方法', en: 'Fix' }],
            rows: [
              [{ zh: '旋转铰链绕远处飞', en: 'Hinge rotates off-center' }, { zh: '编辑关节 →「模型取枢轴点」点真实铰链孔并保存。', en: 'Edit joint → Pick Pivot directly on hinge hole.' }],
              [{ zh: '滑轨一拖飞出或不动', en: 'Slider moves 1000x too much/little' }, { zh: '在「爆炸与单位」切换 m / mm / cm / in。', en: 'Switch export unit (m/mm/cm/in) in Explode & Units.' }],
              [{ zh: '无子装配体/无法爆炸', en: 'Single node, no Explode/X-Ray' }, { zh: '.stl/.obj 为单网格；改导出保留层级的 .glb/.fbx/.3mf。', en: 'STL/OBJ flatten parts; re-export .glb/.fbx/.3mf.' }],
              [{ zh: '手机滑页面误触旋转', en: 'Accidental touch spin on phone' }, { zh: '点画布上方「3D 拖拽」切至「防误触锁」。', en: 'Toggle the 3D drag lock above the canvas.' }],
            ],
          },
        ],
      },
      {
        id: 'pithub-battery-thresholds',
        badge: '§6–§7 BATTERY LAB',
        title: { zh: '防虚电 5 大电化学模型、精确阈值表与原子换电', en: '5-Family False-Charge Model, Thresholds & Atomic Swap' },
        summary: { zh: '5 状态流转（READY → IN_ROBOT → COOLDOWN 15m → CHARGING 45m → READY / RETIRED），务必点「一键换上」保证单事务原子更新。', en: 'Use Mount/Swap to atomically retire the old pack into COOLDOWN (+1 cycle) and mount the fresh pack.' },
        blocks: [
          {
            kind: 'table',
            caption: { zh: '12V NiMH vs 12V SLA 防虚电精确检测阈值（风险分 ≥55 或硬伤直接判 FALSE CHARGE）', en: '12V NiMH vs 12V SLA False-Charge Thresholds (Score >=55 or hard flag → FALSE CHARGE)' },
            headers: [
              { zh: '检测维度', en: 'Signal Family' },
              { zh: '12V NiMH (10 串默认)', en: '12V NiMH (Default)' },
              { zh: '12V SLA / AGM', en: '12V SLA / AGM' },
              { zh: '扣分与硬伤判定', en: 'Risk & Hard Flags' },
            ],
            rows: [
              [{ zh: '1. 表面虚电静置', en: '1. Surface Charge Rest' }, { zh: '<30m 且 ≥13.85V · 压降 >0.65V', en: '<30m & >=13.85V · drop >0.65V' }, { zh: '<30m 且 ≥13.40V · 压降 >0.55V', en: '<30m & >=13.40V · drop >0.55V' }, { zh: 'UNSETTLED +25（预测先扣 0.80V / 0.50V）；DECAY +35', en: 'UNSETTLED +25 (discounts 0.8/0.5V); DECAY +35' }],
              [{ zh: '2. -dV 假峰值早停', en: '2. -dV False Peak' }, { zh: '<15m · <500 mAh', en: '<15m · <500 mAh' }, { zh: '<20m · <1500 mAh', en: '<20m · <1500 mAh' }, { zh: '短时 +35 · 低电量 +40 · 跳过冷却热充 +20', en: 'Short +35 · Low mAh +40 · Hot charge +20' }],
              [{ zh: '3. 欧姆定律 DCIR', en: '3. Ohm\'s Law DCIR' }, { zh: '好 ≤120 · 偏高 ≥160 · 临界 ≥200 mΩ · 18A 预警 <9.2V', en: 'Good <=120 · Warn >=160 · Crit >=200 mΩ · 18A <9.2V' }, { zh: '好 ≤22 · 偏高 ≥35 · 临界 ≥50 mΩ · 120A 预警 <8.0V', en: 'Good <=22 · Warn >=35 · Crit >=50 mΩ · 120A <8.0V' }, { zh: '临界/塌陷/压降风险：硬伤直判 FALSE CHARGE', en: 'Critical IR / Collapse / Sag: hard FALSE CHARGE' }],
              [{ zh: '4. 单节死电芯', en: '4. Dead-Cell OCV' }, { zh: '11.20V ~ 12.15V', en: '11.20V–12.15V' }, { zh: '10.00V ~ 11.40V', en: '10.00V–11.40V' }, { zh: 'POSSIBLE_DEAD_CELL +60（硬伤）', en: 'POSSIBLE_DEAD_CELL +60 (hard flag)' }],
              [{ zh: '5. 赛后塌陷/故障', en: '5. Post-Match / Broken' }, { zh: '赛后 <11.8V 或关联 isBroken', en: 'Post <11.8V or linked isBroken' }, { zh: '赛后 <11.9V 或关联 isBroken', en: 'Post <11.9V or linked isBroken' }, { zh: '各 +30 风险，等级直接降为 WARN', en: '+30 risk each, downgraded to WARN' }],
            ],
          },
          {
            kind: 'callout',
            tone: 'tip',
            title: { zh: '§8 欧姆定律公式、智能选电与 <20m 换电告警 + Android NFC/USB', en: '§8 DCIR Formula, Smart Pick, <20m Alarms & Android NFC/USB' },
            body: {
              zh: '负载测试按 R_int = ((V_oc - V_load) / I_load) × 1000 计算（支持 10Ω 水泥电阻或直填电流/内阻）；四档判定为 VERIFIED REAL / UNVERIFIED / SUSPECT / FALSE CHARGE，SOH 5–100% 映射 A/B/C/WARN。距离下场 <20m 且未换电/车上电池异常立即亮红灯并推锁屏全屏闹钟。Android 端贴抗金属 NTAG215 标签可一碰读诊与防误覆写（UID 绑定 + CRC-16 + 写后回读）；Debug 构建支持虚拟压降曲线回放验证。',
              en: 'R_int = ((V_oc - V_load) / I_load) × 1000 (10Ω resistor, direct amps, or direct mΩ). Smart Recommendation blocks retired, cooling, and FALSE CHARGE packs. Under <20m, unswapped or WARN packs trigger lock-screen alarms. On Android, tap anti-metal NTAG215 tags (UID-locked + CRC-16 + read-after-write); debug builds include virtual load-curve playback.',
            },
          },
        ],
      },
    ],
  },
  {
    id: 'strategy-ai',
    badge: 'PART 05 · CH 9–11, 13–15',
    shortLabel: { zh: '排班 / 排名 / 白板 / AI', en: 'Rankings, AI & FTC Sync' },
    title: {
      zh: '赛程排班、天梯选联队、战术白板、AI Ask/Turbo 与官方 FTC 同步',
      en: 'Schedule, Rankings, Whiteboard, AI Copilot & Official FTC Sync',
    },
    subtitle: {
      zh: '从赛程拖拽批量分配到 Rule A215 晋级分、Playoff 双败蒙特卡洛与多协议 AI 实时语音。',
      en: 'Batch scheduling, Rule A215 advancement math, Playoff Monte Carlo, and BYOK AI Copilot.',
    },
    demoTab: 'rankings',
    sections: [
      {
        id: 'schedule-rankings',
        badge: 'CH 09–10',
        title: { zh: '排班预测、天梯核心列、标签筛选、Ban 队与双败推演', en: 'Schedule Forecast, Rankings, Tags, Ban & Playoff MC' },
        summary: { zh: '左侧拖拽框选场次即可一键均匀分配给全场队员；赛程与 Pit Hub 同步计算延误。', en: 'Drag-select matches for balanced auto-assignment; delay forecasts sync with Pit Hub.' },
        blocks: [
          {
            kind: 'steps',
            items: [
              { badge: '排班', title: { zh: '自动延误预测 & 差额前 5 场对账', en: 'Auto Forecast & Top-5 Official Audit' }, body: { zh: '官方回传 actualStartTime 后启用 Tukey + MAD 双重异常过滤隔离突发停摆（显示已剔除异常数与 Eff. %）。点「差额对账前 5 场」秒查侦察总分 vs 官方净分偏差 ≥20 分的场次。', en: 'Uses Tukey + MAD outlier rejection on actualStartTime gaps so one delay never skews ETAs. Top-5 Audit highlights scout vs official net score discrepancies >= 20 pts.' } },
              { badge: '天梯', title: { zh: '必看 4 列：晋级分 / 预测单轮 / 方差 / 吹牛指数', en: '4 Key Columns: Adv. Pts / Cycle / Variance / Brag' }, body: { zh: '首列固定官方 Rule A215 晋级分（含顺延状态）；旁列为 SP-NP OPR（无罚分侦察先验加权）、预测单轮耗时（≥6 轮）、最低 Cycle 数与方差、场均机动分（Swarm RP ≥16）及吹牛指数。', en: 'Frozen Adv. Pts (A215 + roll-down), SP-NP OPR, Predict Cycle Time (>=6 cycles), Min Cycles & Variance, Swarm RP Mobility avg, and Brag Index.' } },
              { badge: '决策', title: { zh: '战术标签、房主 Ban 队与 3000–5000 次蒙特卡洛', en: 'Tags, Host Ban & Playoff Monte Carlo' }, body: { zh: '可给队伍打 #易超持 等最多 15 个标签并筛选；≥3 场后房主可「Ban 队」标记避雷（AI 选队自动回避）。淘汰赛「Playoff」支持 4/6/8 联盟双败对阵表本地 Worker 仿真。', en: 'Add up to 15 tactical tags per team. Hosts can Ban teams with >=3 records (auto-excluded by AI). Playoff simulates 4/6/8-alliance brackets via Web Workers.' } },
            ],
          },
        ],
      },
      {
        id: 'whiteboard-ai-formulas',
        badge: 'CH 11, 13–14',
        title: { zh: '战术白板、AI Ask/Turbo 语音 & 自定义公式', en: 'Whiteboard, AI Ask/Turbo Voice & Custom Formulas' },
        summary: { zh: 'A1–F6 网格连续轨迹防撞车；AI 支持 OpenAI 兼容 / Gemini / Claude / 本地 Ollama。', en: 'A1–F6 chained play playback; AI supports OpenAI-compat, Gemini, Claude & local Ollama.' },
        blocks: [
          {
            kind: 'table',
            headers: [{ zh: '模块', en: 'Module' }, { zh: '关键能力', en: 'Capabilities' }],
            rows: [
              [{ zh: '战术白板 (Ch 11)', en: 'Tactical Whiteboard' }, { zh: 'Auto/TeleOp/Endgame 三独立画布；连续连线磁吸自动标 1/2/3；A1–F6 网格 + T 标注；0.5×/1×/2× 播放或按 Space 排查双车撞车；90° 旋转/镜像/导出 PNG。', en: '3 phase canvases, snapping numbered chains, A1–F6 grid + text labels, 0.5x/1x/2x Spacebar playback, rotate/flip/PNG export.' }],
              [{ zh: 'AI 助手 (Ch 13)', en: 'AI Copilot' }, { zh: '支持 DeepSeek/Kimi/Qwen/硅基流动、Gemini、Claude 与免 Key 本地 Ollama；Ask 只读 vs Turbo 持当前用户身份调 25 个原生工具（带回滚）；思考深度关/轻/中/深；支持实时全双工语音（gemini-live-duplex-1 / gemini-live-1 / gpt-realtime）及 STT/朗读兜底。', en: 'OpenAI-compat, Gemini, Claude & keyless Ollama. Ask (read-only) vs Turbo (25 native tools w/ Undo), thinking toggle, Live Duplex 1 / Live 1 / gpt-realtime voice + STT/TTS fallback.' }],
              [{ zh: '自定义字段与公式 (Ch 14)', en: 'Custom Fields & Formulas' }, { zh: '支持 Match / Pit / Team 公式三类及「从模板导入」；含步进/滑块/三态开关/星级/胶囊/秒表/只读安全表达式（语法+循环依赖校验、实时试算预览与 tier 分级色标）。', en: 'Match/Pit/Team fields + templates: stepper, slider, tri-state, rating, chips, stopwatch, and validated AST formula columns.' }],
            ],
          },
        ],
      },
      {
        id: 'ftc-sync-export',
        badge: 'CH 15',
        title: { zh: '绑定 FTC 官方赛事代码、自定义 TURN 与 U 盘离线包', en: 'Official FTC Event Code, Custom TURN & Offline Packs' },
        summary: { zh: 'Java 后端已内置官方 API 凭证代理，主机电脑联网即开箱即用，无需队员注册 Token。', en: 'Backend proxies official FTC API credentials out of the box — no personal API token needed.' },
        blocks: [
          {
            kind: 'callout',
            tone: 'warning',
            title: { zh: '赛季年份必看坑：填网址里的起始年份！', en: 'Season Year Rule: Use the Start Year from the URL!' },
            body: {
              zh: '打开 https://ftc-events.firstinspires.org/<年份>/<代码>：2025–2026 赛季网址为 /2025/AUADQ，这里就填 2025（2026–2027 赛季填 2026）。在「考察员与设置」点击「绑定并同步官方数据」后，即可在展位名单、赛程对阵、差额对账、排名晋级分 4 处一键拉取官方实时数据；同页还提供 CSV 导出与 .event/.info U 盘离线同步包。',
              en: 'From https://ftc-events.firstinspires.org/<year>/<code>: enter the starting year (2025 for 2025–26, 2026 for 2026–27). Once bound in Manage, pull Teams, Schedule, Score Audit, and Rule A215 Advancement across 4 tabs. Export CSV or .event/.info USB packs from the same panel.',
            },
          },
        ],
      },
    ],
  },
  {
    id: 'troubleshooting',
    badge: 'PART 06 · FAQ',
    shortLabel: { zh: '常见问题急救箱', en: 'Troubleshooting FAQ' },
    title: {
      zh: '赛场常见问题急救箱（14 条高频实战 Q&A）',
      en: 'Arena Troubleshooting FAQ (14 Field Q&As)',
    },
    subtitle: {
      zh: '涵盖误点撤销、彻底断网、VPN/ECDH、macOS 拦截、微信封禁 APK、纯血鸿蒙 5+ 与 NFC 贴标问题。',
      en: 'Fast fixes for scoring typos, blackouts, VPNs, Gatekeeper, WeChat APK blocks, HarmonyOS 5+, and NFC.',
    },
    sections: [
      {
        id: 'faq-list',
        badge: 'Q01–Q14',
        title: { zh: '遇到问题？第一时间看这里', en: 'Field Emergency Quick Fixes' },
        summary: { zh: '每条均为赛场与真机测试中踩过的真实问题。', en: 'Every entry reflects a verified field issue and fix.' },
        blocks: [
          {
            kind: 'faq',
            items: [
              { q: { zh: 'Q1：点错两下「进球」，分数多了 4 分怎么办？', en: 'Q1: Tapped HIT twice by mistake?' }, a: { zh: '点绿色大键左下角的「↩ 撤销」；若是上一轮点错了，在「已记录轮次列表」旁边点「-」直接微调。', en: 'Tap Undo under the green button, or press "-" beside the specific cycle row.' } },
              { q: { zh: 'Q2：看台完全没信号，提交会丢数据吗？', en: 'Q2: Zero signal — will submissions be lost?' }, a: { zh: '不会！记录先加密存入本机离线库（IndexedDB），哪怕只恢复 1 秒信号也会后台自动补传。', en: 'Never. Writes persist in local IndexedDB and auto-sync when any link returns.' } },
              { q: { zh: 'Q3：无外网又无热点怎么交数据？', en: 'Q3: No internet AND no hotspot — how to sync?' }, a: { zh: '点「U 盘离线同步」导出 .info 增量包（主机可导 .event 配置包），用 U 盘/蓝牙/AirDrop 传给队长电脑导入合流。', en: 'Export .info packs (Hosts can export .event) and hand them over via USB, Bluetooth, or AirDrop.' } },
              { q: { zh: 'Q4：为什么「预测单轮耗时」一直显示 — (不足6轮)？', en: 'Q4: Why does Predict Cycle Time show insufficient cycles?' }, a: { zh: '必须使用「▶| 记录新轮次」打满 ≥ 6 轮（≥ 5 个 ≤120s 的有效间隔），系统剔除最快 1 次异常值后取前 4 次均值。', en: 'Record >= 6 TeleOp cycles (>= 5 intervals <= 120s); it drops the single fastest outlier and averages the next 4.' } },
              { q: { zh: 'Q5：怎么快速记住 BIOBUZZ 终局规则？', en: 'Q5: Quick way to remember BIOBUZZ Endgame?' }, a: { zh: '没有爬升！只记最后 60 秒后放入的 Nectar (+2)、占底花 (+5)、Pollen (+2)、Garden (+1)、停泊 (+5)、G418 掏球与 G410 提前偷放犯规。', en: 'No climbing! Count post-1:00 Nectar (+2), Bottom (+5), Pollen (+2), Garden (+1), Park (+5), G418 descore, and G410 early Nectar.' } },
              { q: { zh: 'Q6：绑定 FTC 官方代码提示未找到赛事？', en: 'Q6: Official FTC code lookup fails?' }, a: { zh: '核对网址 ftc-events.firstinspires.org/<年份>/<代码> 的起始年份（2025–26 填 2025）；离线时可先走 CSV 导入赛程。', en: 'Double-check the starting season year in the URL (2025 for 2025–26); use CSV import while offline.' } },
              { q: { zh: 'Q7：开着 VPN 状态栏显示 ECDH 加密通道正常吗？', en: 'Q7: Is "ECDH Encrypted Tunnel" normal under VPN?' }, a: { zh: '完全正常且零 TURN 额度消耗，照常秒同步；关掉 VPN 会自动热切回直连 P2P。', en: 'Yes — 0 TURN quota and full E2E encryption. Disabling VPN upgrades back to direct P2P automatically.' } },
              { q: { zh: 'Q8：macOS 提示无法验证开发者/包含恶意软件？', en: 'Q8: macOS Gatekeeper blocks launch?' }, a: { zh: '先双击打开一次点「完成」，去 系统设置 → 隐私与安全性 → 仍要打开；或在终端运行 xattr -cr /Applications/ScoutingPro27.app。', en: 'Attempt launch once, then go to System Settings → Privacy & Security → Open Anyway (or run xattr -cr).' } },
              { q: { zh: 'Q9：Pit Hub 倒计时提示 1 incident(s) excluded 是什么？', en: 'Q9: What is "1 incident(s) excluded" in Pit Hub?' }, a: { zh: '系统 Tukey + MAD 自动剔除了单场突发修场/重启造成的异常大间隔，防止单次意外拉偏后续全部预测开赛时间。', en: 'Tukey + MAD filtered out a freak long delay gap so one field repair does not skew remaining ETAs.' } },
              { q: { zh: 'Q10：导入 .stl 为何没有爆炸图与幽灵透视？', en: 'Q10: Why are Explode & X-Ray disabled on .stl?' }, a: { zh: '.stl/.obj 是单一合并网格，无子装配体层级。请重新导出保留装配树的 .glb / .fbx / .3mf。', en: 'STL/OBJ flatten all meshes. Re-export .glb, .fbx, or .3mf with subassembly hierarchy preserved.' } },
              { q: { zh: 'Q11：微信/QQ 里点下载 Android .apk 没反应或被拦截？', en: 'Q11: WeChat / QQ blocks .apk downloads?' }, a: { zh: '腾讯内置浏览器默认禁下安装包；请点右上角「···」→「在浏览器打开」再下载，并用校验和 SHA256SUMS.txt 核验。', en: 'In-app browsers block APKs. Tap "···" → Open in Browser to download directly.' } },
              { q: { zh: 'Q12：华为手机为什么有的能装 .apk 有的不行？', en: 'Q12: Why can some Huawei phones install .apk and others cannot?' }, a: { zh: 'HarmonyOS 2–4 / EMUI 仍包含 Android 底层，可装 FOSS 零 GMS .apk；纯血鸿蒙 HarmonyOS 5+（NEXT / OpenHarmony）已脱离安卓，请改用 Cloud PWA。', en: 'HarmonyOS 2–4/EMUI include AOSP (install FOSS .apk). HarmonyOS 5+ (NEXT/OpenHarmony) dropped AOSP — use Cloud PWA.' } },
              { q: { zh: 'Q13：Android 14–16 锁屏闹钟没弹出全屏提醒？', en: 'Q13: Lock-screen alarm only shows a banner on Android 14–16?' }, a: { zh: '请在系统应用权限中开启「全屏意图 / 在其他应用上层显示 / 锁屏显示」及「忽略电池优化」，并检查国产 ROM 自启动白名单。', en: 'Enable Full-Screen Intent, Unrestricted Battery, and OEM Autostart / Lock-screen display permissions.' } },
              { q: { zh: 'Q14：Android NFC 贴 FTC 12V 电池读不出来或提示 UID_MISMATCH？', en: 'Q14: NFC fails on metal battery or throws UID_MISMATCH?' }, a: { zh: '普通 NFC 贴纸贴金属外壳会失谐，必须使用带铁氧体层的抗金属 NTAG215；若提示 UID_MISMATCH，说明该标签已绑定另一块电池（防误覆写），请换回对应电池或在解绑后重写。', en: 'Use anti-metal NTAG215 tags on metal packs. UID_MISMATCH protects another pack\'s tag from accidental overwrite — unbind first only if intentionally moving the tag.' } },
            ],
          },
        ],
      },
    ],
  },
];
