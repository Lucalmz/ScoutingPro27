# ScoutingPro 27 官方宣传片 v2 分镜脚本与工程规范（中英双语版）

> **版本**：v2.0（对齐仓库 `v1.3.4` · `prometheus-sync@0.3.1` · `2026–2027 BIOBUZZ`）  
> **规格**：`1920×1080` · `30fps` · `108.00s` · 中英双语字幕 · H.264 / AAC 48kHz (`-14.5 LUFS`)  
> **输出**：`docs/promo/ScoutingPro27_Promo_2026_v2.mp4`（保留旧版 `ScoutingPro27_Promo_2026.mp4` 便于对比）  
> **源码工程**：`docs/promo/studio/`（HTML/CSS/SVG + 真实中文 UI 截图 + `boxes.json` 像素级锚定 + Puppeteer 逐帧渲染 + ffmpeg 混音合成）  
> **背景音乐**：*Brain Dance* — Kevin MacLeod (`incompetech.com`, 124 BPM, CC BY 4.0) + 合成克制工程 SFX  

---

## v2 核心优化摘要（相对旧版 `108s` 宣传片）

| 维度 | 旧版问题 | v2 改造方案 |
| :--- | :--- | :--- |
| **标注对齐** | `00:45–00:51` `#27570` 绿框与 `#28410` 红框严重偏移 | 截屏同步导出 DOM `boxes.json`，高亮框 `0.0px` 精确锁死卡片 |
| **结构衔接** | `01:21` 似片尾后黑屏打字 `One more thing...` 硬接 Pit Hub | 将 Pit Hub 与 Android/NFC/USB 无缝编入主线，全程按 124 BPM 小节推进 |
| **画面语言** | 英文 Pit Hub + 黄色面数警告 + 左侧 60% 空黑 CAD 框 | 全新纯净中文截图 + 裁除面数警告的真实 3D 装配/爆炸图 × 4 电池实测右栏并排 |
| **景别构图** | 单一居中缩小录屏 + 极小灰字副题 | 精密工业轨道/十字准星骨架 + 矢量钛金属手机/桌面硬件框 + 4 列网络矩阵 + 双轨收口 |
| **版本指标** | 停留在 `2,030+` 词条、6 位码、旧版语音文案 | 同步为 `2,146` 词条、7 位 Luhn32 码 + `&hp=` 指纹钉扎、25 个原生 AI 工具、`Gemini Live Duplex 1`、`prometheus-sync@0.3.1` |
| **新增亮点** | 缺 Android 双风味、NFC/USB 与独立内核 | 专章呈现 `full`/`foss` 双风味 APK、NTAG215 `CRC-16` NFC、USB Serial、锁屏换电闹钟与双轨开源 |
| **音频响度** | 平均 `-24.1 dB`，极简循环伴奏，无情绪推进 | 换用 124 BPM 赛博工业电音 + 对齐分镜的克制 SFX + 响度标准化 `-14.5 LUFS` |
| **片尾行动** | 仅极暗小字 GitHub 链接 | 3 张可实扫白底二维码：**在线 Demo (`#/demo`) / 分机型教程 (`#/docs`) / GitHub** |

---

## 完整时间轴与中英双语分镜表（15 镜 / 108.0s）

| 镜号 | 时间轴 | 主标题（中 / 英） | 视觉构图与核心资产 | 关键事实锚点 |
| :---: | :---: | :--- | :--- | :--- |
| **S01** | `00:00.0–00:05.8` | 赛场断网，数据归零。<br>*Arena Wi-Fi fails. Cloud sheets freeze.* | 透视倾斜实时故障墙（`Q01–Q14`），随重鼓逐拍点亮红色故障胶囊 | 2026–2027 BIOBUZZ 开场钩子 |
| **S02** | `00:05.8–00:11.6` | 主电脑断电黑屏，谁来保住全场数据？<br>*When the host dies, who saves the event?* | 双栏架构对比卡：中心化云表 vs 单点局域网主机（克制红边，去掉倾斜假印章） | 痛点特写与倒金字塔导语 |
| **S03** | `00:11.6–00:15.5` | **ScoutingPro 27** · 离线优先，点对点无云协作<br>*Local-First · WebRTC P2P + TinyBase CRDT* | `SP>>27` 矢量徽标落入十字准星轨道，点亮 `v1.3.4` 标识 | FTC Team 27570 B.E.A.R. |
| **S04** | `00:15.5–00:23.2` | 扫码即连，跨网零云同步。<br>*Scan to join. Luhn32 code & `&hp=` key pinning.* | 桌面主机窗（`02_qr_cloud_zh` → `02b_qr_lan_zh`）+ 钛金属手机（`04_mobile_pre_zh`）+ P2P 虚线脉冲 | 7 位 Luhn mod 32 · `&hp=` 公钥钉扎 |
| **S05** | `00:23.2–00:32.9` | 每种网络，自动走当前最优链路。<br>*Every arena condition, routed automatically.* | 4 列瑞士 Bento 架构矩阵随节拍依次点亮（断网 / 跨网 / 封 UDP / 断电接管） | `3.8s` 加密隧道 · `hostEpoch` 防脑裂 · 3-RTT 晶振钟 |
| **S06** | `00:32.9–00:40.6` | 单手盲操记分，松手即刻同步。<br>*One-hand bleacher taps. Instant CRDT cycles.* | 左 62% 桌面周期采集器 + 右 34% Android 旗舰边框无遮挡中文向导 | `2,146` 中英双语词条 · 6+ 轮预测单轮耗时 |
| **S07** | `00:40.6–00:46.5` | 拖拽批量排班，官方赛程一键对账。<br>*Drag-select dispatch & FTC API v2.0 sync.* | `05_schedule_zh` 宽幅窗口 + 右下角实时 P2P 派单收件箱气泡 | `Rule A215` · `FTC Events API v2.0` |
| **S08** | `00:46.5–00:54.2` | 自报 103 分，实测 41 分。<br>*Claimed 103, scored 41. Brag Index flags it.* | `06_pit_scout_zh` + 由 `boxes.json` 驱动的 `0.0px` 精确高亮框（`#27570` → `#28410`） | 交叉对账 · 放花/停泊履约核验 |
| **S09** | `00:54.2–01:01.9` | 实时天梯 + 5,000 次蒙特卡洛推演。<br>*SP-NP OPR ladder & Web Worker playoff odds.* | `07_rankings_zh` 微距平推 → 擦除切换 `08_playoff_zh` 双败淘汰树 | `Adv. Pts` · Web Worker `5,000` 次模拟 |
| **S10** | `01:01.9–01:09.7` | A1–F6 战术白板与 27 函数安全公式。<br>*Multi-step path chains & 27-function AST formulas.* | 高清 `14_tactical_whiteboard.jpg` 主视觉 + 右侧 `09_custom_fields_zh` 公式卡 | `0.5×/1×/2×` 回放 · `27` 个 AST 函数 |
| **S11** | `01:09.7–01:17.4` | Ask 推演，Turbo 预检改库并可一键回滚。<br>*25 native tools, BYOK & Live Duplex 1 voice.* | `10_ai_copilot_zh` 对话工作台 + 右侧多协议与语音波形能力栈（含 `10b_ai_settings_zh`） | `25` 工具 · `Gemini Live Duplex 1` · AES-256-GCM |
| **S12** | `01:17.4–01:25.2` | 备战展台 Pit Hub：3D 拆解 × 电池防虚电。<br>*Local 3D CAD stage & 5D battery diagnostics.* | 左 50% 裁净 3D 装配→爆炸图过渡；右 50% 中文满数据 4 电池 + 换电倒计时 | 本机 IndexedDB · 零占带宽 · Median+MAD |
| **S13** | `01:25.2–01:34.8` | 桌面 + 双风味 Android + iOS PWA 全覆盖。<br>*Android `full`/`foss`, NFC tags, USB & wake alarms.* | 左侧手机硬件框动效展示 NFC 刷卡与锁屏闹钟 + 右侧 4 枚精密规格卡 | `Nearby 19.5.1` · 零 GMS `foss` · NTAG215 `CRC-16` · USB `3.12.0` |
| **S14** | `01:34.8–01:41.0` | 一套仓库，双轨开源；工程数字公开可验。<br>*Two-track open source & honest trade-offs.* | 双轨定位卡 + 4 格实测指标条 + `↳` 工程取舍与诚实边界注脚 | `prometheus-sync@0.3.1` · `1,408` / `275` / `11` / `82.04%` |
| **S15** | `01:41.0–01:48.0` | 把繁琐留给系统，把胜算留给赛场。<br>*Try the live sandbox — zero install required.* | `SP>>27` 徽标 + 3 张白底实扫二维码（Demo / Docs / GitHub）+ 版权鸣谢 | `scoutingpro27.pages.dev` · MIT License |
