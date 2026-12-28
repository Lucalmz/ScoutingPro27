# ScoutingPro27 🚀

<p align="left"><i>"Make it extraordinary, or don't bother."</i></p>

<p align="left">
  <a href="https://scoutingpro27.pages.dev/"><img src="https://img.shields.io/badge/Website_%26_Demo-scoutingpro27.pages.dev-39FF14?style=for-the-badge&logo=cloudflarepages&logoColor=black" alt="官方网站与在线 Demo" /></a>
  <a href="https://lucalmz.github.io/ScoutingPro27/"><img src="https://img.shields.io/badge/Cloud_PWA-Bleacher_Client-00B0FF?style=for-the-badge&logo=pwa&logoColor=white" alt="看台 Cloud PWA" /></a>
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
  <b>在线入口:</b>
  <a href="https://scoutingpro27.pages.dev/"><b>官方网站 (Portal)</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/docs"><b>分机型教程中心</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/demo"><b>交互式在线 Demo</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/demo?guide=1"><b>10 步高光引导</b></a> ·
  <a href="https://lucalmz.github.io/ScoutingPro27/"><b>看台 Cloud PWA</b></a>
  <br />
  <b>项目文档:</b>
  <a href="https://scoutingpro27.pages.dev/#/docs"><b>全部教程</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/docs?device=windows"><b>Windows</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/docs?device=macos"><b>macOS</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/docs?device=android-foss"><b>Android 国行/鸿蒙4</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/docs?device=android-full"><b>Android 海外/GMS</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/docs?device=ios-harmony"><b>iOS / 纯血鸿蒙5+</b></a> ·
  <a href="https://scoutingpro27.pages.dev/#/docs?topic=pit-hub"><b>Pit Hub 指南</b></a> ·
  <a href="docs/README.md"><b>完整文档索引</b></a> ·
  <a href="CONTRACT.md"><b>CONTRACT.md</b></a> ·
  <a href="https://www.npmjs.com/package/prometheus-sync"><b>prometheus-sync (npm)</b></a>
</p>

> **由 FIRST Tech Challenge (FTC) Team 27570 B.E.A.R. 独立构思、架构并全栈开发。**  
> 联队选拔前网络拥塞导致表格卡死、主控电脑突发断电让全天记录归零——ScoutingPro27 在每台设备本地零延迟读写，经 WebRTC + TinyBase CRDT/HLC 点对点无云合并，主机宕机后由 `hostEpoch` 围栏防脑裂接管。
>
> **双轨定位，一套仓库：**
> - **面向赛队（「授人以鱼」，开箱即用）**：Windows `.msi` / macOS `.dmg` 桌面主机 + Android 双风味 `.apk`（`full` GMS 与零 GMS `foss`）+ 看台零安装离线 PWA，年云端成本 **0 元**。
> - **面向开发者（「授人以渔」，低成本复用）**：核心 P2P、HLC 晶振时钟与 CRDT 引擎已抽离为零框架依赖的 [`prometheus-sync@0.3.1`](https://www.npmjs.com/package/prometheus-sync)（[源码仓库](https://github.com/Lucalmz/Prometheus-sync-core)，`275` 项内核单测）。

---

## 🌐 官方网站、在线 Demo 与看台 PWA 入口

产品能力演示、交互式架构切片、四岗位赛场速查与拓扑切换已全部迁移至交互式官网；本 README 专注于**入口导航、底层安全与网络边界、工程架构基线及本地构建验证**。

| 在线入口 | 网址 | 用途与说明 |
| :--- | :--- | :--- |
| **ScoutingPro27 官方网站** | **[scoutingpro27.pages.dev](https://scoutingpro27.pages.dev/)** | 中英双语 / 深浅色主题交互式项目门户（Cloudflare Pages 托管）：包含双栈同步流水线（`#architecture`）、四大核心能力切片（`#capabilities`）、部署拓扑与四角色工作流（`#guide`）以及按环境自动识别的下载速查（`#quickstart`）。 |
| **分机型使用教程中心（独立 Tab）** | **[scoutingpro27.pages.dev/#/docs](https://scoutingpro27.pages.dev/#/docs)** | **唯一官方教程真相源**（替代已删除的本地 Markdown 手册）：自动高亮访问设备（`Windows` / `macOS` / `Android FOSS` / `Android Full` / `iOS & 纯血鸿蒙 5+`），内置 `Ctrl+K` 检索、BIOBUZZ 计分规则、Pit Hub 3D 与电池防虚电 5 大模型、NFC/USB 与 14 条高频急救 FAQ。 |
| **全功能单机交互 Demo** | **[scoutingpro27.pages.dev/#/demo](https://scoutingpro27.pages.dev/#/demo)** | **免安装、免登录的浏览器沙盒**：直接运行原版 Vue 3 工作台与预置 BIOBUZZ 模拟赛事数据，可完整体验正赛采集、Pit 侦察、Pit Hub 3D CAD 与电池防虚电实验、赛程排班、A1–F6 战术白板、SP-NP OPR 排名、淘汰赛蒙特卡洛与 AST 自定义公式。*（Demo 剥离了真实 P2P 同步内核，AI/配对弹窗替换为功能说明。）* |
| **10 步高光引导体验** | **[scoutingpro27.pages.dev/#/demo?guide=1](https://scoutingpro27.pages.dev/#/demo?guide=1)** | 在原版工作台上启用 **10 步聚光灯引导条**：自动切换页签、框选核心按钮并提示下一步操作，适合首次接触的新队员 3 分钟上手全部模块。 |
| **看台正式版 Cloud PWA** | **[lucalmz.github.io/ScoutingPro27/](https://lucalmz.github.io/ScoutingPro27/)** | **正式赛场使用的零安装离线 PWA**（GitHub Pages 托管，Workbox 预缓存 141 项静态资源）：支持手机本地 IndexedDB 秒存与真实 TinyBase CRDT + WebRTC P2P 组网同步。*（若场馆完全无外网，手机直接扫码连接电脑主机 `:8080` 热点即可离线拉取。）* |

---

## 📸 运行截图

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/10_match_scouting_cycles.jpg" alt="正赛节奏循环采集与资格/淘汰赛切换" width="100%" />
      <br />
      <sub><b>正赛循环采集器</b> — 松开计分键，资格/淘汰赛循环时间戳即刻写入本地 TinyBase CRDT 并点对点同步</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/09_rankings_and_ai_copilot.jpg" alt="天梯排行与侧边 AI 战术副驾驶" width="100%" />
      <br />
      <sub><b>天梯排行与 AI 战术副驾驶</b> — Rule A215 晋级状态，内置 25 个原生工具（预检 + 一键回滚）与 Gemini Live Duplex 1 / Live 1 / OpenAI Realtime 语音</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/12_pit_hub_cad_assembly.jpg" alt="Pit Hub 备战展台 3D 装配体与赛程遥测" width="100%" />
      <br />
      <sub><b>Pit Hub 3D 备战展台与倒计时</b> — 模型存本地 IndexedDB（不占 WebRTC 带宽），集成 5 大模型电池诊断与 Median+MAD 延误预测</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/promo/screenshots/14_tactical_whiteboard.jpg" alt="战术白板多步连接路线与四队实时情报" width="100%" />
      <br />
      <sub><b>战术白板推演工作室</b> — A1–F6 磁吸序号轨迹链支持 `0.5×/1×/2×` 回放排查撞车，右侧联动四队实时战力预测</sub>
    </td>
  </tr>
</table>

> 想直接上手点击体验全部 9 个模块？打开 **[交互式在线 Demo](https://scoutingpro27.pages.dev/#/demo)** 或直接进入 **[10 步高光引导模式](https://scoutingpro27.pages.dev/#/demo?guide=1)**。

---

## 📖 文档导航

- **队员与领队上手**：全部保姆级教程已统一迁移至官网独立 **[「使用教程」Tab（`#/docs`）](https://scoutingpro27.pages.dev/#/docs)** *（原本地 Markdown 手册已退役删除）*：
  - 按机型直达：**[Windows `.msi`](https://scoutingpro27.pages.dev/#/docs?device=windows)** · **[macOS `.dmg` Gatekeeper](https://scoutingpro27.pages.dev/#/docs?device=macos)** · **[Android 国行无 GMS / 鸿蒙 4.x (`foss`)](https://scoutingpro27.pages.dev/#/docs?device=android-foss)** · **[Android 海外 / GMS (`full`)](https://scoutingpro27.pages.dev/#/docs?device=android-full)** · **[iOS / 纯血鸿蒙 5+ PWA](https://scoutingpro27.pages.dev/#/docs?device=ios-harmony)**
  - 按区域直达：**[Pit Hub 3D / 防虚电 / NFC & USB](https://scoutingpro27.pages.dev/#/docs?topic=pit-hub)** · **[BIOBUZZ 正赛记分](https://scoutingpro27.pages.dev/#/docs?topic=match-scouting)** · **[排班 / 排名 / 白板 / AI](https://scoutingpro27.pages.dev/#/docs?topic=strategy-ai)** · **[14 条赛场急救 FAQ](https://scoutingpro27.pages.dev/#/docs?topic=troubleshooting)**
- **开发者与契约真相**：HTTP REST 路由、WebSocket 信令、TinyBase 10 表 Schema、ECDSA 验签与 JCEF 桌面桥接规范见 **[CONTRACT.md](CONTRACT.md)**；测试审计与前端脚本索引见 **[docs/README.md](docs/README.md)** 与 **[frontend/README.md](frontend/README.md)**。
- **英文工程架构长文（DEV.to）**：👉 **[Building a Local-First, WebRTC P2P + TinyBase CRDT Platform for Offline Robotics Arenas (Zero Cloud Cost)](https://dev.to/lucalmz/building-a-local-first-webrtc-p2p-tinybase-crdt-platform-for-offline-robotics-arenas-zero-cloud-4dfk)**。

---

## 一、 为什么做 ScoutingPro27（赛场定位）

在数千人密集连接 Wi-Fi、存在无线电管制与跨运营商 NAT 隔离的赛场中，传统方案往往在淘汰赛选队前夕崩溃。ScoutingPro27 的核心设计哲学是：**“单机永远可读写、有路即可点对点合并、主机随时可无损接管”**。

| 对比维度 | ScoutingPro27 (本项目) | 在线协同表格 | 局域网主从系统 | 纯离线二维码方案 | 云端 SaaS 侦察站 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **核心同步架构** | **WebRTC P2P + TinyBase CRDT/HLC** | 中心化云文档 | 本地 Server + 热点 | 赛后人工逐张扫码 | 中心化云端 CRUD |
| **云服务器运维成本** | **0 元（无需自建公网后端）** | 依赖公网可用性 | 需维护局域网服务 | 0 元 | 需持续续费服务器与域名 |
| **断网 / 弱网可用性** | **100% 离线秒存，恢复信号自动反熵合并** | 断网即卡死无法写入 | 脱离同局域网即断联 | 可用，但人工排队扫码慢 | 断网彻底不可用 |
| **多人并发改同一战队** | **单元格级 LWW-HLC 无损合并 + 双录冲突派生** | 极易滑错行覆盖他人数据 | 粗粒度整行覆盖 | 人工合并易漏单 | 后提交直接覆盖先提交 |
| **主电脑死机容灾** | **`hostEpoch` 防脑裂接管 + 队友手机签名代传** | 账号或网络异常即停摆 | 主机死机全员停摆 | 汇总机故障需重扫全部码 | 数据库掉线全员停摆 |
| **跨赛季赛规换代** | 需改代码与公式适配新规则 | **几分钟改表头即用** | 需改配置脚本 | 替换模板 | **改份 JSON 即可沿用** |
| **主机零安装启动** | 需 1 台电脑装 `.msi` / `.dmg` | **浏览器直接打开** | 需部署专用局域网机 | **打印二维码即用** | **打开网页即用** |
| **时钟防篡改与零信任** | **3-RTT 晶振单调钟 + ECDH/SAS + ECDSA 签名** | 链接泄露即可被涂改 | 明文或基础口令 | 二维码易被截拍伪造 | 普通 HTTPS + 账密 |
| **内置赛场决策与备战** | **SP-NP OPR + A215 + 淘汰赛蒙特卡洛 + 27 函数 AST + 25 原生 AI 工具 + 3D 备战展台** | 原始数字堆砌不直观 | 需导出外部工具分析 | 需导出 Tableau 二次计算 | 仅基础均分/OPR |

> ↳ **为什么我们愿意“输”在这两行：** 通用表单赢在换季省事，SaaS 网站省去了装一台主机。我们主动舍弃这两项，换来单机 `127.0.0.1` H2 落盘可靠性、针对 BIOBUZZ 深度内置的 Rule A215 `invErf` 与 Brag 吹牛指数计算，以及整年零云端账单。

### 诚实边界（最后 1% 与物理兜底）

- **禁私建热点且无外网的极端场馆**：部分 FTC 赛场严禁私建局域网；若外网同时彻底断绝，手机无法完成 WebRTC 打洞直连。为此专设**离线文件夹自动扫描与 `.event` / `.info` 按需勾选合并**——宁可保留这一步人工交接，也不引入收费云端。
- **iOS WebKit 后台挂起**：iPhone 上 Safari 切到后台会暂停 WebRTC 与屏幕常亮，恢复前台后本地 IndexedDB 记录无损且反熵自动补齐。
- **macOS ad-hoc 签名首次放行**：开源包未购置苹果年费签名证书，首次启动需在 **系统设置 → 隐私与安全性 → 仍要打开** 放行一次（或执行 `xattr -cr`）。

---

## 二、 宿主机安全边界、穿透原理与容灾机制

> 交互式同步流水线、三层 TUN 代理绕行概览与核心业务能力请前往 **[官方网站](https://scoutingpro27.pages.dev/#architecture)** 或 **[在线 Demo](https://scoutingpro27.pages.dev/#/demo)** 直观体验；以下进一步拆解底层宿主机安全边界、系统级网络穿透参数与容灾机理。

### 2.1 桌面端 `localhost` 通信边界与局域网 `:8080` 监听策略

1. **本机通信零公网暴露**：桌面端 JCEF 直接通过回环地址加载 `http://localhost:8080/index.html`，嵌入式 H2 数据库锁定 `127.0.0.1`；`PortForwardingService` **仅向路由器映射 10 个 WebRTC UDP 端口（`50000-50009/UDP`），绝不映射 TCP `8080`**。
2. **为什么 Javalin 同时监听 `::` / `0.0.0.0:8080`**：在**完全没有外网**且新队员手机尚未缓存云端 PWA 时，领队开启笔记本热点（如 `192.168.137.1`）后，手机扫码即可直接从主机 `:8080` 拉取离线 PWA 资源并经 `/ws/signal/{room}` 完成纯局域网 WebRTC 组网。所有 `/api/*` 数据路由强制校验 HMAC-SHA256 JWT 与赛事成员身份（`isMember`），宿主机系统接口额外校验底层 Socket 必须来自本机回环（`127.0.0.1` / `::1`）。
3. **云端静态 PWA 零后端模式**：从 **[lucalmz.github.io/ScoutingPro27/](https://lucalmz.github.io/ScoutingPro27/)** 打开时，`services/api.ts` 自动启用静态托管回退，所有记录与 Pit 照片写入本机 IndexedDB 并走 WebRTC DataChannel 点对点同步。

### 2.2 Windows UAC 防火墙放行与三层无损 TUN 代理绕行

针对 Windows **公用网络防火墙拦截入站 UDP** 与 **Clash / Mihomo / Sing-box 等 TUN 虚拟网卡劫持默认路由** 两大痛点：

1. **UAC 提权仅写受限防火墙规则**：首次启动时 `NetworkUtil.ensureWindowsFirewallPort` 申请一次 UAC，**仅针对当前 `java.exe` 与内置 `jcef_helper.exe` 添加作用域限定的入站允许规则**（`TCP 8080` 扫码入网与带 `edge=yes` 的 WebRTC UDP NAT 边缘穿透），**绝不修改系统路由表、`InterfaceMetric` 或 `WeakHost`**，确保主机代理软件不断网。
2. **第一层（Chromium Socket 级物理网卡绑定）**：JCEF 启动注入 `--force-fieldtrials=WebRTC-IPv6Default/Enabled/WebRTC-BindUsingInterfaceIndex/Enabled/...`，让 `libwebrtc`（`50000-50099/UDP`）直接按物理网卡索引绑定 ICE Socket。
3. **第二层（虚拟网卡精准过滤与物理网卡 UPnP / 公网 IPv6）**：自动过滤 `wintun`、`sing-tun`、`clash`、`mihomo`、`198.18.*` Fake-IP、`wsl`、`vmware`、`tailscale`（保留 `Wi-Fi Direct` 移动热点适配器），提取物理局域网 IPv4 与全球单播 IPv6（`2000::/3`），并在物理网卡上通过 UPnP / NAT-PMP / PCP 申请 `50000-50009/UDP` 短租约映射。
4. **第三层（`VirtualDataChannel` 3.8 秒加密隧道兜底）**：若对称型 NAT 或手机全局 VPN 阻断 UDP，`3.8s` 后自动经 WSS/MQTT 信令启用 ECDH AES-256-GCM 端到端加密隧道，同时后台持续非破坏性探测原生 UDP，打通后经 `startDrain` 无丢包热切回直连。

### 2.3 双码隔离与 `hostEpoch` 防脑裂容灾机制

- **双码隔离与 `prometheus-sync@0.3.1` 主机加固**：
  - `inviteCode` 在建赛时生成 **7 位 Luhn mod 32 校验邀请码**（由剔除 `I/O/0/1` 的 32 字符集生成 6 位负载并保留完整 $32^6 = 1,073,741,824$ 组合 + 1 位校验位，离线拦截 100% 单字符误输与 99.8% 相邻换位），**全局任何人（含 Host）不可修改或解绑**，同时充当入房口令、`SHA-256`/PBKDF2-HMAC 信令盐值锚点以及离线存根（`ext_<CODE>` / `evt-<CODE>`）原子过户至权威 UUID 的凭证；既有 6 位权威旧房在启动时确定性单向升级（`legacy6 -> legacy6 + check`）。`ftcEventCode`（`PUT /api/events/{id}/ftc-config`）可随时绑定或清空，仅用于同步 FTC Events API v2.0 官方赛程与 Rule A215 积分。
  - **二维码 `&hp=` 指纹钉扎、发现心跳验签与 Fail-Closed 鉴权（`0.3.1`）**：Host 二维码附带 `&hp=<16-hex>`（Host ECDSA SPKI SHA-256 指纹）；`verifyOptionalHostAuthorityFields` 在出现任一权威字段时强制要求完整的 `hostSigningPubKey` + `hostSignature` 成对验签，发现心跳全部使用 ECDSA 签名，且从机限制未验签纪元跃迁（`MAX_UNVERIFIED_EPOCH_JUMP`）。非 Host 端（手机 Scout / Standby）仅转发见证指纹或省略 `&hp=`。`isInboundMessageAuthorized` 在 Host 端拒绝未绑定 `senderUserId` 或非 `hostId` 发出的 `CUSTOM_FIELD_UPDATE` / `ASSIGNMENT_UPDATE`；`window.__sp27FlushAndDisconnect` 在 JCEF 销毁 H2 前以 `keepalive: false` 强制刷盘脏行（常规卸载路径带 `60 KiB` UTF-8 字节守卫）；启动水合对账高版本关系表记录而不复活墓碑；`AiUrlGuard` 对 AI HTTP、实时语音 WebSocket（`gemini-live-duplex-1` / `gemini-live-1` / `gpt-realtime`）及代理主机执行统一 SSRF 拦截。
- **控制面纪元与数据面 HLC 严格解耦**：仅桌面端允许担任 Host；`hostEpoch` 只裁决唯一合法主机，绝不覆盖单元格级 `HLC` 时间戳（`CalibratedMonotonicClock` 经 3 轮 min-RTT 标定后完全停用 `Date.now()`，仅依赖 `performance.now()` 推进并拒收 `>300s` 未来偏移包）。

```mermaid
sequenceDiagram
    autonumber
    participant HostA as "原主机电脑 A (H2 #1)"
    participant HostB as "队友备机电脑 B (H2 #2)"
    participant MQTT as "MQTT 信令与 epoch-beacon"
    participant Phones as "看台手机群 S1/S2 (Witness + CRDT)"
    participant HostC as "全新空库电脑 C (H2 #3)"

    Note over HostA,Phones: "阶段 1: HostA 建赛 (Epoch=1)，发布保留信标，全员完成 SAS 与 3-RTT 晶振标定"
    HostA->>MQTT: "发布 retained epoch-beacon (epoch=1, eventId=UUID, inviteCode)"
    Note over HostA: "阶段 2: HostA 录完 1 条本地独占记录后突然断电死机"
    Note over Phones,HostB: "阶段 3: 无主机离线窗口期 — 手机并发改 Pit 不同字段、录带 ECDSA 签名的正赛记录"
    Phones->>Phones: "S1 改车重并离线刷新；S2 改发射机构、贴标签、录签名比赛记录"
    HostB->>HostB: "队友在电脑 B 离线排班打分，退出账号前自动 flush 快照至本地 H2 #2"

    Note over HostB,Phones: "阶段 4 (主路径): 领队在备机 B 登录原账号 — 面板直接点击原赛事免输码接管 (Epoch=2)"
    HostB->>MQTT: "1.5s HOST_DISCOVERY 收集手机 EPOCH_WITNESS -> 递增晋升 Epoch=2"
    Phones<-->HostB: "CRDT 反熵双向合流：车重 + 发射机构 + 照片键 + 标签 + 排班全部无损合并"

    Note over HostA,HostB: "阶段 5 (防脑裂压制): 旧主机 A 恢复供电广播旧 Epoch=1 心跳"
    HostA->>MQTT: "host_heartbeat (epoch=1)"
    HostB-->>HostA: "epoch_superseded (epoch=2)"
    HostA->>HostA: "自动降级为 Standby 从机连入 HostB，并将断电前独占记录反熵补齐至全场"

    Note over HostC,Phones: "阶段 6 (极限兜底): 若仅剩全新空电脑 C，输入 7 位不可变 inviteCode 接管 (Epoch=3)"
    HostC->>MQTT: "从在场手机 S1 的 EPOCH_WITNESS 还原权威赛事 UUID 落盘 H2 #3"
    Phones<-->HostC: "S1 将已离场队友 S2 带 ECDSA 签名的历史记录安全代传恢复至空电脑 C"
```

---

## 三、 技术栈与仓库结构速览

| 层级 | 核心技术与模块职责 |
| :--- | :--- |
| **前端与离线 PWA (`frontend/`)** | **Vue 3.5** + **TypeScript 6** + **Vite 8.4** (Rolldown) + **Pinia 4** + **motion-v** + **@vueuse/core** + **Three.js 0.188** + **Web Workers** + **Vue I18n 11** + **Vue Router 5**（`2,104` 项中英双语全量对齐）+ **vite-plugin-pwa 2.0 / Workbox**（`141` 项预缓存）+ 局部 View Transitions（`>= 200ms` 动效下限扫描，零原生 `<select>`） |
| **CRDT、同步内核与密码学层 (`prometheus-sync`, `services/scoutingSync/`)** | **`prometheus-sync` 0.3.1** 内核（[`Prometheus-sync-core`](https://github.com/Lucalmz/Prometheus-sync-core) 含 `275` 项单测）+ `scoutingSync` 适配层 + **TinyBase 10.1** 10 表 `MergeableStore`、`CalibratedMonotonicClock`、`&hp=` Host 公钥钉扎、`60 KiB` keepalive 守卫、WebRTC 分片同步器、Web Crypto `ECDH`/`ECDSA P-256`/`PBKDF2-HMAC` |
| **主机后端与桌面壳 (`Backend/`)** | **Java 21 LTS** + **Javalin 7.3** (Jetty 12.1.15 含 `ServicesResourceTransformer`) + **JCEF Chromium 152**（Windows 自定义圆角无边框标题栏 / macOS & Linux 原生窗口） |
| **存储与网络穿透 (`Backend/src/main/`)** | **H2 2.6** + **HikariCP 7.1** + **Jdbi3 3.56** + **Flyway 13 (`V1`–`V11`)** + **Auth0 JWT / jBCrypt / AES-256-GCM / `AiUrlGuard`** + **Offbynull PortMapper** |
| **Android 原生壳 (`android/`)** | **Kotlin 2.4 / AGP 9.2 / Room 2.8.5 / OkHttp 5.4 / `androidx.webkit` 1.18** — 双风味 **`full`**（GMS Nearby `19.5.1` + AOSP 降级）与 **`foss`**（DEX 字节码 **0** GMS 引用），`connectedDevice` 保活 + `setAlarmClock` 锁屏强提醒、抗金属 NTAG215 NFC（`CRC-16`）、可插拔 USB Serial（`3.12.0` + `setReadQueue`）与 SHA-256/证书连续性校验的应用内更新 |
| **共享契约与测试 (`shared/`, `e2e/`)** | 双端公式契约集 `shared/formula-conformance-cases.json`、**Vitest 5**（`132` 文件 / `1,093` 单测；纯同步内核单测迁入 `prometheus-sync`）、**JUnit 6**（`55` 类 / `315` 通过，`1` 项实时 API 配额跳过；JaCoCo `82.04%`，门禁 `>= 76%`）、**Puppeteer 26**（`11` 套多节点与交互 E2E）、Android JVM + 无 GMS 模拟器插桩测试（`31 + 4`） |

---

## 四、 安装包下载、源码构建与测试

### 4.1 桌面端与 Android 原生安装包

前往 **[GitHub Releases](https://github.com/Lucalmz/ScoutingPro27/releases)** 或 **[官网自动识别下载区](https://scoutingpro27.pages.dev/#quickstart)** 获取对应版本 *（iPhone / iPad 与纯血鸿蒙 5+ 请使用零安装 **[Cloud PWA](https://lucalmz.github.io/ScoutingPro27/)**）*：

- **Windows（`.msi`）**：SmartScreen 提示时点 **「更多信息 → 仍要运行」**；首次启动请批准 UAC 防火墙规则。
- **macOS Apple Silicon（`.dmg`）**：拖入 **「应用程序」** 后前往 **「系统设置 → 隐私与安全性 → 仍要打开」**，或终端执行 `xattr -cr /Applications/ScoutingPro27.app`。
- **Android（`.apk` 双风味）**：**`foss`**（零 GMS，适配国行手机与鸿蒙 2–4）与 **`full`**（Google Nearby `19.5.1` + AOSP 兜底）；签名发版附带 `SHA256SUMS.txt` 与应用内证书连续性校验更新。

完整分机型保姆级教程见 **[官网「使用教程」Tab (`#/docs`)](https://scoutingpro27.pages.dev/#/docs)**（**[Windows](https://scoutingpro27.pages.dev/#/docs?device=windows)** · **[macOS](https://scoutingpro27.pages.dev/#/docs?device=macos)** · **[Android 国行 FOSS](https://scoutingpro27.pages.dev/#/docs?device=android-foss)** · **[Android 海外 Full](https://scoutingpro27.pages.dev/#/docs?device=android-full)** · **[iOS / 纯血鸿蒙 5+](https://scoutingpro27.pages.dev/#/docs?device=ios-harmony)**）。

### 4.2 环境要求与源码本地运行

- **环境要求**：JDK 21+、Maven 3.8+、Node.js `>=22.18.0` 或 `>=24.12.0`

```powershell
# 1. 构建前端生产静态资源与 PWA Service Worker（自动输出至 Backend 静态资源目录）
cd frontend
npm install
npm run build

# 2. 启动桌面主机（加 --headless 可跳过 JCEF 桌面窗口以纯服务模式运行）
cd ../Backend
mvn compile exec:java -Dexec.mainClass="com.bear27570.app.Main" -Dexec.args="--headless --port=8080"

# 3. 打包单文件可执行 Fat JAR (target/ScoutingPro27.jar)
mvn package -DskipTests
```

### 4.3 全量测试套件执行

```powershell
# 1. 前端 TypeScript 6 严格类型检查
cd frontend
npm run type-check

# 2. 前端 Vitest 单元测试套件（131 个测试文件 / 1,077 项单测）
npx vitest run

# 3. 后端 Maven JUnit 5 测试套件（53 个测试类 / 296 项单测，覆盖 Flyway V1-V11、零信任验签、AI 实时语音与 CRDT 脏行投影）
cd ../Backend
mvn test

# 4. 全栈多实例容灾与交互 E2E 套件（依次运行全部 11 套 Puppeteer E2E）
cd ../frontend
npm run test:e2e
# 也可按需单独执行：test:e2e:multi | test:e2e:qr | test:e2e:inbox | test:e2e:interactive | test:e2e:resilience | test:e2e:playoff | test:e2e:pitbox | test:e2e:workflows | test:e2e:devlog | test:e2e:stability
```

---

## 📄 开源许可与致谢

- **开源协议**：本项目基于 **MIT License** 开放源代码。
- **特别致谢**：感谢 **FIRST** 官方赛事舞台，感谢 Vue.js、TinyBase、Javalin、WebRTC、EMQX 与开源社区，感谢 **FTC Team 27570 B.E.A.R.** 每一位参与实战检验与持续演进的队员与导师！

<p align="center">
  <b>Designed &amp; Built with ❤️ by FTC Team 27570 B.E.A.R.</b><br/>
  <i>Empowering Every Robot Alliance with Next-Gen Distributed Intelligence.</i><br/>
  <sub><i>"Make it extraordinary, or don't bother."</i></sub>
</p>
