# ScoutingPro 27 使用手册双语总入口 / Bilingual User Guide Hub (BIOBUZZ 赛季)

> 👋 **第一次拿手机或电脑做赛场记录？完全不懂专业术语也没关系！**  
> 本手册涵盖 **BIOBUZZ 赛季全流程**、**P2P 跨网直连 / 自定义 TURN**、**4 位 SAS 安全核验与主机灾备接管**、**展位拍照与标签管理**及 **U盘离线同步**，包含完整的中/英双语实机高清标注截图（`1440×900` 桌面端 + `414×896` 手机单手向导），手把手带你 3 分钟上手。

| 选择你的阅读语言 / Choose Your Language | 直达完整保姆级手册 | 离线 PDF 版 *(本地导出，Git 忽略)* | 包含截图套数 |
| :--- | :--- | :--- | :--- |
| 🇨🇳 **简体中文完全零基础教程** | 👉 [**点击打开 `docs/USER_GUIDE.zh.md`**](./USER_GUIDE.zh.md) | 📄 `ScoutingPro27_UserGuide_ZH.pdf` *(运行 `npm run export:userguide-pdf` 生成)* | 17 张全中文标注图 (`images/userguide/zh/`) + Pit Hub/白板实景 |
| 🇬🇧 **English Beginner Step-by-Step Guide** | 👉 [**Open `docs/USER_GUIDE.en.md`**](./USER_GUIDE.en.md) | 📄 `ScoutingPro27_UserGuide_EN.pdf` *(generated via `npm run export:userguide-pdf`)* | 17 English Annotated Screenshots (`images/userguide/en/`) + Pit Hub / Whiteboard Live Views |

---

## ⚡ 30 秒赛场极速速查卡 / 30-Second Arena Cheat-Sheet

### 0. 下载安装与桌面壳 / Download, Install & Desktop Shell
- **Windows / macOS 安装包**：[第 0 章 下载与安装（含 macOS Gatekeeper 首次绕过）](./USER_GUIDE.zh.md#第-0-章下载与安装macos-用户必读) · [Chapter 0 Download & Install (macOS Gatekeeper)](./USER_GUIDE.en.md#chapter-0-download--install-macos-users-read-this-first)（Windows `.msi` 若遇 SmartScreen 选「更多信息 → 仍要运行」；macOS `.dmg` 拖入「应用程序」后，在 **系统设置 → 隐私与安全性 → 仍要打开** 放行或终端执行 `xattr -cr /Applications/ScoutingPro27.app`；看台手机/浏览器 PWA 免安装直连）。

### 1. 我该点哪个功能？（按赛场角色速查）

| 角色 / Role | 中文手册直达 | English Section | 核心动作 / Key Actions |
| :--- | :--- | :--- | :--- |
| 🚩 **主机 / 队长 (Host)** | [建账号与资料](./USER_GUIDE.zh.md#第-1-章打开软件并秒建你的名字含改名改密码合并账号) · [扫码/SAS/接管/消息](./USER_GUIDE.zh.md#第-2-章拉队友扫码进场sas-安全核验主机接管与消息箱) · [官方同步/导出与自定义 TURN](./USER_GUIDE.zh.md#第-15-章怎么从-ftc-官方获取赛事信息名单赛程对账顺延晋级分数据导出与自定义-turn) · [批量排班与延误预测](./USER_GUIDE.zh.md#第-9-章赛程排班批量排班自动延误预测与官方比分对账) · [自定义字段与公式](./USER_GUIDE.zh.md#第-14-章怎么自定义字段与公式给打分表展位表排名榜加专属指标) | [Account & Profile](./USER_GUIDE.en.md#chapter-1-open-the-app--create-your-callsign) · [QR / SAS / Failover / Inbox](./USER_GUIDE.en.md#chapter-2-scan-qr-to-join-sas-verification-host-failover--inbox) · [Official Sync, Exports & TURN](./USER_GUIDE.en.md#chapter-15-official-ftc-data-sync-roll-down-advancement-exports--custom-turn) · [Schedule, Auto-Forecast & Audit](./USER_GUIDE.en.md#chapter-9-match-schedule-batch-assignments-auto-forecast-and-discrepancy-audit) · [Custom Fields & Formulas](./USER_GUIDE.en.md#chapter-14-how-to-add--manage-custom-fields--formulas) | 建赛事 → 核对 4 位 SAS 码 → 绑定 FTC 代码拉名单/赛程 → 拖拽批量排班 → 开启赛程延误自动预测 → 导出 CSV / U盘离线同步包 |
| 📱 **看台计分员 (Scout)** | [赛前选队](./USER_GUIDE.zh.md#第-3-章开赛前-10-秒准备选模式阵营与核对队号) · [自动/手动](./USER_GUIDE.zh.md#第-5-章2-分钟手动阶段-teleop-与预测单轮耗时怎么算) · [BIOBUZZ 终局](./USER_GUIDE.zh.md#第-6-章biobuzz-终局-endgame-最后-60-秒规则与核对提交) · [手机向导](./USER_GUIDE.zh.md#第-7-章手机单手盲操向导看台站着一只手记完) · [改记录](./USER_GUIDE.zh.md#第-12-章怎么改记录提交错了随时回到表单修改) | [Pre-Match](./USER_GUIDE.en.md#chapter-3-10-second-pre-match-setup-mode-alliance--pit-cross-check) · [TeleOp Cycle](./USER_GUIDE.en.md#chapter-5-2-minute-teleop-phase--how-predict-cycle-time-works) · [BIOBUZZ Endgame](./USER_GUIDE.en.md#chapter-6-biobuzz-endgame-last-60-seconds--offline-safe-submit) · [Mobile Wizard](./USER_GUIDE.en.md#chapter-7-mobile-single-handed-wizard-scout-standing-up-with-one-thumb) · [Edit Record](./USER_GUIDE.en.md#chapter-12-how-to-edit--fix-saved-match-records) | 盯住 1 台车 → 盲按进球绿键 → 点「记录新轮次」→ 看「消息箱」通知 / 去「历史」改分 |
| 🔧 **维修区侦察 (Pit Scout)** | [展位大小车、体重、拍照与抽屉表单](./USER_GUIDE.zh.md#第-8-章展位侦察-pit-scout记大小车体重拍照与抽屉表单) | [Pit Scouting, Photos & Drawer](./USER_GUIDE.en.md#chapter-8-pit-scouting-robot-size-weight-photos--actual-pit-form-drawer) | 点「同步 FTC 官方名单」→ 点「查看/修改」记录体重、大小车、拍照与自述分数 |
| 🛠️ **备战展台 / 电池主管 (Pit Hub)** | [Pit Hub 3D 展台、电池防虚电与倒计时](./USER_GUIDE.zh.md#第-16-章pit-hub-备战展台3d-cad电池防虚电与赛程延误自动预测) · [完全指南](./PIT_HUB_GUIDE.zh.md) | [Pit Hub 3D CAD, Battery & Auto-Forecast](./USER_GUIDE.en.md#chapter-16-pit-hub-3d-cad-stage-battery-lab-and-schedule-delay-auto-forecast) · [Full Pit Hub Guide](./PIT_HUB_GUIDE.en.md) | 导入 `.3mf`/`.glb`/`.fbx` 看爆炸图与透视 → 登记电池与负载测试 → 看 `<20m` 换电警报与**赛程自动预测** |
| 🎯 **教练 / 战术分析 (Coach)** | [天梯、标签、Ban 队与吹牛指数](./USER_GUIDE.zh.md#第-10-章排名天梯吹牛指数战队详情战术标签与-ban-队) · [官方晋级与顺延](./USER_GUIDE.zh.md#第-15-章怎么从-ftc-官方获取赛事信息名单赛程对账顺延晋级分数据导出与自定义-turn) · [战术白板推演](./USER_GUIDE.zh.md#第-11-章战术白板多步连续路径网格标注与动画防撞车) · [AI Ask/Turbo 与语音](./USER_GUIDE.zh.md#第-13-章怎么绑定-api-key-并使用-ai-助手) | [Rankings, Tags, Ban Team & Brag](./USER_GUIDE.en.md#chapter-10-rankings-brag-index-tags--ban-team-picking-honest-alliance-partners) · [Official Adv. Roll-Down](./USER_GUIDE.en.md#chapter-15-official-ftc-data-sync-roll-down-advancement-exports--custom-turn) · [Whiteboard & Chain Play Sim](./USER_GUIDE.en.md#chapter-11-tactical-whiteboard-chained-routes-field-grid-and-animated-play-sim) · [AI Ask/Turbo & Voice](./USER_GUIDE.en.md#chapter-13-how-to-bind-an-api-key--use-ai-copilot) | 看 **晋级分**、**SP-NP OPR**、**Predict Cycle Time**、**Swarm RP**、标签筛选 / Ban 队、**Playoff 双败推演** 与 AI 助手 |

### 2. BIOBUZZ 赛季 4 条铁律（千万别按旧赛季记错！）

1. **无爬升挂架 (No Climbing / Hang)**：终局看 **最后 60 秒 Nectar (+2/颗, 上限 8)**、**己方占底花 (+5/朵, ≤4)**、**Pollen (+2)**、**Garden 推球 (+1)** 与 **Loading Zone Park (+5)**。
2. **G410 与 G418**：60 秒前偷放 Nectar 记得勾选 **G410**（+20 对手大犯规）；从敌方花底合法掏出 Pollen 勾选 **G418**。
3. **Predict Cycle Time**：必须打满 **≥ 6 轮**有效轮次（剔除最快 1 次取后续 4 次平均），不足 6 轮显示 **`不足 6 轮 / <6 cyc`**。
4. **Swarm RP 机动门槛**：离墙 (+3) + 自动停泊 (+5) + 终局停泊 (+5) = 单车最高 13 分；双车合计 **≥ 16 分** 稳拿 Swarm RP！

### 3. 5 级传输状态与安全连接（顶部/手机端状态胶囊）
- **`IPv6 直连 / IPv6 Direct`** · **`局域网直连 / LAN Direct`** · **`IPv4 打洞 / IPv4 Hole-punch`**：点对点毫秒级直连（桌面 Host 启动自动在物理网卡尝试 UPnP/PCP 开孔）。
- **`ECDH 加密通道 / ECDH Tunnel (TLS)`**：UDP 受阻（如手机开 VPN）时秒级自动切入的 **零 TURN 流量** 端到端加密通道，后台持续静默探针升级回直连。
- **`TURN 中继 / TURN Relay`**：极端防火墙最后保底（可在「考察员与设置」配置队伍专属 **自定义 TURN**）。
- **4 位 SAS 核验与主机灾备接管**：公网/跨网新设备接入时双方核对 4 位安全码放行；主机死机时在另一台电脑登录同一房主账号即可自动接管并汇总各从机数据。详情见 [VPN P2P 真机测试指南](./testing/VPN_P2P_TEST_GUIDE.md) 与 [赛前全功能手动测试清单](./testing/MANUAL_TESTING_CHECKLIST.md)。
