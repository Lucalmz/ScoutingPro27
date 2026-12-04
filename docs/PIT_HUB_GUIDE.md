# ScoutingPro 27 Pit Hub（备战展台）完全指南

> 🔧 **独立于主侦察手册（[User Guide](./USER_GUIDE.md)）的 Pit 维修区运维与 3D 展台全量指南**  
> 本指南将 **3D 机器人 CAD 交互展示（`.glb`/`.fbx`/`.3mf` 导出 / 爆炸拆解视图 / 幽灵透视 / DOF 运动学 / 全屏轮播）**、**NiMH/SLA 智能电池防虚电诊断** 与 **下一场比赛 `<20m` 换电倒计时（含赛程延误自动预测）** 全部整合于一处，面向 FTC 机械/CAD 成员、Pit 电池管理员与检录领队。

| 选择你的阅读语言 / Choose Language | 完整一体化指南（3D CAD + 电池防虚电 + 倒计时） |
| :--- | :--- |
| 🇨🇳 **简体中文完全指南** | 👉 [**`docs/PIT_HUB_GUIDE.zh.md`**](./PIT_HUB_GUIDE.zh.md) |
| 🇬🇧 **English Complete Guide** | 👉 [**`docs/PIT_HUB_GUIDE.en.md`**](./PIT_HUB_GUIDE.en.md) |

---

## ⚡ 30 秒 Pit Hub 运维速查 / 30-Second Pit Hub Cheat-Sheet

1. **功能入口 / Where to Open**：赛事顶部标签栏点击 **「备战展台 / Pit Hub」**（手机端在底部导航点 **「更多 → 备战展台 / More → Pit Hub」**）。
2. **同步边界 / Sync Boundary**：
   - **队内实时同步（TinyBase CRDT + WebRTC）**：电池台账（`pit_batteries`，单赛事上限 64 块）与赛程延误偏移/倒计时状态（`pit_ops_state`）在全队设备间毫秒级同步。
   - **本机离线存储（`.pitbox.json`）**：3D CAD 大文件（优先 `.glb` / `.fbx` / `.3mf`，亦支持 `.gltf`/`.stl`/`.obj`）存本机 IndexedDB（`sp27_cad_assets_v1`），DOF 关节与动作预设存本机 `localStorage`，不占用赛场无线带宽；可通过 `.pitbox.json` 一键导出/导入共享。
3. **3D 核心交互 / 3D CAD Highlights**：保持 CAD 子装配体树即可在 Pit Hub 中实现 **「幽灵透视隔离」**（外壳半透明透视内部结构）、**DOF 铰链/滑轨关节驱动**（支持表面拾取旋转枢轴点）、**每 8 秒全屏展台自动轮播动作预设**。
4. **原子换电与防虚电红线 / Atomic Swap & False-Charge Guardrails**：
   - 始终点 **「装入机器人 / Mount to Robot」** 或倒计时卡片 **「一键换上 / Swap」**——系统会在单次 CRDT 事务内自动将旧 `IN_ROBOT` 电池退入 `COOLDOWN`（默认 `15m`）、`cycleCount + 1` 并绑定完赛场次。
   - 刚充完需静置 **`30 分钟`** 消去表面虚高电压（NiMH `≥ 13.85V` / SLA `≥ 13.40V`）；用 **`10Ω` 负载电阻 / 实测电流** 算内阻 `DCIR` 与比赛峰值电流（NiMH **`18A`** / SLA **`120A`**）压降；凡判为 **`FALSE CHARGE`** 的电池自动移出推荐候选。
   - 开赛前 **`< 20 分钟`** 若未装电池、车上电池异常或上场打完未换电，倒计时卡片与 **全屏 Pit 展台** 自动亮起红色换电警报。
