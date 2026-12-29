# ScoutingPro27 API, Sync & Architecture Contract (`CONTRACT.md`)

> **多 Agent 节能阅读规范（必读）**：
> 1. 任何开发、排障或测试任务，**必须先读取 `§0`（快速导航目录与文件归属矩阵）** 定位目标章节的行号范围与所属源码。
> 2. 定位后，**仅使用 `read_file(Path, StartLine, EndLine)` 按需加载对应章节**，严禁一次性通读整份 `CONTRACT.md` 浪费上下文 Token。
> 3. 任何新增、修改或删除接口、数据结构、Schema、Bridge 或存储键的操作，必须在同一任务中同步更新 `CONTRACT.md` 对应章节与 `§0` 行号索引。

---

## 0. 快速导航目录与多 Agent 并行改码分片地图

### 0.1 章节行号索引表 (Table of Contents)

| 章节 | 行号范围 (`[StartLine, EndLine]`) | 核心域与契约内容 | 主要关联文件 |
| :--- | :--- | :--- | :--- |
| 全局约定 | `[62, 88]` | 全局鉴权、JWT 规范、异常映射与前端 API 客户端约定 | `ApiRoutes.java`, `JwtUtil.java`, `services/api.ts`, `prometheus-sync/crdt/crdtApi` |
| §0 | `[10, 58]` | 快速导航目录与多 Agent 并行改码分片地图 | `CONTRACT.md` |
| §1 | `[92, 158]` | 用户与鉴权模块（注册/登录/校验/改名/账号合并） | `UserRoutes.java`, `UserDao.java`, `stores/user.ts` |
| §2 | `[162, 302]` | 系统与网络模块（网卡探测/防火墙/更新检测与静默下载升级/日志/测试清理） | `SystemRoutes.java`, `NetworkUtil.java`, `AppUpdateService.java` |
| §3 | `[306, 460]` | 信令、WebRTC 安全票据与 P2P 同步协议 (`SignalingRoutes` / `WebRtcRoutes`) | `SignalingRoutes.java`, `WebRtcRoutes.java`, `prometheus-sync/{sync,webrtc}/*`, `services/scoutingSync/*` |
| §4 | `[464, 567]` | 赛事、成员、TURN 配置与禁选战队模块 | `EventRoutes.java`, `EventDao.java`, `stores/events.ts` |
| §5 | `[571, 603]` | 战队标签模块 | `TeamTagRoutes.java`, `model/TeamTag.java` |
| §6 | `[607, 669]` | 赛程与排班模块 | `ScheduleRoutes.java`, `stores/schedule.ts` |
| §7 | `[673, 822]` | 比赛侦察记录、`rawData` 架构与 ECDSA 签名协议 | `RecordRoutes.java`, `RecordDao.java`, `EcdsaRecordVerifier.java`, `stores/records.ts` |
| §8 | `[826, 939]` | Pit 展位侦察、官方战队底册与照片存储模块 | `PitScoutRoutes.java`, `PitScoutDao.java`, `stores/pitScout.ts` |
| §9 | `[943, 1101]` | 自定义字段与公式引擎（文法/函数/命名空间/DAG） | `CustomFieldRoutes.java`, `FormulaValidator.java`, `utils/formula/*` |
| §10 | `[1105, 1164]` | CRDT 状态快照与 TinyBase 10 表关系投影 | `CrdtRoutes.java`, `CrdtProjectionService.java`, `services/{crdt,scoutingSync}/*` |
| §11 | `[1168, 1361]` | FTC 官方数据代理与晋级分汇算（Java + TS 双端同步） | `FtcProxyRoutes.java`, `AdvancementCalculator.java`, `advancement.ts` |
| §12 | `[1365, 1791]` | AI Copilot 配置、连通探测、SSE 流式、实时语音与多会话 | `AiRoutes.java`, `routes/ai/*`, `stores/ai.ts`, `components/ai/*` |
| §13 | `[1795, 1827]` | JCEF 桌面容器、静态托管与前端全局桥接 | `Main.java`, `desktopShell.ts`, `stores/connection.ts` |
| §14 | `[1831, 1886]` | 运行时存储路径、H2/HikariCP/Flyway 与 CLI/环境变量 | `Main.java`, `AppConfig.java`, `JdbiConfig.java` |
| §15 | `[1890, 2052]` | H2 数据库 Schema 与索引契约（V1–V11 + 启动自愈） | `resources/db/V*.sql`, `CrdtProjectionService.java`, `AiSchemaBootstrap.java` |
| §16 | `[2056, 2197]` | 前端持久化存储、Pinia Stores、路由、动效/VT 与离线同步格式 | `stores/*`, `router/index.ts`, `components/common/{InboxWidget,LiquidMorphPopover,MotionCollapse,AppUpdateModal,AppUpdateReadyPill}.vue`, `composables/useAppUpdater.ts`, `utils/{motion,viewTransition,liquidOrigin,liquidSeparation}.ts`, `directives/liquidBloom.ts`, `i18n.ts`, `offlineSync.ts` |
| §17 | `[2201, 2294]` | Android 原生壳、JS Bridge v1、后台保活、近场、NFC/USB、自动发版与 Room 主机库（M0–M6） | `android/**`, `utils/androidBridge.ts`, `utils/pitbox/{pitAlarmPlanner,batteryNfcCodec,pitBoxHardware}.ts`, `services/scoutingSync/androidNearField.ts`, `services/{api,photoStorage}.ts`, `composables/{useIsMobile,useAppUpdater}.ts`, `components/common/AppUpdateModal.vue`, `components/pitbox/BatteryManagerPanel.vue`, `views/DashboardView.vue`, `.github/workflows/build-installer.yml` |

### 0.2 统一模块文件与测试归属矩阵 (Unified Ownership Matrix)

| 模块 / 子系统 | 后端源码 (`Backend/src/main/java/com/bear27570/app/...`) | 前端源码 (`frontend/src/...`) |
| :--- | :--- | :--- |
| **全局鉴权 / JWT** | `routes/ApiRoutes.java`, `util/JwtUtil.java` | `services/api.ts`, `utils/errorHelper.ts` |
| **§1 用户与鉴权** | `routes/UserRoutes.java`, `model/User.java`, `dao/UserDao.java`, `db/UserDeterministicIdMigrator.java` | `services/api.ts`, `stores/user.ts`, `utils/userId.ts`, `types/index.ts` |
| **§2 系统与网络** | `routes/SystemRoutes.java`, `routes/BleInboxRoutes.java`, `util/NetworkUtil.java`, `util/PortForwardingService.java` | `services/{api,devLogHost}.ts` |
| **§3 信令与 WebRTC** | `routes/SignalingRoutes.java`, `routes/WebRtcRoutes.java` | `prometheus-sync/{sync,webrtc,clock,transport,utils}/*`, `services/scoutingSync/{adapters,photoChannelPlugin,devLogChannelPlugin,useScoutingSyncBindings,index}.ts`, `services/devLogClient.ts`, `stores/connection.ts`, `views/useEventWebRtcBridge.ts`, `types/index.ts` |
| **§4 赛事与成员** | `routes/EventRoutes.java`, `model/{ScoutingEvent,TurnServerConfig,EventMember}.java`, `dao/EventDao.java` | `services/api.ts`, `stores/events.ts`, `types/index.ts` |
| **§5 战队标签** | `routes/TeamTagRoutes.java`, `model/TeamTag.java` | `services/api.ts`, `types/index.ts` |
| **§6 赛程与排班** | `routes/ScheduleRoutes.java`, `model/{MatchScheduleItem,ScoutAssignment}.java` | `services/api.ts`, `stores/schedule.ts`, `types/index.ts` |
| **§7 比赛记录与签名** | `routes/RecordRoutes.java`, `model/ScoutingRecord.java`, `dao/RecordDao.java`, `util/EcdsaRecordVerifier.java` | `services/api.ts`, `stores/records.ts`, `services/scoutingSync/recordSignature.ts`, `prometheus-sync/utils/crypto`, `utils/offlineSync.ts`, `types/index.ts` |
| **§8 Pit 与底册** | `routes/PitScoutRoutes.java`, `model/{PitScoutingRecord,OfficialTeam}.java`, `dao/PitScoutDao.java` | `services/api.ts`, `stores/pitScout.ts`, `services/{photoStorage,mobilePhotoCache}.ts`, `types/index.ts` |
| **§9 自定义字段与公式** | `routes/CustomFieldRoutes.java`, `model/CustomFieldDefinition.java`, `dao/CustomFieldDao.java`, `util/FormulaValidator.java` | `services/api.ts`, `stores/customFields.ts`, `utils/formula/{types,tokenizer,parser,functions,evaluator,dependencyGraph,dataSources,templates,index}.ts`, `shared/formula-conformance-cases.json` |
| **§10 CRDT 快照与投影** | `routes/CrdtRoutes.java`, `service/CrdtProjectionService.java` | `prometheus-sync/crdt/*`, `services/scoutingSync/{crdtSchema,recordSignature,crdtStoreBridge,index}.ts` |
| **§11 FTC 代理与晋级分** | `routes/FtcProxyRoutes.java`, `util/{FtcApiClient,AdvancementCalculator}.java` | `services/api.ts`, `services/ftcApi.ts`, `utils/analytics/advancement.ts`, `types/index.ts` |
| **§12 AI 路由与中继** | `routes/AiRoutes.java`, `routes/ai/{AiProfileRoutes,AiStreamAndProbeRoutes,AiThreadRoutes,AiVoiceRoutes,AiUrlGuard,AiSchemaBootstrap}.java`, `util/AiClient.java`, `util/ai/{AiProxyResolver,AiStreamSupport,AiVoiceRelaySession,AbstractVoiceWsRelay,GeminiLiveRelaySession,GeminiLiveInteractionsRelaySession,OpenAiRealtimeRelaySession,OpenAiProtocolAdapter,GeminiProtocolAdapter,AnthropicProtocolAdapter}.java`, `model/{AiProviderProfile,AiSettings,AiChatThread,AiChatSession}.java`, `dao/{AiProviderProfileDao,AiSettingsDao,AiChatThreadDao,AiChatSessionDao}.java` | `stores/ai.ts`, `stores/aiModules/{aiDockState,aiProfiles,aiThreads,aiStreaming}.ts`, `components/ai/{constants,personas,presets,protocolCatalog,keyMatcher,contextBuilder,useAiChatStream,teamMatcher,exportThread,turboAgent}.ts`, `components/ai/voice/{useAiVoiceSession,voiceCatalog,audioEngine}.ts`, `components/ai/workspace/AiContextRibbon.vue`, `components/ai/**/*.vue`, `types/index.ts` |
| **§13–§15 桌面/配置/DB** | `Main.java`, `SplashScreen.java`, `db/{AppConfig,JdbiConfig}.java`, `ui/{CustomTitleBar,WindowResizer}.java`, `Backend/src/main/resources/db/V*.sql` | `utils/desktopShell.ts` |
| **§16 路由/动效/存储/分析/Pit Hub** | — | `router/index.ts`, `i18n.ts`, `locales/{en,zh}.json`, `types/{playoff,pitBox}.ts`, `services/cadAssetStorage.ts`, `stores/{navigation,inbox,toast,playoff,pitBox}.ts`, `components/{playoff,pitbox}/*`, `components/common/{InboxWidget,LiquidMorphPopover,MotionCollapse}.vue`, `directives/liquidBloom.ts`, `composables/useLiquidMorph.ts`, `utils/{motion,viewTransition,liquidOrigin,liquidSeparation,identityStore,tournament,bragIndex,errorHelper,csvExport,pwaUpdater,offlineSync}.ts`, `utils/cad/{cadParseCore,cadThreeMfParser,cadParseWorker,cadWorkerRunner,cadModelLoader,cadKinematics,cadSceneOptimizer}.ts`, `utils/pitbox/{batteryEngine,nextMatchEngine}.ts`, `utils/analytics/{npOpr,rankings,predictCycleTime,audit,playoffBracketTemplates,playoffEngine,playoffWorker,playoffAsyncRunner}.ts` |
| **§17 Android 原生壳（M0–M6）与 BLE GATT Inbox** | `routes/BleInboxRoutes.java` (`desktop-ble-helper/**`, `shared/ble-gatt-inbox-vectors.json`) | `utils/androidBridge.ts`, `utils/pitbox/{pitAlarmPlanner,batteryNfcCodec,pitBoxHardware}.ts`, `services/scoutingSync/{androidNearField,bleGattInboxProtocol,webBluetoothInbox,adapters}.ts`, `services/{api,photoStorage}.ts`, `stores/nearby.ts`, `composables/{useIsMobile,useAppUpdater}.ts`, `components/common/{QrScannerModal,AppUpdateModal,AppUpdateReadyPill,AndroidNearFieldSheet,BleDropoffSheet}.vue`, `components/pitbox/BatteryManagerPanel.vue`, `views/DashboardView.vue`, `utils/{pwaUpdater,offlineSync,csvExport}.ts`, `stores/pitBox.ts`, `main.ts` |

- **测试目录、质量门禁与分工契约**：
  - **后端测试 (`Backend/src/test/java/com/bear27570/app/`)**：按模块对应 `db/`、`routes/`（含 `RouteTestSupport.java` 与 `*RoutesTest.java`）、`service/`、`ui/`、`util/`；JaCoCo 构建期门禁 `LINE COVEREDRATIO >= 0.76`（`Backend/pom.xml`）。
  - **前端单测与类型检查**：Vitest 单测位于 `frontend/src/__tests__/*.test.ts`（覆盖率门禁 `statements >= 77%`, `lines >= 77%`，`@vitest/coverage-v8`；纯同步内核单测已独立迁入 `Prometheus-sync`）。类型检查采用渐进式 `tsconfig.vitest.json`（保留对全部业务源码与非遗留/新增单测的严格校验，显式排除 25 个早期局部 Mock 历史测试文件以避免大面积重写无关旧用例）。
  - **端到端 E2E 测试 (`frontend/e2e/*.e2e.js`)**：基于 **Puppeteer + Node `assert`**（辅助工具在 `frontend/e2e/helpers/`；`ensureE2eBuildArtifacts()` 在单独运行 `test:e2e:qr` / `inbox` / `interactive` 时自动构建含 `VITE_ENABLE_E2E_BRIDGE=true` 的前端产物）。真实 WebRTC ICE / PeerConnection / MQTT Broker / JCEF 全链路集成由 Puppeteer E2E 兜底，单测专注状态机、安全不变量与协议分支。

---

> **全局鉴权与拦截规则（`ApiRoutes.java` / `JwtUtil.java`）**
> - **默认鉴权**：所有 `/api/*` 请求默认必须携带 `Authorization: Bearer <jwt_token>`；缺失、签名/Claim 无效、或 `scope === "webrtc:handshake"` 返回 `401 Unauthorized`（纯文本 `"Missing or invalid token"` / `"Invalid or expired token"` / `"User does not exist or database was reset; please log in again"`）。`OPTIONS` 预检请求直接放行。
> - **免鉴权白名单**：
>   - `GET /api/user/check`、`POST /api/user/verify-token`、`POST /api/user/register`、`POST /api/user/login`（过滤器按路径精确匹配放行）
>   - `GET /api/system/network-info`、`POST /api/system/open-firewall-cmd`、`GET /api/system/check-update`、`GET /api/system/update-status`、`POST /api/system/download-update`、`POST /api/system/apply-update`、`POST /api/system/open-external-url`、`GET /api/system/ble-inbox/events`、`GET /api/system/ble-inbox/status`、`POST /api/system/ble-inbox/ingest`（均免 JWT 鉴权；除 `network-info` 外均严格限制本机回环地址 `127.0.0.1`/`::1`，局域网远端调用返回 `403`）、`POST /api/system/log`、`POST /api/system/log-batch`（后两者仅 `!AppConfig.isProd()` 开发/测试环境开放，`PROD` 返回 `404`）
>   - `GET /api/events/{eventId}/pit/photos/{key}`（仅 `GET`，供原生 `<img>` 标签加载）
>   - `POST /api/test/cleanup`（鉴权过滤器无条件放行；仅在 `ENABLE_TEST_CLEANUP` 环境变量或 `-DENABLE_TEST_CLEANUP` JVM 属性 `trim()` 后忽略大小写等于 `"true"` 时注册路由，未开启时返回 `404`）
>   - `POST /api/test/shutdown`（仅在 `ENABLE_TEST_CLEANUP=true` 时注册路由并加入免鉴权白名单；未开启时无 Token 返回 `401`，携带有效 Token 返回 `404`）
>   - `WS /ws/signal/{room}`、`WS /ws/ai/voice`（位于 `/api/*` 过滤器之外；`/ws/ai/voice` 采用首帧 `start.token` JWT 鉴权，10 秒超时断开）
> - **JWT 签发与校验规范（`JwtUtil.java`）**：
>   - 签名算法：HMAC-SHA256（密钥持久化于 `jwt.secret`，缺失时生成 32 字节随机 Base64）。
>   - API Token Claims：`iss="ScoutingPro27"`、`scope="api:full"`、`userId`、`username`、TTL **7 天**（`7L * 24 * 3600 * 1000` ms）。`verifyTokenClaims` 显式拒绝 `scope="webrtc:handshake"`。
>   - WebRTC 握手票据 Claims：`iss="ScoutingPro27"`、`sub="WEBRTC_HANDSHAKE"`、`scope="webrtc:handshake"`、`userId`、`username`、`eventId`（规范化为赛事 UUID）、`pkHash = sha256Hex(ecdhPublicKey.trim().toLowerCase())`、TTL **180 秒**（`3 * 60 * 1000` ms）。
> - **确定性用户 ID 自愈头**：当旧 UUID Token 对应用户已在数据库中迁移为确定性 ID 时，全局过滤器与 `/api/user/verify-token` 自动按 `username`（`findRegisteredByUsername`）匹配并在响应头下发 `X-Refreshed-Token: <new_jwt_token>`。
> - **全局异常与错误响应映射**：
>   - `JsonSyntaxException` → `400` 纯文本 `"Invalid JSON body"`。
>   - `NullPointerException` → `500` JSON `{"error":"Internal server error: unexpected null pointer"}`。
>   - 未捕获 `Exception` → `500` JSON `{"error":"Internal server error"}`（若响应已提交且客户端断开则忽略）。
>   - **例外**：Javalin `HttpResponseException`（`400`/`401`/`403`/`404`/`409`）返回纯文本错误消息；`UserRoutes`（`/register`、`/login`、`/rename`、`/merge`）及 `/api/test/cleanup` 内部捕获 `Exception` 并返回纯文本 `500`（如 `"Internal Server Error"` / `"Internal Server Error: ..."` / `"Cleanup Failed: ..."`）。
>
> **前端 API 客户端约定（`frontend/src/services/api.ts` & `prometheus-sync/crdt/crdtApi`）**
> - **Base URL**：所有 HTTP 请求经由相对路径 `/api` 发起；自动从 `localStorage['scoutingpro-user']` 读取 `token` 写入 `Authorization: Bearer <token>`，超时默认 `8000ms`（超时抛出 `LocalApiTimeoutError`）。
> - **静态云端托管降级**：当 `window.location.hostname` 匹配 `github.io` / `pages.dev` / `vercel.app` / `netlify.app` / `gitlab.io`，或探测到 `404` HTML 响应时，切换至 `handleStaticHostFallback`（`/user/merge`、`/users/merge`、`/records`（`POST`/`PUT`）、`/pit-records`（`POST`/`PUT`）、`/pit/records`（`POST`/`PUT`）、`/pit/photos` 上传与 `/system/log*` 显式 reject 以避免伪造成功；其余读/登录接口返回零延迟合成响应）。
> - **透明续期**：`api.ts` 与 `crdtApi.ts` 均读取响应头 `x-refreshed-token`，若存在则原地更新 `localStorage['scoutingpro-user'].token`。
> - **401 自动登出豁免**：除 `/user/rename`、`/user/login`、`/webrtc/verify-ticket`、`/users/merge`、`/user/merge` 外，`api.ts` 与 `crdtApi.ts`（`GET/PUT /api/events/{eventId}/crdt-state`）收到 `401` 均清除 `localStorage['scoutingpro-user']` 并派发 `window` 事件 `'auth-unauthorized'` 触发登出。

---

## 1. 用户与鉴权模块 (`UserRoutes`)

> **用户查询与占位符语义（`UserDao.java`）**：`findRegisteredByUsername(username)` 执行 `LOWER(TRIM(username)) = LOWER(TRIM(:username)) AND password != '' AND password IS NOT NULL LIMIT 1`，即**大小写不敏感、自动 `trim()`、且忽略无密码占位符账号**。

### `GET /api/user/check`
- **说明**：检查已注册用户名是否已存在（免鉴权，忽略无密码占位符）。
- **Request**：
  ```ts
  interface CheckUserQuery {
    username: string; // Query 参数
  }
  ```
- **Response**：`{ exists: boolean }`
  - 错误码：`400` (`"username required"`)

### `POST /api/user/verify-token`
- **说明**：校验 JWT Token 有效性；若用户经历了确定性 ID 迁移则自动签发新 Token（免鉴权）。
- **Request**：`{ token: string }`
- **Response**：
  ```ts
  interface VerifyTokenResponse {
    valid: true;
    userId: string;
    username: string;
    token?: string; // 仅触发迁移自愈时返回（同时写入 X-Refreshed-Token 响应头）
  }
  ```
  - 错误码：`400` (`"token required"`), `401` (`"Invalid token signature"`), `404` (`"User not found"`)

### `POST /api/user/register`
- **说明**：注册新账号（BCrypt 加密密码），生成确定性 `userId`（基于 `username.trim()`）与 JWT Token（免鉴权）；若该确定性 `userId` 为无密码占位符且用户名为空、同名或由 `external-sync` 创建的 `"Host <6-char-prefix>"`，则直接认领激活该占位符。若 `users` 表中该确定性 `userId` 已被其他已设密（如曾改名）或不同用户名的占位符账号占用，自动回退生成随机非碰撞 UUID (`UUID.randomUUID()`)，绝不覆盖既有注册账号。
- **Request**：
  ```ts
  interface RegisterBody {
    username: string; // trim() 后 1..50 字符
    password: string; // 1..72 字符（必填非空；不执行 trim() 以保留用户原始密码字符）
  }
  ```
- **Response**：`AuthUserResponse` (`{ id: string; username: string; token: string }`)
  - 错误码：`400` (`"Invalid JSON body"` / `"username and password required"` / `"username or password too long"`), `409` (`"User already exists"`), `500` (`"Internal Server Error"`)
  - *注*：`types/index.ts` 中 `LoginRequest` 保留 `password?: string` 供静态云端托管（PWA）合成登录降级复用，后端在线接口强制要求非空。

### `POST /api/user/login`
- **说明**：用户名（`trim()` + 大小写不敏感）密码登录并签发 JWT Token（免鉴权）。
- **Request**：`{ username: string; password: string }`
- **Response**：`AuthUserResponse` (`{ id: string; username: string; token: string }`)
  - 错误码：`400` (`"Invalid JSON body"` / `"username and password required"`), `401` (`"Invalid credentials"`), `500` (`"Internal Server Error"`)

### `POST /api/user/rename`
- **说明**：修改当前登录用户的用户名及/或密码（`userId` 不可变；事务内锁 `DbUtil.RECORD_WRITE_LOCK` 级联更新 `scouting_records`、`scout_assignments`、`pit_scouting_records` 中的 `scout_name` 与 `updated_at`，并自增 `scouting_records` 和 `pit_scouting_records` 的 `version`；**同时调用 `CrdtProjectionService.syncUserRenameInCrdtSnapshots` 同步更新 `event_crdt_state` 快照中对应的 `scoutName` 与 `version` 并保持原 ECDSA 签名不变**，避免进页水合被旧快照回滚）。
- **Request**：
  ```ts
  interface RenameUserBody {
    newUsername?: string; // 留空则沿用原用户名；trim() 后 <= 50 字符
    oldPassword?: string; // 传 newPassword 且原账号有密码时必填
    newPassword?: string; // 传非空则 BCrypt(12) 重设密码（长度 <= 72 字符，防 BCrypt 72 字节静默截断）
  }
  ```
- **Response**：`AuthUserResponse` (`{ id: string; username: string; token: string }`)
  - 错误码：`400` (`"Invalid JSON body"` / `"newUsername too long"` / `"newPassword too long"`), `401` (`"Unauthorized"` / `"Incorrect old password"`), `404` (`"User not found"`), `409` (`"Username already taken"`), `500` (`"Internal Server Error: ..."`)
  - *前端兼容*：`api.ts` `UpdateProfileParams` 保留历史可选字段 `newId?: string`，后端忽略该字段。

### `POST /api/user/merge`（别名：`POST /api/users/merge`）
- **说明**：将当前登录账号（`sourceId`）的所有赛事归属、侦察记录、排班、标签、AI 会话等通过 `UserDeterministicIdMigrator.mergeUserInto` 原子级联迁移至目标已注册账号（`targetUsername`），**清空已变更 `scout_id` 比赛记录上绑定的旧 `author_pub_key`/`author_sig` 并同步更新 `event_crdt_state` 快照**（由前端水合自动补签），返回目标账号 Token。若 `target.id === sourceId`，校验密码后直接幂等返回目标账号与新 Token。
- **Request**：`{ targetUsername: string; targetPassword: string }`（后端仅对 `targetUsername` 执行 `trim()`，`targetPassword` 保留原始首尾空白字符以与 `/register`、`/login` 一致）
- **Response**：`AuthUserResponse` (`{ id: string; username: string; token: string }`)
  - 错误码：`400` (`"Invalid JSON body"` / `"targetUsername and targetPassword required"`), `401` (`"Unauthorized"` / `"Invalid target account password"`), `404` (`"Target user not found"`), `500` (`"Internal Server Error: ..."`)

---

## 2. 系统与网络模块 (`SystemRoutes` / `ApiRoutes`)

### `GET /api/system/network-info`
- **说明**：探测宿主机操作系统、活动局域网 IPv4（优先移动热点段 `192.168.137.*`/`192.168.43.*`/`172.20.10.*`）与全球单播 IPv6 (`2000::/3`，剥离 `%scope_id`)、当前端口、Windows 防火墙状态与扫码加入基础 URL（免鉴权）。
- **Request**：无
- **Response**：
  ```ts
  interface NetworkInfoResponse {
    os: 'windows' | 'macos' | 'linux' | 'unknown';
    isWindows: boolean;
    isMac: boolean;
    primaryIp: string;        // 无可用网卡时回退 "127.0.0.1"
    allIps: string[];
    primaryIpv6: string | null;
    allIpv6s: string[];
    port: number;
    firewallAllowed: boolean; // 非 Windows 恒为 true
    firewallCommand: string;
    macFirewallCommand: string;
    joinBaseUrl: string;
    joinBaseUrlIpv6?: string; // 仅当 primaryIpv6 非空时返回
    devLogEnabled: boolean;   // !AppConfig.isProd()：仅源码开发/测试环境为 true，正式打包 PROD 恒为 false
  }
  ```

### `POST /api/system/open-firewall-cmd`
- **说明**：在 Windows 主机触发 UAC 弹窗放行当前端口与 JCEF helper 防火墙规则（免 JWT 鉴权，但严格校验底层 socket `ctx.req().getRemoteAddr()` 为本机回环地址，忽略可伪造的 `X-Forwarded-For`，防止赛场公共 Wi-Fi 对端恶意触发主机 UAC 弹窗）。
- **Request**：无
- **Response**：
  ```ts
  interface OpenFirewallResponse {
    success: boolean; // success && allowed
    allowed: boolean;
    command: string;
    port: number;
    os: string;       // 注意：返回原始 System.getProperty("os.name").toLowerCase()（如 "windows 11"），非标准化 osType
  }
  ```
  - 错误码：`403` (`{ error: "Firewall configuration is restricted to local host loopback" }`)

### `GET /api/system/check-update`
- **说明**：桌面端应用内更新检测（免 JWT 鉴权，但严格校验底层 socket `ctx.req().getRemoteAddr()` 为本机回环地址，忽略 `X-Forwarded-For`）。采用**三入口元数据自动容灾**：① GitHub Releases REST API (`https://api.github.com/repos/Lucalmz/ScoutingPro27/releases/latest`) → ② 遇 `403`/`429`/`5xx`/离线时自动切换第一方 Cloudflare Pages 边缘接口 (`https://scoutingpro27.pages.dev/api/latest-release`，国内直连且无 GitHub API 匿名限流) → ③ 回退免限流 `github.com/Lucalmz/ScoutingPro27/releases/latest` `302` 重定向解析 Tag 并跨镜像拉取 `SHA256SUMS.txt` 匹配平台安装包；仅全部入口均失败时才返回 `rate_limited`/`offline`。复用 `AiProxyResolver` 自动探测本机 VPN/系统代理，内置 **10 分钟** 成功/无发布结果缓存（`?force=true` 强刷；`offline` 瞬态失败不缓存以便网络恢复后立即可重试）。当前版本解析优先级：`-Dscouting.app.version`（CI `jpackage` 注入 Tag 版本）→ JAR `MANIFEST.MF` `Implementation-Version` → `pom.properties` → 本地 `pom.xml` 顶层 `<version>` → `"0.0.0"`。SemVer 比较忽略前导 `v`/`+build`，同主版本正式版高于 prerelease，且忽略 `draft`/`prerelease`。
- **Request**：可选 Query `?force=true`
- **Response**：
  ```ts
  type AppUpdateStatus = 'update_available' | 'up_to_date' | 'no_releases' | 'rate_limited' | 'offline' | 'error';

  interface AppUpdateCheckResult {
    status: AppUpdateStatus;
    currentVersion: string;
    latestVersion: string | null;
    hasUpdate: boolean;
    os: string;                    // windows | macos | linux | unknown
    releaseName: string | null;
    releaseNotes: string | null;   // 截断至 <= 8,192 字符，前端经 markdown-it(html:false) + DOMPurify 渲染
    publishedAt: string | null;
    releaseUrl: string;            // 经 allowlist 校验，默认回退 GitHub releases/latest
    assetName: string | null;      // 按 OS 优先匹配 .msi/.dmg/.AppImage
    assetDownloadUrl: string | null;
    assetSizeBytes: number | null;
    sha256SumsUrl?: string | null; // Release 中 SHA256SUMS.txt 的经 allowlist 校验下载 URL
    checkedAt: number;
    cached: boolean;
    error: string | null;
  }
  ```
  - 错误码：`403` (`{ error: "Update check is restricted to local host loopback" }`)
  - *设计取舍*：检测到 `!hasUpdate` 时自动清理 `AppConfig.resolveUpdatesDir()` 中的过期安装包缓存（避免升级后残留大文件）。

### `GET /api/system/update-status`
- **说明**：查询桌面端后台静默下载与校验状态机（免 JWT 鉴权，严格限制本机回环地址，忽略 `X-Forwarded-For`）。
- **Request**：无
- **Response**：`200` `DesktopUpdateDownloadState`
  ```ts
  type DesktopUpdateDownloadPhase = 'idle' | 'downloading' | 'verifying' | 'ready' | 'installing' | 'error';

  interface DesktopUpdateDownloadState {
    phase: DesktopUpdateDownloadPhase;
    version: string | null;
    assetName: string | null;
    bytesDownloaded: number;
    totalBytes: number;            // 未知时为 -1
    percent: number;               // 0..100
    readyToInstall: boolean;
    sha256: string | null;
    source?: string | null;        // 当前下载或命中的源/镜像标识（如 github | gh-proxy.com | hk.gh-proxy.com | gh-proxy.org | v6.gh-proxy.com）
    errorCode: string | null;      // NO_UPDATE_ASSET | DISALLOWED_URL | SHA256_MISSING | SHA256_FETCH_FAILED | SHA256_MISMATCH | DOWNLOAD_FAILED | FILE_MISSING | INSTALL_LAUNCH_FAILED
    error: string | null;
  }
  ```
  - 错误码：`403` (`{ error: "Update status is restricted to local host loopback" }`)

### `POST /api/system/download-update`
- **说明**：启动桌面端安装包后台静默下载与 SHA-256 校验（免 JWT 鉴权，严格限制本机回环地址）。支持**五入口多镜像自动故障转移**（`github` 直连 → `gh-proxy.com` → `hk.gh-proxy.com` → `gh-proxy.org` → `v6.gh-proxy.com`），每跳 `3xx` 重定向均禁用自动跟随并严格核验 allowlist（仅官方 GitHub Releases 域名，或上述 4 个固定 HTTPS 镜像前缀精确包裹官方 `https://github.com/Lucalmz/ScoutingPro27/releases/...` URL，严禁双重代理或任意域名）。采用 fail-closed 策略：必须存在同 Release 的 `SHA256SUMS.txt`；若直连不可达而走第三方镜像拉取 `SHA256SUMS.txt`，还须第二镜像交叉核验哈希一致（分歧立即 fail-closed 返回 `SHA256_MISMATCH`）；某镜像超时/HTTP 错误/哈希不符时删除 `.part` 并无缝切换下一镜像。单包上限 `512 MiB`，`SHA256SUMS.txt` 上限 `256 KiB`；校验通过后落盘至 `<baseDataDir>/updates/<safeName>` 并写入 `<safeName>.sha256` sidecar。若同版本正在下载/校验/安装或已校验就绪则幂等返回当前状态。
- **Request**：可选 JSON `{ force?: boolean }`（空体默认 `force = false`）
- **Response**：`202`（`downloading` / `verifying`）或 `200`（其余状态）`DesktopUpdateDownloadState`
  - 错误码：`400` (`{ error: "Invalid JSON body" }`)、`403` (`{ error: "Update download is restricted to local host loopback" }`)

### `POST /api/system/apply-update`
- **说明**：应用已就绪的桌面端安装包并优雅重启升级（免 JWT 鉴权，严格限制本机回环地址）。调用升级助手前**强制执行 TOCTOU 复哈希校验**（文件缺失或哈希不符立即删除脏文件并 fail-closed 返回 `409`）。通过后启动脱离父进程句柄的静态参数化升级脚本（Windows `apply-update.ps1`：等待 PID 退出后显式双引号包裹 `$InstallerPath` 调 `msiexec /i "<path>" /passive /norestart` 并仅在退出码 `0`/`3010` 且存在 `ScoutingPro27.exe` 时重拉；macOS `apply-update.sh`：静默挂载 DMG 后备份替换可写 `.app` 并重开或回退 Finder 打开 DMG；Linux `apply-update.sh`：替换可写 `APPIMAGE` 并重开或回退 `xdg-open`），并在 HTTP `200` 返回 `250ms` 后触发优雅停机（GUI 模式下同步清理 JCEF/Swing/Javalin/H2 并受 6s watchdog 兜底）。
- **Request**：无（前端调用前先竞速等待 `window.__sp27FlushAndDisconnect()` 上限 `2500ms` 冲刷 CRDT 状态）
- **Response**：
  ```ts
  interface DesktopApplyUpdateResult {
    ok: boolean;
    restarting: boolean;
    version: string | null;
    assetName: string | null;
    strategy: string | null;       // windows_msi_passive | windows_exe | macos_dmg_replace | macos_dmg_open | linux_appimage_replace | linux_xdg_open | already_installing
    errorCode: string | null;
    error: string | null;
  }
  ```
  - 错误码：`403` (`{ error: "Update install is restricted to local host loopback" }`)、`409`（`UPDATE_NOT_READY` / `SHA256_MISMATCH` / `FILE_MISSING`）、`500`（`INSTALL_LAUNCH_FAILED`）

### `POST /api/system/open-external-url`
- **说明**：由桌面宿主通过系统默认浏览器打开 GitHub Releases 链接（免 JWT 鉴权，严格限制本机回环地址，防止 JCEF 主框架离开 `localhost` 或将回环接口滥用为任意 URL/协议启动器）。URL 必须为无 `userInfo` 的 `https://` 地址，且 Host 与路径严格限定于 `github.com/Lucalmz/ScoutingPro27/releases*`、`objects.githubusercontent.com` 或 `release-assets.githubusercontent.com`。
- **Request**：`{ url: string }`
- **Response**：`200` `{ success: true, url: string }`
  - 错误码：`400` (`{ error: "Invalid JSON body" }` / `{ error: "URL is not in the allowed GitHub Releases allowlist" }`)、`403` (`{ error: "External browser launch is restricted to local host loopback" }`)、`500` (`{ success: false, url: string, error: "Failed to open system browser" }`)

### `GET /api/system/ble-inbox/events` · `GET /api/system/ble-inbox/status` · `POST /api/system/ble-inbox/ingest`
- **说明**：供桌面端轻量 BLE Helper（`desktop-ble-helper/`）转发免配对 **BLE GATT Inbox v1** 数据包入库（免 JWT 鉴权，严格限制底层 socket `getRemoteAddr()` 为本机回环地址，忽略 `X-Forwarded-For`；详细协议与加密见 `§17.9`）。
- **`GET /api/system/ble-inbox/events`**：返回 `{ events: [{ id, name, inviteCode, hostId, roomHashPrefix }] }`（`roomHashPrefix = sha256Hex(inviteCode.trim().toUpperCase() + "-scoutingpro27").slice(0, 16)`）。
- **`GET /api/system/ble-inbox/status`**：返回 `{ enabled: true, serviceUuid: "27570001-2727-4e46-9b27-53503237424c", recentReceipts: [...] }`（保留最近 `20` 条收包回执）。
- **`POST /api/system/ble-inbox/ingest`**：上限 `512 KiB`（超限返回 `413`）；按 `packetId` 幂等去重（1024 条 / 15min）；强制校验 `syncPackage.format === "SCOUTING_PRO_27_SYNC"` 与 `version === 1`；每条比赛记录以 `callerUserId = ""` 强制执行 `EcdsaRecordVerifier.verifyNonHostPeerRecordAuthorization`（绝不允许未签名或篡改记录绕过）；可选 `crdtSnapshot` 仅以 **`isHost = false`** 调用 `CrdtProjectionService.saveAndProject`，且仅当本包内存在通过 ECDSA 验签的 `record.scoutId === pkg.sender.userId` 时才传入该 `callerUserId`（否则降级为 `""`，阻止借未签名 `sender.userId` 冒充他人覆写/删除标签、pit 记录或无签名行）。

### `POST /api/system/log`
- **说明**：仅 `!AppConfig.isProd()` 开放（免 JWT 鉴权）；将远端客户端文本日志以单行 `[ISO_LOCAL_DATE_TIME] [RemoteClient-<ip>] <escapedBody>` 格式追加写入主机 `<logDir>/scoutingpro_*.log`（单次请求上限 `16,384` 字符，且自动将 `\r\n`/`\r`/`\n` 转义为字面量 `\n` 防止日志伪造与大包刷盘 DoS）。正式打包发行版（`PROD`）直接返回 `404`。
- **Request**：`Body: string`（纯文本，`<= 16,384` 字符）
- **Response**：`200` `{ success: true }`
  - 错误码：`400` (`{ error: "Log payload exceeds 16 KB limit" }`)、`404`（`PROD` 构建禁用：`{ error: "Remote log upload is disabled in production builds" }`）

### `POST /api/system/log-batch`
- **说明**：仅 `!AppConfig.isProd()` 开放（免 JWT 鉴权），供 Host 开发调试宿主代理上传移动端 PWA 批量诊断日志；每条非空记录按 `[ISO_LOCAL_DATE_TIME] [MobilePWA-<source>] <escapedLine>` 追加写入 `<logDir>/scoutingpro_*.log`（换行转义为 `\n`，`source` 剥离 `[`/`]`/换行并截断至 `64` 字符、缺省回退客户端 IP/`"client"`；单条超 `4,096` 字符截断并追加 `"...(truncated)"`）。正式打包发行版（`PROD`）直接返回 `404`。
- **Request**：`{ source?: string; entries: string[] }`（整包 JSON `<= 65,536` 字符，`entries.length <= 100`）
- **Response**：`200` `{ success: true, written: number }`（空请求体返回 `{ success: true, written: 0 }`）
  - 错误码：`400`（`{ error: "Log batch payload exceeds 64 KB limit" }` / `"Invalid JSON body"` / `"entries array is required"` / `"Log batch exceeds max entries limit"`）、`404`（`PROD` 构建禁用：`{ error: "Remote log upload is disabled in production builds" }`）

### `POST /api/test/cleanup`（仅 `ENABLE_TEST_CLEANUP=true`）
- **说明**：按用户名数组级联删除其主持的 `events`（依赖 DB `ON DELETE CASCADE`）与 `users` 记录（免鉴权；未开启时返回 `404`）。
- **Request**：`Body: string[]`
- **Response**：`200 ("Cleanup OK")` / `500 ("Cleanup Failed: <msg>")` / `404`（未开启时）

### `POST /api/test/shutdown`（仅 `ENABLE_TEST_CLEANUP=true`）
- **说明**：延迟 100ms 触发后端优雅停机（开启时免鉴权；未开启时无 Token 返回 `401`，携带有效 Token 返回 `404`）。
- **Request**：无
- **Response**：`200` `{ status: "shutting_down" }` / `401` / `404`

---

## 3. 信令、WebRTC 安全票据与 P2P 同步协议 (`SignalingRoutes` / `WebRtcRoutes` / `prometheus-sync`)

### `WS /ws/signal/{room}`
- **说明**：离线局域网 WebSocket 信令中继房间；收到文本帧后原样广播给同 `{room}` 内除发送方外的所有在线对端。
- **Request / Response**：Path `{ room: string }`（赛事邀请码，**非** UUID），文本帧为 JSON 序列化的签名信令信封。

### `POST /api/webrtc/handshake-ticket`
- **说明**：赛事成员获取绑定自身 `userId`、`eventId`（UUID）与 `ecdhPublicKey` SHA-256 指纹的短期 WebRTC 握手票据。
- **Request**：`{ eventId: string /* UUID 或 inviteCode */; ecdhPublicKey: string }`
- **Response**：`{ ticket: string; expiresIn: number /* 180 秒 */ }`
  - 错误码：`400` (`"Invalid JSON body"` / `"eventId and ecdhPublicKey are required"`), `403` (`"User is not a member of this event"`), `404` (`"User not found"` / `"Event not found"`)

### `POST /api/webrtc/verify-ticket`
- **说明**：校验对端 WebRTC 握手票据签名、赛事归属及 `ecdhPublicKey` 指纹是否匹配。
- **Request**：`{ ticket: string; eventId: string /* UUID 或 inviteCode */; ecdhPublicKey: string }`
- **Response**：
  - 校验通过或票据无效/过期/指纹不匹配时均返回 **HTTP `200`**：
    ```ts
    type VerifyTicketResponse =
      | { valid: true; userId: string; username: string; eventId: string }
      | { valid: false; error: string };
    ```
  - 其他错误码（其中 `403`/`404` 返回 JSON `{ valid: false, error }`）：`400` (`"Invalid JSON body"` / `"ticket, eventId, and ecdhPublicKey are required"`), `401` (`"Missing or invalid token"`), `403` (`{ valid: false, error: "Caller is not a member of this event" }`), `404` (`{ valid: false, error: "Event not found" | "User not found" }`)

### WebRTC 混合信令、主备选举与 P2P DataChannel 协议（`prometheus-sync/{sync,webrtc}/*`, `frontend/src/services/scoutingSync/*`）
1. **双栈信令信道（`signaling.ts` & `SyncNamespaceConfig`）**：
   - **命名空间与 Topic 派生**：所有 Topic 前缀、PBKDF2/HKDF Salt、DataChannel 标签与持久化存储键均收口至 `prometheus-sync/sync/namespaceConfig`（`SyncNamespaceConfig`，默认 `scoutingpro27` 保持 100% 线协议与本地存储兼容）：`roomHash = sha256Hex(room + topicHashSuffix)`，信令 Topic 为 `${topicPrefix}/${roomHash}`，保留信标 Topic 为 `${topic}/epoch-beacon`（MQTT `retain: true, qos: 1`）。
   - **内置公网 MQTT Failover 与 Native LAN WS 退避自愈**：`emqx` (`wss://broker.emqx.io:8084/mqtt`) → `hivemq` (`wss://broker.hivemq.com:8884/mqtt`) → `mosquitto` (`wss://test.mosquitto.org:8081/mqtt`)；支持 `localStorage[storageKeys.customBroker]`（默认 `'sp27-custom-broker'`）或 `'lan'`（原生 WS `/ws/signal/{room}`）。MQTT 模式下自动挂载伴随局域网 WS 桥（`/ws/signal/{room}`）实现双发与 180ms SUBACK 兜底。Native LAN WS 断开后无论当次重连是否曾成功 `open`，均以封顶指数退避（`min(10s, 1s * 2^attempt)`）持续重连；未显式配置 `customBroker` 时，若 LAN WS 首次建连失败、重连在 `open` 前关闭，或卡在 `CONNECTING` 超过 `2500ms`（蜂窝网黑洞私网 IP），自动挂载内置公网 MQTT 兜底并与 LAN WS 同步双发（由 `NonceLruCache` 去重），待 LAN WS 恢复且兜底 MQTT 尚未连通时自动关闭未连通 MQTT 客户端。
   - **安全信封与硬隔离**：每条信令自动注入 `sender` (`clientId`)、`timestamp`、`nonce` 与基于房间派生的 HMAC-SHA256 `signature`；接收端通过 `NonceLruCache(5000, ±15min)` 防重放并拦截 `SyncHostAdapters.webrtc.blockedSignalingTypes`（Scouting 默认注入 25 种业务/开发日志消息禁止走信令）。
   - **信令白名单 (`ALLOWED_SIGNAL_TYPES`)**：`offer`, `answer`, `candidate`, `host_hello`, `client_hello`, `host_probe`, `host_heartbeat`, `host_takeover`, `HOST_LEAVING`, `key_exchange`, `sas_challenge`, `sas_verified`, `sas_rejected`, `sas_retry`, `host_discovery`, `epoch_witness`, `epoch_superseded`（另允许含 `offer`/`answer`/`candidate`/`encrypted` 载荷的帧）。
   - **保留任期信标 (`EpochBeaconPayload`)**：`{ type: 'epoch_beacon', inviteCode, hostEpoch, hostSessionId, hostDeviceId, hostUserId, authoritativeEventId, eventName, extra?, publishedAt, sender, signature?, hostSigningPubKey?, hostKeyFingerprint?, hostSignature? }`（绕过 15 分钟 Nonce 过期，校验房间 HMAC；**只要携带 `hostSigningPubKey`、`hostKeyFingerprint` 或 `hostSignature` 任一字段，强制要求同时具备 `hostSigningPubKey` 与 `hostSignature`**，并核对指纹一致性与 ECDSA 签名有效性，失败硬丢弃，杜绝去签绕过 QR `&hp=` 钉扎）。
2. **主备选举、Ports & Adapters、抗劫持与 Epoch Fencing（`hostElection.ts` / `epochStore.ts` / `roomDiscovery.ts` / `SyncHostAdapters`，`prometheus-sync@^0.3.1`）**：
   - **控制面抗劫持与指纹钉扎 (`v0.3.1`)**：Host 在 `epoch_beacon`、`host_hello`、周期与发现/探测/决胜即时 `host_heartbeat`、`host_takeover`、`epoch_superseded` 上附加基于 `SyncDeviceIdentity` 的 ECDSA P-256 签名与 `hostKeyFingerprint`（SHA-256 前 16 位小写 hex），且 `epoch_witness` 透传活跃 Host 指纹；`hostElection` 拒绝异源 `hostUserId` / 冲突 `authoritativeEventId` 对活跃权威 Host 的抢占降级，**Host 与 Client 双端**均对未验签同主控制帧施加单步跳变上限 `MAX_UNVERIFIED_EPOCH_JUMP = 1000`（防止偷窥邀请码的攻击者一包 `1e9` 封顶踢人 DoS）。**任何权威活跃 Host（桌面端或手机端）**在生成二维码 URL 时均附带自身 `&hp=<16-hex>`（非 Host 的手机侦察员与备用 Host 仍仅透传已学到的 Host 见证指纹，否则省略）；`discoverRoomWitness` 接受 `expectedHostKeyFingerprint` 并返回 `signalingReachable`、`beaconOnly`、`hostSignatureVerified`、`hostKeyFingerprint`、`hostKeyMatchesPin`：内部完整透传 `_hostSignatureVerified` 与无 WebCrypto HTTP 局域网下的 `_hostAuthorityFieldsPresent` 标记；在携带 `expectedHostKeyFingerprint` 时，**仅当经认证的 Host 帧匹配指纹后才写入本地 witness 缓存**，若收到房间声明或密钥冲突而零认证匹配则 fail-closed 返回 `hostKeyMatchesPin: false` 且清空 `authoritativeEventId: ''`（彻底阻断未验签 `epoch_witness` 省略指纹伪造或去签绕过）。
   - `useScoutingSyncBindings.ts` 业务层权威护盾：`onWitnessDiscovered` 与 `onRoomMetadataReceived` 在本机已持有非占位权威赛事 UUID 时拒绝异源 `authoritativeEventId` 或 `hostUserId` 的覆盖/迁移。
   - `prometheus-sync/{sync,webrtc,crdt,clock}` 通过 `prometheus-sync/sync/adapters`（`SyncHostAdapters`）与外部业务解耦：身份票据（`getIdentity` / `getHandshakeTicket` / `verifyTicket` / `verifyToken` / `authenticateCredentials`）、平台能力（`isMobileDevice` / `isStaticCloudHost` / `getNetworkInfo` / `registerBeforeLogoutHook`）、设备信任（`getOrCreateDeviceIdentity` / `evaluatePeerKeyTrust` / `savePeerTrustRecord`）、CRDT 快照传输（`fetchSnapshot` / `pushSnapshot`）、自定义 DataChannel 消息插件（`WebRtcCustomMessageHandler`）、静默日志消息类型白名单（`webrtc.silentLogMessageTypes`，Scouting 默认注入 `['DEV_LOG_BATCH', 'DEV_LOG_ACK']`）以及 Host 入站授权守卫（`webrtc.isInboundMessageAuthorized`，Scouting 默认在 `isHostMode` 下拦截非 Host 对端发送的 `CUSTOM_FIELD_UPDATE`/`ASSIGNMENT_UPDATE`，并在 `useScoutingSyncBindings` 回调入口双检）均由宿主应用在启动期注入（Scouting 业务侧在 `main.ts` 调用 `installScoutingSyncRuntime()`）。
   - **Host 权限三层严格边界与本地库解耦（仅桌面端 + Android 原生壳可作 Host；PWA 严禁）**：仅桌面应用（Java/H2，`isDesktopHost()`）与 Android 原生壳（Room SQLite WAL `sp27_host.db` + 私有磁盘照片库，`isAndroidShell()`）可作为 P2P Host（统一由 `canActAsHost()` 控制：`isDesktopHost() || isAndroidShell()`）。手机浏览器与云端 PWA **严禁**创建赛事、导入 `.event`、进入 Standby Host、接管 Host、嵌入自身 `&hp=` 或执行 Host-only Turbo 工具（`adapters.ts` 向 `prometheus-sync` 注入 `platform.isMobileDevice: () => !canActAsHost()`，`useScoutingSyncBindings.ts` 注入 `canActAsHost: () => canActAsHost()`）。同时保持 `isStaticCloudHost()` 语义不变（Android 未配对 LAN Host 时仍为 `true`），新增 `hasAndroidLocalHostDb()` 与 `hasLocalHostStorage()`（`!isStaticCloudHost() || hasAndroidLocalHostDb()`）区分本地 SQLite WAL 主机存储与远端/PWA 无库客户端；CRDT 持久化在 `hasAndroidLocalHostDb() && !isPlaceholderEventId(eid)` 时显式传 `enableHttp: true` 以解锁 Room 快照水合与刷盘。启动时先进入 `1500ms` `host_probe` + `host_discovery` 探测窗口；无人应答则按 `priorMax` / 跨设备升任递增 `hostEpoch` 并发布 `host_hello` + `epoch_beacon`。
   - **确定性权威比较器 (`compareHostAuthority`)**：先比 `hostEpoch`（大者胜），平局比 `sessionId` 字典序（小者先占胜），再比 `deviceId` 字典序（小者胜）。落败方收到 `epoch_superseded` 或更高权威心跳后立即降级为 Standby/Client。
   - **优雅退场 (`HOST_LEAVING`)**：Host 调用 `disconnect()` 时广播 `{ type: 'HOST_LEAVING', hostSessionId, deviceId }` 并关闭所有 `clients`/`stagedClients` 连接；Client 收到后立即 `hardResetChannels()`、置状态为 `offline` 并触发 `onActiveHostLeft`。
3. **ECDH + SAS 信任门禁（`sasManager.ts` / `hostTrustVerifier.ts` / `clientTrustHelper.ts`）**：
   - 首连执行可选 ECDH 密钥交换并可选校验证书票据；纯 HTTP LAN 非安全上下文客户端因禁用 `crypto.subtle` 会发送由 SHA-256 拼接的确定性降级公钥（非合法 P-256 曲线点），Host 侧将 WebCrypto ECDH 派生（失败时清空旧共享密钥以防加密发送不可解密的 Answer）与基于纯 JS SHA-256 的 SAS 指纹计算解耦，保证双端 SAS 一致并正常进入 TOFU/SAS 校验；未在 `localStorage['scoutingpro_verified_sas_<inviteCode>_<pubHex>']` 或 IndexedDB 信任库记录的对端进入 `PENDING_VERIFICATION` 状态，所有入站/出站业务帧入队门禁，直至双方用户 `confirmSas` 放行或 `rejectSas` 立即断开。
4. **虚拟 DataChannel、自愈、ICE 优先级保留与心跳韧性（`virtualDataChannel.ts` / `selfHealing.ts` / `iceCandidateOptimizer.ts` / `clientHeartbeat.ts`）**：
   - 原生 UDP 打洞超时时，通过 `SignalingChannel` 传输 ECDH AES-256-GCM 密文 `{ encrypted, clientSessionId }`（内层接受 `{ vdc: 'open' | 'data', sessionId, payload? }`）；原生通道恢复后支持 `startDrain(5000, 1000)` 无感热切回。
   - `selfHealing.ts`：网络 `online` 与页面 `visible` 恢复时受 `THROTTLE_MS = 1200`、`RESUME_DEBOUNCE_MS = 500` 及 `connecting < 15000ms` 保护；Host 侧 `handleOnline` 保留 `connected`/`waiting`/`connecting` 态，`handleResume` 保留除 `offline`/`long_offline` 外的全部状态，严禁拆房重连。
   - `iceCandidateOptimizer.ts`：接收端（`clientSession.ts` / `hostSession.ts`）处理远端候选时必须传入 `{ preserveRemoteSrflxTier: true }`，保留发送端显式标注的代理出口降权（IPv4 `typePref = 80`，IPv6 `115`/`95`）与国内直连提权（IPv4 `95`，IPv6 `126`/`105`），同时继续清洗 TUN 虚拟 `raddr` 与 `network-cost <= 50`；`synthesizeSymmetricNatPortCandidates` 对 `incomingTypePref <= 80` 的降权代理出口候选将预测端口上限压制在 `< 80`（`Math.max(20, incomingTypePref - 2) = 78`），避免预测端口反超代理出口基准或国内直连候选；`classifyCandidatePair` 将非 TUN 私有 IPv4 的 `host`/`prflx` 互连归类为 `lan_p2p`，避免局域网直连触发多余静默升级探测。
   - `clientHeartbeat.ts` & `clientSession.ts`：原生通道单次 `PING` 超时按已观测 RTT 自适应缩放（`clamp(round(rttMs * 4 + 1200), 1800, 4500)` ms）；`handlePong` 即使在 `PING` 已超时出表后仍更新 `lastPongReceivedAt`、重置连续丢包计数并恢复 `degraded -> connected`；突发大数据发送期间若 `bufferedAmount` 或发送队列长度存在前向排空进展（`madeDrainProgress`），将连续未回包计数封顶于 `HEARTBEAT_DEGRADE_MISSES (2)`，防止误触发 `heartbeat_timeout (8)` 重建，而对完全僵死零进展的 SCTP 仍如期触发重建；当 `SignalingChannel.isUsingMqttFallbackOnly()` 为 `true`（LAN 不可达且正使用公网 MQTT 兜底）时跳过局域网 HTTP 握手票据请求以消除超时等待与 `Failed to fetch` 告警。
   - `useSyncRoomRuntime.ts` / `useScoutingSyncBindings.ts`（`views/useEventWebRtcBridge.ts` 薄门面，瞬时降级/拥塞恢复门控）：通用房间运行时 `useSyncRoomRuntime` 与 Scouting Pinia 绑定层 `useScoutingSyncBindings` 上下分层；`onPeerDataChannelOpen('host')` 在时钟校准窗口结束延迟触发时若本轮已刚同步且仍处于 `connected` 态则不重置 `hostChannelNeedsFullSync = true`，防止把随后同通道瞬时 `degraded`/`unstable -> connected` 恢复误判为需全量重同步；Client/Standby 收到 `degraded` 时仅保守调用 `setCrdtTransportActive(eventId, false)`，保留 `openCrdtPeers` 与 `hostChannelNeedsFullSync`；同一 `'host'` DataChannel 保持打开（`openCrdtPeers.has('host') && !hostChannelNeedsFullSync`）且由 `degraded`/`unstable` 恢复至 `connected` 时，仅恢复 `setCrdtTransportActive(eventId, true)`、更新本地 CRDT 投影状态（`degraded -> connected` 时调用 `syncRecordsFromCrdt`）并刷新离线 Pit/照片队列，不重复触发 `REQUEST_SYNC` 与 `triggerFullSyncWithPeer('host')`；仅在真实 `onPeerDataChannelClose('host')` 或 `offline`/`long_offline` 后重连才重置 `hostChannelNeedsFullSync = true` 并执行全量重同步。
5. **DataChannel 协议分层、双车道优先级与 CRDT 分片（`prometheus-sync/sync/protocol` + `types/index.ts` `WebRtcMessage`）**：
   - 底层协议（`SyncControlMessage`、`SyncSessionControlMessage`、`WebRtcDirectMessage`、`WebRtcEventMetadata<TMeta>`、`SyncCustomMessage`、`SyncWireMessage<TCustom>`）定义在 `prometheus-sync/sync/protocol`；Scouting 业务消息（`ScoutingBusinessMessage`）保留在 `types/index.ts` 并组合成 `WebRtcMessage`。
   - `DataChannelSender` 与 `messageDispatcher.ts`：单帧上限 `MAX_PAYLOAD_SIZE = 64 KiB`、背压超时 `5000ms`；维护 `highQueue`/`queue` 双车道 FIFO 队列，将 `PING`/`PONG`/`CLOCK_SYNC_REQ`/`CLOCK_SYNC_RES`/`FORCE_CLOCK_RESYNC` 路由至 `high` 优先级抢占大块业务分片；小控制帧（`<= 4096B`）放宽控制面背压上限至 `64 KiB`（`BUFFER_HIGH_WATERMARK * 2`），其余帧沿用 `32 KiB / 16 KiB` 水位线并在 `while (needsWait())` 循环中复检缓冲与中止状态；派发层通过 `sender.isAborted() || sender.getChannel() !== dc` 校验通道实例一致性。
   - CRDT 分片与同步超时（`crdtChunker.ts` / `webrtcCrdtSynchronizer.ts`）：`CRDT_MAX_FRAME_BYTES = 16 KiB`、`CRDT_CHUNK_DATA_CHARS = 12 KiB`（按 UTF-8 字节安全切分且不拆断代理对，确保慢速 VPN 下控制帧可平滑插队）；`createWebRtcCrdtSynchronizerHub` 默认请求超时 `requestTimeoutSeconds = 12`（12 秒）。
   - 同步与记录：`REQUEST_SYNC`、`SYNC_DATA`、`ACK_SYNC`（含 `stampedRecords`、`rejectedRecordIds`）、`CRDT_SYNC_MSG`、`CRDT_SYNC_CHUNK`
   - 时钟校准：`CLOCK_SYNC_REQ`、`CLOCK_SYNC_RES`、`FORCE_CLOCK_RESYNC`、`PING`、`PONG`
   - 照片分片：`PIT_PHOTO_UPLOAD`、`PIT_PHOTO_CHUNK`（接收端上限 `totalChunks <= 500`、5 分钟分片超时清理、`MAX_PHOTO_CHUNK_TRANSFERS = 64` 且按 `${senderId}::${transferId}` 隔离分片缓冲；Host 端统一强制绑定 `ctx.getCurrentEventId()` 防止跨赛事写文件；**桌面 Host** 经 `POST /api/events/{id}/pit/photos` 落盘，**Android Host** 经 `hostDb.request` 写入应用私有目录 `filesDir/pit_photos/` 并登记 Room `host_pit_photos` 后回传 `PIT_PHOTO_ACK { success: true }`（无桥接的单测 Android 壳回退 `ScoutingPro_MobileMedia` IndexedDB，非 Host PWA/手机浏览器拒绝落盘）；手机端客户端 `flushOfflinePhotos` 在 `isUsingMqttFallbackOnly() === true` 或本批次首次 HTTP 遇网络/超时错误时短路直走 WebRTC 分片，避免蜂窝网下 `N × 8s` 串行超时；通过 `scoutingPhotoChannelPlugin` 注册于 `services/scoutingSync/photoChannelPlugin.ts`）、`PIT_PHOTO_ACK`
   - **WebRTC `CRDT_SYNC_MSG` 入站表级权限净化（`recordSignature.ts#sanitizeIncomingCrdtSyncBody`）**：除 `member_identities` 与 `scouting_records` 外，Host 模式下对非 Host 对端（`boundSenderUserId !== eventHostId`）额外拦截只读配置表（`custom_fields`、`schedules`、`assignments`）、跨赛事 `eventId` 行、越权软删他人 `pit_records` 及违反创建者/字符/`isPreset`/单队 15 标签上限的 `team_tags` 变更，防止恶意或脏缓存客户端借 Host JWT 洗白落库。
   - 赛程/Pit/标签/自定义字段：`REQUEST_SCHEDULE_SYNC`、`SCHEDULE_FULL_SYNC`、`SCHEDULE_BATCH_SYNC`、`ASSIGNMENT_UPDATE`、`PIT_SCOUT_UPDATE`、`PIT_SCOUT_FULL_SYNC`、`PIT_SCOUT_BATCH_SYNC`、`PIT_SCOUT_ACK`、`REQUEST_PIT_SYNC`、`OFFICIAL_ROSTER_SYNC`、`TEAM_TAGS_UPDATE`、`REQUEST_TAGS_SYNC`、`TAGS_FULL_SYNC`、`CUSTOM_FIELDS_FULL_SYNC`、`CUSTOM_FIELD_UPDATE`、`REQUEST_CUSTOM_FIELDS_SYNC`
   - 身份/会话/消息：`EVENT_METADATA`、`IDENTITY_MIGRATION`、`ACK_MIGRATION`、`SESSION_CONFLICT`、`TAKEOVER_REQUEST`、`TAKEOVER_PROMPT`、`TAKEOVER_DECISION`、`SESSION_KICKED`、`TAKEOVER_SUCCESS`、`MERGE_ACCOUNT_REQUEST`、`MERGE_ACCOUNT_RESPONSE`、`DIRECT_MESSAGE`
   - 仅开发期移动 PWA 日志回传（无 UI 入口）：`DEV_LOG_CONFIG`、`DEV_LOG_BATCH`、`DEV_LOG_ACK`（注册于 `services/scoutingSync/devLogChannelPlugin.ts`，已列入 `SCOUTING_BLOCKED_SIGNALING_TYPES` 禁止走外部 MQTT 信令，且 `DEV_LOG_BATCH`/`DEV_LOG_ACK` 列入 `SCOUTING_SILENT_LOG_MESSAGE_TYPES` 并由 `devLogClient.ts` 自过滤传输噪音，防止“采集→发送→打印→再采集”的 250ms 自激放大循环）。
     - **安全边界与构建期剥离取舍**：正式安装包构建（`.github/workflows/build-installer.yml`）与线上 GitHub Pages PWA 构建（`.github/workflows/deploy-pwa.yml`）均注入 `VITE_DISABLE_HOST_DEV_LOG=true`，在编译阶段通过 dead-code elimination 彻底剥离 `services/devLogHost.ts`（Host 指令下发与 `/api/system/log-batch` 上报逻辑），且打包后端 `AppConfig.isProd() === true` 使 `/api/system/network-info` 返回 `devLogEnabled: false`、`/api/system/log*` 返回 `404`。线上共享 PWA 仅保留零界面、默认完全休眠的被动受控客户端 `services/devLogClient.ts`（不拦截 `console`、不写入 IndexedDB、不激活 `prometheus-sync` 诊断）：仅当当前连接的桌面 Host 处于本地源码开发态且后端确认 `devLogEnabled === true` 时，Host 在收到对端 `REQUEST_SYNC` 后定向下发 `DEV_LOG_CONFIG { enabled: true, hostSessionId, leaseTtlMs: 900_000 }`，客户端方写入带 15 分钟 TTL（上限 60 分钟）的 `sp27_dev_log_lease`、捕获控制台日志（支持 `%c` 样式剥离）并经停等确认协议（单批 `<= 20` 条且 `<= 4 KiB`）回传至主机 `log/scoutingpro_*.log`；若带租约的客户端重连至未下发开启指令的正式版/非开发 Host 超过 `8000ms`（`NON_DEV_HOST_REVOKE_MS`），或收到 `DEV_LOG_CONFIG { enabled: false }`，立即自动撤销租约并清空 IndexedDB 与诊断捕获。


### WebRTC Signaling Envelope & DataChannel `WebRtcMessage` Union

```ts
// 1. Signaling Envelope (`prometheus-sync/webrtc/signaling`, `prometheus-sync/utils/crypto`)
// HMAC-SHA256 key derived via PBKDF2(inviteCode, salt="scoutingpro27", 100_000 iters).
// Signature = hex(HMAC-SHA256(key, JSON.stringify(canonicalObjExcludingSignatureSortedByTopLevelKeys))).
export interface SignedSignalEnvelope {
  type?:
    | 'offer' | 'answer' | 'candidate'
    | 'host_hello' | 'client_hello' | 'host_probe' | 'host_heartbeat' | 'host_takeover'
    | 'HOST_LEAVING' | 'key_exchange'
    | 'sas_challenge' | 'sas_verified' | 'sas_rejected' | 'sas_retry'
    | 'host_discovery' | 'epoch_witness' | 'epoch_superseded'
    | 'epoch_beacon';
  sender: string;       // SignalingChannel.clientId (`sp27-<ts>-<rand>`)
  target?: string;      // Optional recipient clientId
  timestamp?: number;   // Epoch ms; checked against ±15 min NonceLruCache(5000) window (retained epoch_beacon omits both timestamp and nonce, using publishedAt)
  nonce?: string;       // Random hex nonce (retained epoch_beacon omits both timestamp and nonce, using publishedAt)
  signature?: string;   // Hex HMAC-SHA256; mandatory in production
  // Common signal payload fields (offer/answer/candidate/encrypted/hostSessionId/deviceId/hostEpoch/ecdhPublicKey/etc.)
  [key: string]: unknown;
}

export interface EpochBeaconPayload {
  type: 'epoch_beacon';
  inviteCode: string;
  hostEpoch: number;
  hostSessionId: string;
  hostDeviceId: string;
  hostUserId: string;
  authoritativeEventId: string;
  eventName: string;
  ftcYear?: number;
  ftcEventCode?: string;
  publishedAt: number;
  sender: string;
  signature?: string;
}

// 2. DataChannel `WebRtcMessage` Discriminated Union (`frontend/src/types/index.ts:209-609`)
export type WebRtcMessage =
  // Records & Sync
  | { type: 'REQUEST_SYNC'; lastSyncTime: string; sinceVersion?: number; authCode?: string; senderUserId?: string; senderUserName?: string; token?: string; hostSessionId?: string }
  | { type: 'SYNC_DATA'; records: ScoutingRecord[]; authCode?: string; senderUserId?: string; senderUserName?: string; token?: string; hostSessionId?: string }
  | { type: 'ACK_SYNC'; recordIds: string[]; stampedRecords?: ScoutingRecord[]; rejectedRecordIds?: string[]; authCode?: string; hostSessionId?: string }
  // CRDT Sync
  | { type: 'CRDT_SYNC_MSG'; eventId: string; fromClientId: string; toClientId?: string; requestId?: string | null; message: number; body: unknown; authCode?: string }
  | { type: 'CRDT_SYNC_CHUNK'; eventId: string; transferId: string; chunkIndex: number; totalChunks: number; chunkData: string; authCode?: string }
  // Clock & Keepalive
  | { type: 'CLOCK_SYNC_REQ'; reqId: string; clientMonoM1: number; authCode?: string }
  | { type: 'CLOCK_SYNC_RES'; reqId: string; clientMonoM1: number; hostNow: number; hostEpoch: number; authCode?: string }
  | { type: 'FORCE_CLOCK_RESYNC'; reason?: string; hostNow?: number; hostEpoch?: number; authCode?: string }
  | { type: 'PING'; timestamp: number; authCode?: string }
  | { type: 'PONG'; timestamp: number; authCode?: string }
  // Pit Photos
  | { type: 'PIT_PHOTO_UPLOAD'; eventId: string; key: string; dataUrl: string; authCode?: string; senderId?: string }
  | { type: 'PIT_PHOTO_CHUNK'; transferId: string; eventId: string; key: string; chunkIndex: number; totalChunks: number; chunkData: string; authCode?: string; senderId?: string }
  | { type: 'PIT_PHOTO_ACK'; eventId: string; key: string; success: boolean; authCode?: string }
  // Schedule & Assignments
  | { type: 'REQUEST_SCHEDULE_SYNC'; authCode?: string; senderId?: string }
  | { type: 'SCHEDULE_FULL_SYNC'; schedules: MatchScheduleItem[]; assignments: ScoutAssignment[]; authCode?: string }
  | { type: 'SCHEDULE_BATCH_SYNC'; batchIndex: number; totalBatches: number; schedules: MatchScheduleItem[]; assignments: ScoutAssignment[]; authCode?: string; syncId?: string }
  | { type: 'ASSIGNMENT_UPDATE'; assignment: ScoutAssignment; authCode?: string }
  // Pit Scouting & Official Roster
  | { type: 'PIT_SCOUT_UPDATE'; record: PitScoutingRecord; authCode?: string; senderId?: string }
  | { type: 'PIT_SCOUT_FULL_SYNC'; records: PitScoutingRecord[]; authCode?: string }
  | { type: 'PIT_SCOUT_BATCH_SYNC'; records: PitScoutingRecord[]; authCode?: string; senderId?: string }
  | { type: 'PIT_SCOUT_ACK'; teamNumbers: number[]; authCode?: string }
  | { type: 'REQUEST_PIT_SYNC'; authCode?: string; senderId?: string }
  | { type: 'OFFICIAL_ROSTER_SYNC'; teams: OfficialTeamInfo[]; authCode?: string }
  // Team Tags
  | { type: 'TEAM_TAGS_UPDATE'; eventId: string; teamNumber: number; tag: TeamTagItem; action: 'ADD' | 'REMOVE'; authCode?: string; senderUserId?: string; token?: string; hostSessionId?: string }
  | { type: 'REQUEST_TAGS_SYNC'; eventId: string; authCode?: string; senderUserId?: string; token?: string; hostSessionId?: string }
  | { type: 'TAGS_FULL_SYNC'; eventId: string; tags: TeamTagItem[]; authCode?: string; senderUserId?: string; token?: string; hostSessionId?: string }
  // Custom Fields
  | { type: 'CUSTOM_FIELDS_FULL_SYNC'; eventId: string; fields: CustomFieldDefinition[]; authCode?: string; senderUserId?: string; token?: string; hostSessionId?: string }
  | { type: 'CUSTOM_FIELD_UPDATE'; eventId: string; field: CustomFieldDefinition; action: 'CREATE' | 'UPDATE' | 'DELETE'; authCode?: string; senderUserId?: string; token?: string; hostSessionId?: string }
  | { type: 'REQUEST_CUSTOM_FIELDS_SYNC'; eventId: string; authCode?: string; senderUserId?: string; token?: string; hostSessionId?: string }
  // Identity, Session Takeover, Account Merge & Messaging
  | { type: 'EVENT_METADATA'; event: ScoutingEvent; authCode?: string; hostSessionId?: string }
  | { type: 'IDENTITY_MIGRATION'; eventId: string; oldScoutId: string; newScoutId: string; newScoutName: string; authCode?: string }
  | { type: 'ACK_MIGRATION'; eventId: string; newScoutId: string; authCode?: string }
  | { type: 'SESSION_CONFLICT'; conflictingUsername: string; conflictingUserId: string; conflictType?: 'SAME_USER' | 'DUPLICATE_NAME'; suggestedName?: string; rejected?: boolean; authCode?: string }
  | { type: 'TAKEOVER_REQUEST'; username: string; userId?: string; authCode?: string }
  | { type: 'TAKEOVER_PROMPT'; requesterUsername: string; timeoutSeconds: number; authCode?: string }
  | { type: 'TAKEOVER_DECISION'; username: string; permit: boolean; authCode?: string }
  | { type: 'SESSION_KICKED'; reason: string; authCode?: string }
  | { type: 'TAKEOVER_SUCCESS'; authCode?: string; message?: string }
  | { type: 'MERGE_ACCOUNT_REQUEST'; requestId: string; targetUsername: string; targetPassword: string; sourceUserId: string; sourceUsername: string; authCode?: string }
  | { type: 'MERGE_ACCOUNT_RESPONSE'; requestId: string; success: boolean; newId?: string; newUsername?: string; token?: string; error?: string; authCode?: string }
  | { type: 'DIRECT_MESSAGE'; id?: string; messageId?: string; targetId: string; targetName?: string; senderId?: string; senderName?: string; title: string; body: string; authCode?: string }
  // Dev-only remote mobile log bridge (zero UI, stripped when VITE_DISABLE_HOST_DEV_LOG=true)
  | { type: 'DEV_LOG_CONFIG'; enabled: boolean; hostSessionId?: string; leaseTtlMs?: number; authCode?: string }
  | { type: 'DEV_LOG_BATCH'; batchId: string; deviceId?: string; scoutName?: string; entries: Array<{ seq: number; ts: string; level: 'log' | 'info' | 'warn' | 'error'; tag?: string; msg: string }>; authCode?: string }
  | { type: 'DEV_LOG_ACK'; batchId: string; ackedUpToSeq: number; success: boolean; authCode?: string };
```
---

## 4. 赛事、成员、TURN 配置与禁选战队模块 (`EventRoutes`)

> **赛事权限约定**：`GET /api/events/{id}/banned-teams` 与 `GET /api/events/{id}/members` 要求调用方为当前赛事成员（`eventDao.isMember(eventId, userId)`，否则返回 `403 "Not a member of this event"`）；`PUT /api/events/{id}/ftc-config`、`PUT /api/events/{id}/turn-config`、`POST|DELETE /api/events/{id}/banned-teams*`、`POST|DELETE /api/events/{id}/members*` 均严格要求调用方为赛事 Host（`userId === event.hostId`），否则返回 `403 Forbidden`。

```ts
interface TurnServerConfig {
  urls: string[];     // 必须以 turn: 或 turns: 开头，最多 10 条
  username: string;
  credential: string;
}

interface ScoutingEvent {
  id: string;
  name: string;
  inviteCode: string;
  hostId: string;
  createdAt?: string;
  ftcYear?: number | null;
  ftcEventCode?: string | null;
  customTurnConfig?: TurnServerConfig | null;
  hasCustomTurn?: boolean;
  // turnConfigEncrypted 仅存在于后端持久化模型，响应序列化前强制置 null 剔除
}
```

### `GET /api/events`
- **说明**：获取当前登录用户（取自 JWT `userId`，忽略前端可能附带的 `?userId=` 查询参数）已加入或主持的所有赛事列表（自动解密并水合 `customTurnConfig`）。
- **Request**：无
- **Response**：`ScoutingEvent[]`

### `GET /api/events/check`
- **说明**：校验指定邀请码在当前后端 H2 数据库中是否已存在（需 JWT 鉴权，仅返回 `{ exists: boolean }`，不泄露赛事名称、`hostId` 或 TURN 凭证；旧 6 位码同步检查是否命中已确定性升级的非存根权威 7 位房；非法字符直接返回 `{ exists: false }`）。供 Standby Host / 局域网客户端在调用 `POST /api/events/join` 前探测存在性，消除正常跨主机探测时的浏览器 `404` 红色控制台噪音。
- **Request**：Query `?inviteCode=<string>`
- **Response**：`{ exists: boolean }`
  - 错误码：`400` (`"inviteCode required"`), `401` (`"Missing or invalid token"`)

### `POST /api/events`
- **说明**：创建新赛事，自动生成终身不可变的 **7 位**大写校验邀请码（**6 位随机字符 + 1 位 Luhn mod 32 校验位**，字符集 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`，避开 `I/O/0/1`，空间 $32^6 \approx 10.7$ 亿；离线 100% 检出单字符输错、99.8% 检出相邻两位换位），当前用户自动成为 Host 并加入赛事。
- **启动期旧房升级（`LegacyInviteCodeUpgrader`）**：应用启动紧接 `UserDeterministicIdMigrator.migrate(jdbi)` 之后，事务内将本地 H2 中非存根（`id NOT LIKE 'ext_%' AND host_id != 'external_host'`）的合法 6 位无校验位历史赛事单向确定性升级为 `legacy6 + computeCheckChar(legacy6)`；对于包含易混字符（`0`/`1`/`I`/`O`，如旧仿真码 `CNHAQ1`）或长度/字符非法的存量权威赛事码，通过 `InviteCodeUtil.deriveValidV2FromRaw`（`0->Z`, `1->L`, `I->J`, `O->Q` + SHA-256 确定性补足 6 位 + Luhn mod 32 校验位，碰撞时加 `:id` 盐或 `generate()`）升级为合法 7 位 V2 码（例如 `CNHAQ1 -> CNHAQL7`），已满足 `isValidV2` 的行跳过，存根行绝不改写。
- **Request**：`{ name: string }`（`trim()` 后必填非空且 `<= 100` 字符）
- **Response**：`{ id: string; inviteCode: string }`
  - 错误码：`400` (`"Invalid JSON body"` / `"Event name is required"` / `"Event name cannot exceed 100 characters"`)

### `POST /api/events/join`
- **说明**：凭邀请码（`trim().toUpperCase()`，须匹配 `/^[A-Za-z0-9_\-]{1,32}$/`）加入赛事。**安全默认**：严格查库，未命中时默认返回 `404`（杜绝局域网手机输错码污染 Host 数据库或创建幽灵房间）。
  - **旧 6 位过渡查询**：若输入为合法 6 位旧码且精确未命中，仅允许再查本机 H2 中**已存在**且已确定性升级为 `legacy6 + check(legacy6)` 的非存根权威赛事；命中则返回最新 7 位赛事。绝不对陌生输入自动补第 7 位。
  - **显式离线存根（仅回环）**：仅当请求体显式携带 `allowOfflineStub: true`、且底层 socket 地址为本机回环（`127.0.0.1`/`::1`）、且 `inviteCode` 通过严格 7 位 Luhn mod 32 校验时，才创建占位符用户 `external_host` 及 `ext_<INVITECODE>` 临时存根并返回 `200`。
- **Request**：`{ inviteCode: string; allowOfflineStub?: boolean }`
- **Response**：`ScoutingEvent`
  - 错误码：`400` (`"Invalid JSON body"` / `"Missing inviteCode"` / `"Invalid inviteCode"` / `"Invalid inviteCode checksum for offline stub"`), `403` (`"Offline stub creation is restricted to local host loopback"`), `404` (`"Event not found"`)

### `DELETE /api/events/{id}`
- **说明**：若调用者为赛事 Host 则彻底删除赛事；若为普通成员则仅移除 `event_users` 关联；赛事不存在时幂等返回 `204`。
- **Request**：`Path: { id: string }`
- **Response**：`204 No Content`
  - 错误码：`400` (`"Event ID required"`), `401` (`"Unauthorized"`)

### `POST /api/events/external-sync`
- **说明**：将从远端 Host 同步来的权威赛事元数据写入本地数据库（校验 `id` 匹配 `/^[a-zA-Z0-9_\-]{1,128}$/`、`inviteCode` 匹配 `/^[A-Za-z0-9_\-]{1,32}$/`，**显式拒绝传入的占位符存根（`id` 以 `ext_` 开头或 `hostId === "external_host"`）返回 `400`**，防止远端 LAN 客户端绕过 `POST /api/events/join` 的回环 + 7 位 Luhn mod 32 离线存根门禁、或插入 6 位存根遮蔽已升级的 7 位赛事；不存在 `hostId` 时自动创建 `"Host <prefix>"` 占位符用户，`name` 为空时回退 `"Event <CODE>"` 并截断至 `<= 100` 字符，同时加密或清空 `customTurnConfig`），在通过归属与邀请码不可变校验后，仅允许解绑未设密占位符或同一调用者持有的本地临时存根（`ext_*` 且非他方已设密本地用户托管，或 `hostId === "external_host"`）的 `invite_code` 并原子过户（`reparentEventData`）12 张关联表及带路径防穿越校验的物理目录 `pit_photos/<eventId>` 到权威 `eventId`（`pit_scouting_records` 冲突按较高 `version` 保留；`event_crdt_state` 调用 `CrdtProjectionService.reparentCrdtState` 重写快照内部 `eventId` 单元格并与既有权威快照执行 HLC 合并，保留离线 `pit_batteries`/`pit_ops_state`，同时兼容非数组历史占位 JSON）；绝不允许将 `evt-*` 权威赛事作为临时存根解绑夺权。
  - **`inviteCode` 全局不可变与防夺权约束（含单向旧房升级例外）**：赛事 `inviteCode` 一经生成，**任何人（含赛事 Host 本人）均不可修改或降级**——唯一合法过渡为本地非存根 6 位旧码的单向确定性升级（`legacy6 -> legacy6 + check(legacy6)`，且目标 7 位码未被他房占用，否则 `409 Conflict`）；导入全新 `.event` 备份且库内无原始 6 位码占用（**必须先查 `existingRawByCode` 防绕过反劫持/存根迁移守卫**）时自动升级为 7 位码；其余不同码修改（含 `7 -> 6` 降级）直接拒绝（`400 "Event inviteCode is immutable and cannot be changed"`）；若同 `inviteCode` 已被其他非存根权威赛事占用，无论调用者是否为 Host 均拒绝解绑覆盖（`403 "Event inviteCode is immutable; cannot overwrite invite code of an existing event"`）；若目标 `id` 已存在且非占位符存根，禁止修改 `hostId`（`403 "Cannot hijack host ownership of an existing event"`），且原 `hostId` 为本机已设密注册账号时非 Host 禁止修改（`403 "Only the event host can modify an authoritative local event"`）。
  - **前端调用边界**：仅运行独立本地 H2 后端的桌面端节点（`isDesktopHost() && !isStaticCloudHost()`，如备用 Host）在收到 `EVENT_METADATA` 或 Witness 元数据时调用 `POST /api/events/external-sync` 持久化权威赛事与清理 `ext_` 存根；手机端或同源局域网客户端直接加载 Host 的页面，收到 `EVENT_METADATA` 后仅在前端内存与 IndexedDB/CRDT 中采纳权威赛事，不再回打 Host 后端触发 `403` 防夺权告警或蜂窝切网超时。
- **Request**：`Body: ScoutingEvent`（必填非空 `id`、`inviteCode`；禁止 `ext_*` / `external_host`）
- **Response**：`ScoutingEvent`
  - 错误码：`400` (`"Invalid event payload"` / `"Invalid event payload: placeholder stubs cannot be synced via external-sync"` / `"Event inviteCode is immutable and cannot be changed"`), `401` (`"Unauthorized"`), `403` (`"Cannot hijack host ownership of an existing event"` / `"Only the event host can modify an authoritative local event"` / `"Event inviteCode is immutable; cannot overwrite invite code of an existing event"`), `409` (`"Upgraded inviteCode is already occupied by another event"`)

### `PUT /api/events/{id}/ftc-config`
- **说明**：Host 配置或清空赛事绑定的 FTC 官方赛季与赛事代码（非空代码会在线调用 `FtcApiClient.eventExists` 校验）。
- **Request**：`{ ftcYear?: number | null /* 2000..2100 */; ftcEventCode?: string | null /* /^[A-Za-z0-9_-]{1,32}$/，传空或 null 清空 */ }`
- **Response**：`200 ("OK")`
  - 错误码：`400` (`"Invalid JSON body"` / `"Invalid ftcYear format"` / `"Invalid ftcYear"` / `"Invalid ftcEventCode format"` / `"FTC 官方赛事代码不存在: <code> (赛季 <year>)"`), `403` (`"Only the host can configure the event"`), `404` (`"Event not found"`), `502` (`"FTC 官方 API 校验失败: ..."`)

### `PUT /api/events/{id}/turn-config`
- **说明**：Host 配置或清空赛事自定义 TURN 中继服务器配置（AES 加密落盘）。若 `credential` 为空、`null`、`"****"` **或包含 `"***"` 子串**，则尝试沿用已保存的解密密码。
- **Request**：`{ clear?: boolean; urls?: string[]; username?: string; credential?: string }`
- **Response**：`{ hasCustomTurn: boolean; customTurnConfig: TurnServerConfig | null }`
  - 错误码：`400` (`"Invalid JSON body"` / `"urls must be a list of strings"` / `"Too many TURN URLs (max 10)"` / `"Invalid TURN URL: must start with turn: or turns:"` / `"TURN username is required"` / `"TURN credential is required"`), `401` (`"Unauthorized"`), `403` (`"Only the host can configure the event"`), `404` (`"Event not found"`)

### `GET /api/events/{id}/banned-teams`
- **Request**：`Path: { id: string }` → **Response**：`number[]`
  - 错误码：`403` (`"Not a member of this event"`)

### `POST /api/events/{id}/banned-teams`
- **Request**：`{ teamNumber: number }` → **Response**：`200 ("OK")`
  - 错误码：`400` (`"Invalid JSON body"` / `"Invalid teamNumber format"`), `403` (`"Only the host can ban teams"`), `404` (`"Event not found"`)

### `DELETE /api/events/{id}/banned-teams/{teamNumber}`
- **Request**：`Path: { id: string; teamNumber: number }` → **Response**：`200 ("OK")`
  - 错误码：`400` (`"Invalid teamNumber format"`), `403` (`"Only the host can unban teams"`), `404` (`"Event not found"`)

### `GET /api/events/{id}/members`
- **Request**：`Path: { id: string }`
- **Response**：`Array<{ id: string; username: string; host: boolean }>`
  - 错误码：`403` (`"Not a member of this event"`)
  - *前端兼容*：`api.ts` `EventMemberItem` 包含客户端扩展字段 `role?: string`。

### `POST /api/events/{id}/members`
- **说明**：Host 代理注册/添加成员到当前赛事（`username` 缺省时回退为 `userId`；绝不覆盖已设置密码用户的用户名）。
- **Request**：`{ userId: string; username?: string }`
- **Response**：`200 ("OK")`
  - 错误码：`400` (`"Invalid JSON body"` / `"Missing userId"`), `401` (`"Unauthorized"`), `403` (`"Only the event host can register members"`), `404` (`"Event not found"`)

### `DELETE /api/events/{id}/members/{userId}`
- **Request**：`Path: { id: string; userId: string }` → **Response**：`200 ("OK")`
  - 错误码：`400` (`"Host cannot be removed from event"`), `401` (`"Unauthorized"`), `403` (`"Only the event host can remove members"`), `404` (`"Event not found"`)

---

## 5. 战队标签模块 (`TeamTagRoutes`)

```ts
interface TeamTag {
  id: string;
  eventId: string;
  teamNumber: number;
  tag: string;       // 1..30 字符；符合 /^[A-Za-z0-9 _#-]+$/ 时自动转小写；禁止含 '.'；必须符合 /^[\p{L}\p{N} _#-]+$/
  color: 'red' | 'orange' | 'green' | 'blue' | 'purple' | 'gray' | 'yellow'; // 其他值静默回退为 'blue'
  isPreset: boolean; // 后端强制写为 false
  createdBy: string;
  createdAt?: string;
  updatedAt?: string;
}
```

### `GET /api/events/{id}/tags`
- **说明**：赛事成员获取赛事下所有战队标签列表。
- **Request**：`Path: { id: string }` → **Response**：`TeamTag[]`
  - 错误码：`403` (`"Not a member of this event"`)

### `POST /api/events/{id}/teams/{teamNumber}/tags`
- **说明**：赛事成员为指定战队（`teamNumber > 0`）添加或更新标签（每队最多 15 个标签）。更新已有标签时保留原 `created_by`（与 CRDT `sanitizeNonHostTeamTags` 一致，防止非 Host 成员通过 `POST` 改色劫持归属后绕过仅创建者可删限制）。
- **Request**：`{ tag: string; color?: string }`
  - *前端兼容*：`api.ts` `addTeamTag` 可附带 `isPreset?: boolean`，后端忽略并强制写为 `false`。
- **Response**：`TeamTag`
  - 错误码：`400` (`"Invalid teamNumber format"` / `"tag required"` / `"Tag must be between 1 and 30 characters"` / `"Tags cannot contain '.'"` / `"Tag contains invalid characters"` / `"Maximum 15 tags per team allowed"`), `403` (`"Not a member of this event"`), `404` (`"Event not found"`)

### `DELETE /api/events/{id}/teams/{teamNumber}/tags/{tag}`
- **说明**：赛事成员删除指定战队（`teamNumber > 0`）的标签（仅标签创建者或赛事 Host 可删；标签不存在时幂等返回 `200`；直接使用 Javalin 已解码的 `pathParam("tag")`，不执行二次 `URLDecoder.decode`）。
- **Request**：`Path: { id: string; teamNumber: number; tag: string }`（`tag` 需 URL 编码，后端同步尝试小写规范化与原始值匹配）
- **Response**：`200 ("OK")`
  - 错误码：`400` (`"Invalid teamNumber format"`), `403` (`"Not a member of this event"` / `"Only the tag creator or event host can delete this tag"`), `404` (`"Event not found"`)

---

## 6. 赛程与排班模块 (`ScheduleRoutes`)

```ts
interface MatchScheduleItem {
  id: string;
  eventId: string;
  matchNumber: number;
  tournamentLevel: string; // 归一化为 'QUALIFICATION' | 'PLAYOFF'（SEMIFINAL/FINAL 归入 'PLAYOFF'）
  series: number;          // >= 0，默认 0；QUALIFICATION 恒为 0，PLAYOFF 用于区分双败/系列赛轮次
  description: string | null; // 可空，最大 120 字符（官方描述，如 "Semifinal 1 Match 2"）
  red1: number;
  red2: number;
  blue1: number;
  blue2: number;
  createdAt?: string;
  // 注意：frontend/src/types/index.ts 含客户端字段 scoreRedFinal? / scoreBlueFinal?，后端不存储也不返回
}

interface ScoutAssignment {
  id: string;
  eventId: string;
  matchNumber: number;
  tournamentLevel: string; // 归一化为 'QUALIFICATION' | 'PLAYOFF'
  series: number;          // >= 0，默认 0；QUALIFICATION 恒为 0
  station: 'red1' | 'red2' | 'blue1' | 'blue2' | string;
  teamNumber: number;
  scoutId: string | null;
  scoutName: string | null;
  updatedAt?: string;
}
```

- **设计取舍（一等 `series` 复合键、ID 向后兼容与排序规则）**：
  - FTC 官方 Playoff（双败淘汰或 BO3 系列赛）在不同 `series` 下会重复出现 `matchNumber = 1, 2...`。若仅按 `(event_id, tournament_level, match_number)` 建唯一约束会导致后续场次覆盖前者、排班串台，故 Flyway `V11` 将赛程与排班唯一键分别升级为 `(event_id, match_number, tournament_level, series)` 与 `(event_id, match_number, tournament_level, series, station)`；查询统一按 `QUALIFICATION -> PLAYOFF -> OTHER`、`series ASC`、`match_number ASC` 排序。
  - **缺省 `id` 生成与客户端 CRDT/Store 键约定**：`series > 0` 时使用 `${eventId}_${tournamentLevel}_S${series}_${matchNumber}`（或 `_${station}`），`series === 0` 时保留旧版 `${eventId}_${tournamentLevel}_${matchNumber}`（或 `_${station}`），`CrdtProjectionService.projectSchedules` 已与 `ScheduleRoutes` 统一为不含 `_M` 的命名约定，确保现有资格赛快照与老客户端完全兼容；`tournamentLevel === 'QUALIFICATION'` 时强制将 `series` 规范化为 `0`，负 `series` 返回 `400 ("series must be >= 0")`。

### `GET /api/events/{id}/schedule`
- **Request**：`Path: { id: string }` → **Response**：`{ schedules: MatchScheduleItem[]; assignments: ScoutAssignment[] }`（均按级别优先级 → `series ASC` → `matchNumber ASC` 排序）
  - 错误码：`403` (`"Not a member of this event"`)

### `POST /api/events/{id}/schedule/batch`
- **说明**：Host 批量导入或覆盖赛程。
  - **副作用与 ID 规则**：`replace: true` 时先清空既有赛程并通过 `clearAssignmentsByEvent` 清空既有 `assignments`；`items` 缺省 `id` 时当 `series > 0` 生成 `${eventId}_${tournamentLevel}_S${series}_${matchNumber}`，否则 `${eventId}_${tournamentLevel}_${matchNumber}`；`assignments` 缺省 `id` 时对应加入 `_S${series}` 或省去。对每个有效赛程自动调用 `initStationAssignment` 初始化 `(matchNumber, tournamentLevel, series, red1..blue2)` 工位（`replace: false` 且工位已存在时仅更新 `teamNumber` 并**保留原 `scoutId`/`scoutName`**）。`matchNumber <= 0` 或 `station` 为空的条目会被**静默跳过**。
- **Request**：
  ```ts
  interface BatchScheduleBody {
    replace?: boolean;
    items: Array<{ id?: string; matchNumber: number; tournamentLevel?: string; series?: number; description?: string | null; red1?: number; red2?: number; blue1?: number; blue2?: number }>;
    assignments?: Array<{ id?: string; matchNumber: number; tournamentLevel?: string; series?: number; station: string; teamNumber?: number; scoutId?: string | null; scoutName?: string | null }>;
  }
  ```
- **Response**：`{ success: true; count: number }`
  - 错误码：`400` (`"Invalid JSON payload"` / `"items array required"` / `"series must be >= 0"` / `"Invalid integer field: ..."` / `"Invalid boolean field: ..."` / `"Invalid string field: ..."`), `403` (`"Only the event host can modify match schedule or assignments"`), `404` (`"Event not found"`)

### `DELETE /api/events/{id}/schedule`
- **Request**：`Path: { id: string }` → **Response**：`{ success: true }`
  - 错误码：`403` (`"Only the event host can modify match schedule or assignments"`), `404` (`"Event not found"`)

### `PUT /api/events/{id}/assignments`
- **说明**：Host 批量更新工位排班（空白 `scoutId`/`scoutName` 自动归一化为 `null`；缺省 `id` 遵循上述 `_S${series}` 向后兼容规则；`matchNumber <= 0` 或 `station` 为空的条目静默跳过；负 `series` 返回 `400`；`JsonNull` 回退默认值，非原始类型返回 `400`）。
- **Request**：`{ assignments: Array<{ id?: string; matchNumber: number; tournamentLevel?: string; series?: number; station: string; teamNumber?: number; scoutId?: string | null; scoutName?: string | null }> }`
- **Response**：`{ success: true; count: number }`
  - 错误码：`400` (`"Invalid JSON payload"` / `"assignments array required"` / `"series must be >= 0"` / `"Invalid integer field: ..."` / `"Invalid string field: ..."`), `403` (`"Only the event host can modify match schedule or assignments"`), `404` (`"Event not found"`)

---

## 7. 比赛侦察记录模块 (`RecordRoutes`)、`rawData` 架构与 ECDSA 签名协议

```ts
interface ScoutingRecord {
  id: string;
  eventId: string;
  scoutId: string;     // 非 Host 写接口默认强制绑定 userId；客户端类型非可选
  scoutName: string;
  matchNumber: number; // > 0
  teamNumber: number;  // > 0
  autoScore: number;
  teleopScore: number;
  endgameScore: number;
  totalScore: number;
  notes: string;
  rawData: string;     // JSON 字符串（ScoutingFormData，见 §7.1）
  syncStatus: 'PENDING' | 'SYNCED';
  createdAt: string;
  updatedAt: string;
  isBroken: boolean;
  isDeleted?: boolean;
  isConflict?: boolean; // 仅前端本地冲突标记，后端不持久化
  version: number;      // 记录级逻辑版本号，每次编辑 +1，用于 LWW 冲突裁决
  authorPubKey?: string; // ECDSA P-256 SPKI Base64 公钥
  authorSig?: string;    // ECDSA P-256 / SHA-256 P1363 Base64 签名
  hostSig?: string;      // Host 权威双签（预留）
}
```

### 7.1 `rawData` 完整表单结构 (`ScoutingFormData`)
前端 `ScoutingRecord.rawData` 为以下对象的 `JSON.stringify` 字符串（`PitScoutingRecord.rawData` 仅含 `{ customFields?: Record<string, any> }`）：

```ts
interface ScoutingFormData {
  matchNumber: number;
  tournamentLevel?: string;              // 'QUALIFICATION' | 'PLAYOFF' 等
  teamNumber: number;
  allianceColor: 'none' | 'red' | 'blue';
  isBroken: boolean;

  // Auto (2026-2027 BIOBUZZ)
  autoLeave: boolean;
  autoBalls: number;
  autoCycles?: number[];
  autoMissedCycles?: number[];
  autoCycleTimestamps?: number[];        // epoch ms
  autoCycleTimeSec?: number | null;
  autoPark: boolean;
  autoPreload?: boolean;
  autoSecondary?: boolean;

  // Teleop (Cycle Tracker)
  teleopCycles: number[];
  teleopMissedCycles?: number[];
  teleopCycleTimestamps?: number[];      // 与 teleopCycles 同步对齐的 epoch ms
  predictCycleTimeSec?: number | null;   // 单场缓存（有效间隔 >= 5 时去最快 1 次取接下来 4 次均值）

  // Endgame (2026-2027 BIOBUZZ)
  teleopPark: boolean;                   // +5 pts
  flowerNectars?: number;                // 0..8 (+2 pts/ball)
  flowerBottomBonusCount?: number;       // 0..min(4, flowerNectars) (+5 pts/flower)
  flowerPollens?: number;                // 0..12 (+2 pts/ball)
  gardenBalls?: number;                  // 0..12 (+1 pt/ball)
  flowerDescore?: boolean;               // G418 拆台战术标签
  g410EarlyFlowerFoul?: boolean;         // G410 <60s 误投 Nectar 大犯规标签
  /** @deprecated */ flowerPlaced?: boolean;
  /** @deprecated */ flowerBottomBonus?: boolean;

  // Custom Fields (以 fieldKey 为键)
  customFields?: Record<string, any>;
}
```

### 7.2 ECDSA 签名与可信身份锚点协议 (`EcdsaRecordVerifier` / `recordSignature.ts`)
- **算法与编码**：ECDSA `P-256` + `SHA-256`；前端使用 WebCrypto `subtle.sign` 输出 IEEE P1363 原始签名，后端使用 `Signature.getInstance("SHA256withECDSAinP1363Format")` 验签。`authorPubKey` 为 SPKI Base64，`authorSig` 为 P1363 Base64。
- **规范化签名载荷（严禁 HTML 转义，对应 `GsonBuilder().disableHtmlEscaping()` 与 `JSON.stringify`）**：
  - 比赛记录载荷：
    ```ts
    JSON.stringify([
      'SP27_REC_V1',
      id || '', eventId || '', scoutId || '',
      Number(matchNumber || 0), Number(teamNumber || 0),
      Number(autoScore || 0), Number(teleopScore || 0),
      Number(endgameScore || 0), Number(totalScore || 0),
      notes ?? '',
      rawData && rawData.length > 0 ? rawData : '{}',
      Boolean(isBroken), Boolean(isDeleted)
    ])
    ```
  - 成员设备身份锚点载荷（存 TinyBase `member_identities` 表）：
    ```ts
    JSON.stringify(['SP27_ID_V1', eventId || '', userId, deviceId, signingPubKeyHex])
    ```
- **非 Host 队友代传验签与两阶段密钥绑定规则 (`verifyNonHostPeerRecordAuthorization`)**：
  1. 首先校验 `authorPubKey`/`authorSig` 对 `SP27_REC_V1` 载荷验签通过；`scoutId` 不可为空；若记录已存在，禁止修改 `scoutId`。
  2. 若调用者即作者（`scoutId === callerUserId`）直接放行；否则从 `scouting_records`（历史已落盘签名记录）与 `event_crdt_state.member_identities` 加载可信密钥绑定：
     - **Pass 1（Host 锚点引导）**：若尚未钉住 Host 公钥，仅接受 `member_identities` 中 `userId === eventHostId` 且 `signingPubKeyHex === hostPubKey` 的有效自签名行作为可信 Host 公钥。
     - **Pass 2（成员背书）**：凡由可信 Host 公钥对 `SP27_ID_V1` 有效签发 `hostSig` 的 `member_identities` 行，绑定 `(userId, signingPubKeyHex)`。
  3. 约束：若记录已存在且已有 `authorPubKey`，新签名公钥必须等于原公钥或为 Host 公钥；若原记录无公钥（未签名），仅当 `(scoutId, pubKey)` 已锚定于 `member_identities` 或使用 Host 公钥时允许补签；禁止同公钥跨 `scoutId` 冒用（Host 公钥除外）。

### 7.3 LWW 冲突裁决、同场同队并存设计与入库副作用 (`RecordDao.upsert`)
- **LWW 优先级（同一 `record.id` 内）**：`src.version > target.version`，若相等则比较 `src.updated_at > target.updated_at`，仍相等则比较 `src.scout_id >= target.scout_id`。
- **多人同场同队故意不强行合并与精准冲突闭环（`records.ts` / `HistoryList.vue` / `rankings.ts` / `npOpr.ts`）**：
  - `scouting_records` 关系表与 TinyBase 表均以每条记录独立的随机 UUID `id` 为主键/`rowId`（刻意不建 `(event_id, match_number, team_number)` 唯一约束）。同一 `(eventId, tournamentLevel, series, matchNumber, teamNumber)` 下若存在多于 1 条未删除记录（`records.length > 1`，**同时涵盖多名侦察员冲突与同一侦察员多端/账号合并产生的本人重复提交**），记录**并存保留**，避免跨作者合并撕裂 `SP27_REC_V1` ECDSA 签名或在一方输错场号/队号时覆盖正确记录。
  - 前端仅在内存纯派生 `isConflict` 标红（不改动他人记录的 `version`/`updatedAt`）；`addRecord`、`fetchRecords`、`syncRecordsFromCrdt`、`bulkSync`、`migrateScoutId`、`migrateEventId` 均触发 `emitInboxAlertsForConflictCoords`，**仅向涉事 `scoutId` 与赛事 Host 发送**（杜绝无关旁观者误收），并使用确定性消息 ID `conflict:<coord>:<sortedRecordIds>` 在重载/重拉时幂等去重。
  - `HistoryList.vue` 在卡片操作栏为**本人记录（或 Host 视角下任意记录）**提供带确认弹窗的软删除按钮（`recordStore.deleteRecord`），便于在确实重记同一场时直接删除多余记录并自动消解对端 `isConflict`；`ScoutingForm` / `useMobileWizardForm` 编辑查重校验目标记录原属主 `targetScoutId`。
  - 排行榜与 NP-OPR 在只读计算阶段临时按最新 `updatedAt` 去重以防重复计分。
- **未来时钟钳位**：传入 `updatedAt > CURRENT_TIMESTAMP + 5s` 时，服务端钳位为 `CURRENT_TIMESTAMP`。
- **签名列保留与篡改清除（`RecordDao.upsert`）**：当入站记录自带非空 `author_sig` 时直接写入新签名；当入站记录未携带 `author_sig` 时，仅在全部被签名业务字段（`event_id`, `scout_id`, `match_number`, `team_number`, `auto_score`, `teleop_score`, `endgame_score`, `total_score`, `notes`, `raw_data`, `is_broken`, `is_deleted`）与 `target` 完全一致时才保留既有 `author_pub_key`/`author_sig`，任意字段变更都会将旧作者签名清空为 `NULL`（防止旧签名错误背书变更后的内容）；`host_sig` 仍使用 `COALESCE(NULLIF(TRIM(src.host_sig), ''), target.host_sig)`。
- **同内容历史重复记录启动自愈（`DuplicateRecordCleaner`）**：紧接 `LegacyInviteCodeUpgrader.migrate(jdbi)` 之后，按精确内容指纹 `(event_id, scout_id, match_number, team_number, auto_score, teleop_score, endgame_score, total_score, COALESCE(notes,''), COALESCE(raw_data,''), is_broken)` 对 `is_deleted = FALSE` 记录分组；确定性胜出顺序为最高 `version` → 有 `author_sig` → 最早 `created_at` → 最小 `id`。败者软删除墓碑化（`is_deleted = TRUE, version = nextVersion, author_pub_key = NULL, author_sig = NULL`）并经 `CrdtProjectionService.tombstoneScoutingRecordsInSnapshot` 在 CRDT 快照中以严格更新 HLC 显式盖章 `isDeleted=true` 与 `""` 空签名（推进 `snapshot_revision + 1`）。绝不触碰多侦察员冲突或同人不同内容记录。
- **客户端缓存防复活（`records.ts#fetchRecords` / `pitScout.ts#fetchPitData`）**：拉取服务端列表后，仅保留 `syncStatus === 'PENDING'` 的本地缓存缺失项；已 `SYNCED` 但服务端不再返回的旧记录直接丢弃，防止已墓碑清理或重置库的数据被 `localStorage` 复活回推。
- **用户占位与自动入赛**：`POST /api/records` 与 `POST /api/records/sync` 在 `scoutId` 非空时自动调用 `ensureScoutUserPlaceholder` 与 `eventDao.joinEvent`。

### 7.4 接口契约

#### `GET /api/records`
- **说明**：赛事成员获取指定赛事的全部比赛侦察记录（含软删除墓碑，按 `match_number` 升序）。
- **Request**：`Query: { eventId: string }`
- **Response**：`ScoutingRecord[]`
  - 错误码：`400` (`"eventId required"`), `403` (`"Not a member of this event"`)

#### `POST /api/records`
- **说明**：赛事成员新增或更新单条比赛记录（非 Host 仅可修改本人记录，且强制绑定 `scoutId = userId`；禁止跨赛事复用已有 `record.id`）。
- **Request**：`Body: ScoutingRecord`
- **Response**：`200 ("OK")`
  - 错误码：`400` (`"Invalid JSON body"` / `"Invalid matchNumber or teamNumber"` / `"Event ID cannot be blank"` / `"Invalid data: ..."`), `403` (`"Not a member of this event"` / `"Record belongs to another event"` / `"Cannot modify another scout's record"`)

#### `POST /api/records/sync`
- **说明**：批量同步比赛侦察记录（按 `id` 排序加锁事务落库，并强制写 `syncStatus = "SYNCED"`；禁止跨赛事复用已有 `record.id`；非 Host 仅可同步本人未签名记录，或经 ECDSA 验签且满足公钥绑定与作者不可变约束的队友签名记录）。
- **Request**：`Body: ScoutingRecord[]`
- **Response**：`200 ("OK")`
  - 错误码：`400` (`"Invalid JSON body"` / `"Sync failed: ..."`), `403` (`"Not a member of event: ..."` / `"Record belongs to another event"` / `"Cannot sync records belonging to another scout"` / `"Cannot modify another scout's record"` / ECDSA 拒绝原因：`"Invalid ECDSA signature"` / `"Signed record is missing scoutId"` / `"Cannot alter the author of an existing record"` / `"Author public key mismatch for existing record"` / `"Cannot retroactively sign another scout's unsigned record"` / `"Author public key is not bound to scoutId"` / `"Author public key is already bound to another scout"`)

#### `POST /api/records/migrate-scout`
- **说明**：严格限定在指定 `eventId` 范围内，将 `oldScoutId` 的比赛记录、排班、Pit 记录、标签及成员关系迁移至 `newScoutId`（仅赛事 Host 或该赛事成员本人迁移自身 `callerId === oldScoutId` 可调用，禁止仅凭 `callerId === newScoutId` 接管他人数据；若 `oldScoutId !== newScoutId` 则清空变更记录上绑定的旧 `author_pub_key`/`author_sig` 并同步更新该赛事的 `event_crdt_state` 快照；若 `newScoutId` 为无密码占位符账号则同步更新其 `username` 为 `newScoutName`，绝不修改已设密账号用户名）。**绝不调用全局 `UserDeterministicIdMigrator.mergeUserInto`**（跨赛事账号全局合并与删号须走验证目标密码的 `POST /api/user/merge`）；仅当 `oldScoutId` 为无密码占位符且全库 10 张引用表零残留引用时回收该占位符 `users` 行。
- **Request**：`{ eventId: string; oldScoutId: string; newScoutId: string; newScoutName: string }`
- **Response**：`200 ("OK")`
  - 错误码：`400` (`"Invalid JSON body"` / `"eventId, oldScoutId, newScoutId, and newScoutName required"`), `401` (`"Unauthorized"`), `403` (`"Only event host or the migrating scout can migrate records"`), `404` (`"Event not found"`), `500` (`"Migrate scout failed: ..."`)

#### `GET /api/records/pending`
- **说明**：赛事成员获取指定赛事下 `sync_status = 'PENDING'` 的待同步记录。
- **Request**：`Query: { eventId: string }`
- **Response**：`ScoutingRecord[]`
  - 错误码：`400` (`"eventId required"`), `403` (`"Not a member of this event"`)

#### `POST /api/records/mark-synced`
- **说明**：将当前用户名下（`WHERE id = :id AND scout_id = :userId`）的记录 ID 列表标记为 `'SYNCED'`；非本人记录静默忽略。
- **Request**：`Body: string[]`
- **Response**：`200 ("OK")`
  - 错误码：`400` (`"Invalid JSON body"` / `"Invalid data"`)

---

## 8. Pit 展位侦察与官方战队底册模块 (`PitScoutRoutes`)

```ts
interface PitScoutingRecord {
  id: string;
  eventId: string;
  teamNumber: number;
  scoutId: string;
  scoutName: string;
  robotName?: string;
  drivetrainType: 'mecanum' | 'tank' | 'swerve' | 'other' | string; // 默认 'mecanum'（前端 types/index.ts 为严格联合类型，无 | string）
  weightLbs: number;                 // 默认 0.0，服务端钳位 >= 0
  chassisSize?: string;              // 默认 ""，trim 后截断 <= 64 字符
  odometryType: string;              // 默认 'none'
  ballCompatibility: 'universal' | 'sorting' | 'pollen_only' | string; // 默认 'universal'（前端 types/index.ts 为严格联合类型，无 | string）
  launcherType: string;              // 默认 ""
  flowerMechanism: string;           // 默认 ""
  hasColorSensor: boolean;           // 默认 false
  hasDescoreMech?: boolean;          // 默认 false
  hasApriltagVision?: boolean;       // 默认 false
  claimedAutoStrategy?: string;      // 默认 ""
  claimedAutoScore: number;          // 默认 0，钳位 >= 0
  claimedTeleopCycles: number;       // 默认 0，钳位 >= 0
  claimedTeleopScore: number;        // 默认 0，钳位 >= 0
  claimedTeleopPark?: boolean;       // 默认 false
  claimedFlowerNectars?: number;     // 默认 0，钳位 0..8
  claimedFlowerBottomBonus?: number; // 默认 0，钳位 0..min(4, claimedFlowerNectars)
  claimedFlowerPollens?: number;     // 默认 0，钳位 >= 0
  claimedGardenBalls?: number;       // 默认 0，钳位 >= 0
  claimedEndgameScore: number;       // 默认 0，按 §8.1 规则归一化
  claimedTotalScore: number;         // 默认 0，按 §8.1 规则归一化
  photoKeys?: string[];              // 默认 []；JSON 数组或 JSON 字符串均可解析
  rawData?: string;                  // JSON 字符串，存 { customFields?: Record<string, any> }
  customFields?: Record<string, any>; // 仅前端内存字段，读写 CRDT 时与 rawData 互转
  version: number;                   // 默认 1
  isDeleted?: boolean;               // 默认 false
  createdAt?: string;
  updatedAt?: string;
  syncStatus?: 'PENDING' | 'SYNCED'; // 仅前端状态
}

interface OfficialTeam { // 前端 types/index.ts 命名为 OfficialTeamInfo（不含 updatedAt）
  eventId?: string;
  teamNumber: number;
  nameFull: string;
  robotName?: string;
  city?: string;
  country?: string;
  updatedAt?: string;
}
```

### 8.1 BIOBUZZ 终局与总分归一化规则 (`PitScoutRoutes.normalizePitRecord` / `CrdtProjectionService` / `schema.ts`) & LWW
- **三端统一执行**：REST 写入（`PitScoutRoutes`）、CRDT 关系表投影（`CrdtProjectionService.projectPitAndPhotos`）与前端 CRDT 读取解码（`services/scoutingSync/crdtSchema.ts#readPitRecordsFromCrdt`）执行完全一致的字段与得分归一化，保证多设备离线按单元格（Cell-level）并发修改不同自述分项合并后总分与终局分始终自洽。
- **结构化终局公式**（与前端 `calcBiobuzzEndgameScore` 一致；`weightLbs` 对非有限值或 `< 0` 钳位为 `0.0`；`pollens`/`garden` 钳位 `>= 0`）：
  - `nectars = clamp(claimedFlowerNectars, 0, 8)`
  - `bottomBonus = clamp(claimedFlowerBottomBonus, 0, min(4, nectars))`
  - `pollens = max(0, claimedFlowerPollens)`，`garden = max(0, claimedGardenBalls)`
  - `structuredEndgame = (claimedTeleopPark ? 5 : 0) + (nectars * 2) + (bottomBonus * 5) + (pollens * 2) + garden`
- **覆盖判定**：
  - `hasStructuredEndgame = claimedTeleopPark || nectars > 0 || bottomBonus > 0 || pollens > 0 || garden > 0`
  - 若 `hasStructuredEndgame === true`，覆盖 `claimedEndgameScore = structuredEndgame`；否则仅当 `claimedEndgameScore < 0` 时钳位为 `0`（保留旧端非负直填终局分）。
  - `claimedTotalScore`（记 `componentSum = auto + teleop + effectiveEndgame`）：若 `originalTotal <= 0 && componentSum > 0`，或 `hasStructuredEndgame && originalEndgame != effectiveEndgame && originalTotal == auto + teleop + originalEndgame`，或 `originalTotal > 0 && componentSum > originalTotal`（并发单元格合并后分项之和高于旧总分），则重算为 `componentSum`；否则仅当 `< 0` 时钳位为 `0`。
- **LWW 冲突裁决 (`PitScoutDao.upsertPitRecord`)**：以 `(event_id, team_number)` 为主键，按 `version > updated_at > scout_id` 胜出，且 `updatedAt > CURRENT_TIMESTAMP + 5s` 钳位为 `CURRENT_TIMESTAMP`。

### 8.2 接口契约

#### `GET /api/events/{eventId}/pit-records`
- **说明**：赛事成员获取 Pit 侦察记录与官方战队底册。默认（缺省或 `includeDeleted=false`）仅返回未删除（`is_deleted = FALSE`）记录以保持向后兼容；传入 `?includeDeleted=true` 时同时返回软删除墓碑以便客户端清理过期 `SYNCED` 本地缓存。
- **Request**：`Path: { eventId: string }`, `Query: { includeDeleted?: boolean }`
- **Response**：`{ records: PitScoutingRecord[]; officialTeams: OfficialTeam[] }`
  - 错误码：`400` (`"Invalid eventId"`), `403` (`"Not a member of this event"`)

#### `POST /api/events/{eventId}/pit-records`
- **说明**：赛事成员新增或更新单条 Pit 侦察记录（要求 `teamNumber > 0`，自动生成缺失 `id`、回填 `scoutId`/`scoutName` 并执行 `normalizePitRecord`；禁止跨赛事复用已有 Pit 记录 `id`；当 `isDeleted: true` 且目标队伍已有带作者的 Pit 记录时，仅原作者或赛事 Host 可执行软删除，否则返回 `403`）。
- **Request**：`Body: PitScoutingRecord`
- **Response**：`{ success: true; record: PitScoutingRecord }`
  - 错误码：`400` (`"Invalid PitScoutingRecord payload"` / `"Invalid teamNumber"`), `403` (`"Not a member of this event"` / `"Pit record ID belongs to another event"` / `"Only the pit record author or event host can delete this pit record"`), `500` (`"Save pit record failed: ..."`)

#### `POST /api/events/{eventId}/pit-records/batch`
- **说明**：赛事成员批量同步 Pit 侦察记录（按 `id` 排序加锁事务写入，校验 `teamNumber > 0` 并拒绝跨赛事 `id` 复用；同样对 `isDeleted: true` 执行作者/Host 鉴权，事务内任一条越权即整体回滚返回 `403`；请求体为 `null` 或空数组 `[]` 时直接返回 `200 { success: true, count: 0 }`）。
- **Request**：`Body: PitScoutingRecord[]`
- **Response**：`{ success: true; count: number }`
  - 错误码：`400` (`"Invalid teamNumber"`), `403` (`"Not a member of this event"` / `"Pit record ID belongs to another event"` / `"Only the pit record author or event host can delete this pit record"`), `500` (`"Batch pit sync failed: ..."`)

#### `POST /api/events/{eventId}/official-teams/sync`
- **说明**：赛事成员批量保存或同步官方参赛战队名录底册（空数组直接返回 `{ success: true, count: 0 }`）。
- **Request**：`Body: OfficialTeam[]`
- **Response**：`{ success: true; count: number }`
  - 错误码：`403` (`"Not a member of this event"`), `500` (`"Official teams sync failed: ..."`)

#### `GET /api/events/{eventId}/official-teams`
- **说明**：赛事成员单独获取官方参赛战队名录底册（按 `team_number` 升序）。
- **Request**：`Path: { eventId: string }`
- **Response**：`OfficialTeam[]`
  - 错误码：`403` (`"Not a member of this event"`)

#### `POST /api/events/{eventId}/pit/photos`
- **说明**：赛事成员上传 Base64 编码的展位照片并原子落盘为 `<dataDir>/pit_photos/{eventId}/{key}.webp`（带路径穿越防护；`<dataDir>` 解析规则见 `§14`）。
- **Request**：`{ key: string; dataUrl: string }`（`eventId` 与 `key` 均须匹配 `/^[a-zA-Z0-9_\-]+$/`；`dataUrl` 可含 `data:...;base64,` 前缀或为纯 Base64）
- **Response**：`{ success: true; key: string; url: string }`（`url = "/api/events/{eventId}/pit/photos/{key}"`）
  - 错误码：`400` (`"Invalid eventId"` / `"Invalid JSON payload"` / `"Invalid photo key"` / `"Missing photo data"` / `"Invalid base64 encoding"` / `"Illegal path traversal detected"`), `403` (`"Not a member of this event"`), `500` (`"Failed to save photo to disk"`)

#### `GET /api/events/{eventId}/pit/photos/{key}`
- **说明**：流式读取磁盘上的展位 WebP 照片（免鉴权，带 `Cache-Control: public, max-age=31536000, immutable`）。
- **Request**：`Path: { eventId: string; key: string }`（均须匹配 `/^[a-zA-Z0-9_\-]+$/`）
- **Response**：`200 image/webp`（二进制字节流）
  - 错误码：`400` (`"Invalid eventId or key"` / `"Illegal path traversal detected"`), `404` (`"Photo not found"`), `500` (`"Failed to read photo file"`)

#### `DELETE /api/events/{eventId}/pit/photos/{key}`
- **说明**：赛事成员删除磁盘上的指定展位照片（文件不存在时幂等返回 200）。
- **Request**：`Path: { eventId: string; key: string }`
- **Response**：`{ success: true; key: string }`
  - 错误码：`400` (`"Invalid eventId or key"` / `"Illegal path traversal detected"`), `403` (`"Not a member of this event"`), `500` (`"Failed to delete photo file"`)

---

## 9. 自定义字段与公式模块 (`CustomFieldRoutes` & Formula Engine)

```ts
type CustomFieldTarget = 'MATCH' | 'PIT' | 'TEAM';
type CustomFieldPhase = 'auto' | 'teleop' | 'endgame' | 'overall' | 'hardware' | 'strategy';
type CustomFieldType = 'boolean' | 'number' | 'timer' | 'level' | 'select' | 'multi_select' | 'text' | 'formula';
type CustomFieldAggregationMode = 'avg' | 'median' | 'max' | 'min' | 'sum' | 'last3' | 'trimmed_avg' | 'stddev' | 'rate';
type CustomFieldDisplayFormat = 'number' | 'integer' | 'percent' | 'boolean' | 'tier';

interface CustomFieldOption {
  label: string;
  value: string;
  color?: string;
  numericValue?: number | null; // 供公式与聚合计算使用的选项数值权重
}

interface CustomFieldConfig {
  inputMode?: 'stepper' | 'slider' | 'counter' | 'direct';
  quickSteps?: number[];
  showTicks?: boolean;
  tristate?: boolean;
  trueLabel?: string;
  falseLabel?: string;
  levelStyle?: 'blocks' | 'stars';
  levelLowLabel?: string;
  levelHighLabel?: string;
  selectStyle?: 'chips' | 'dropdown';
  multiline?: boolean;
  maxLength?: number;
  placeholder?: string;
  decimalPlaces?: number;
  tierThresholds?: { high?: number; mid?: number; direction?: 'higher_better' | 'lower_better' };
}

interface CustomFieldDefinition {
  id: string;
  eventId: string;
  target: CustomFieldTarget;                  // 默认 'MATCH'；'TEAM' 目标强制 fieldType === 'formula'
  phase: CustomFieldPhase;                    // 默认 'overall'（非法值静默回退/忽略，不报 400）
  name: string;                               // 1..100 字符
  fieldKey: string;                           // /^[a-z0-9_]{1,100}$/，不传时生成 field_<8hex>
  fieldType: CustomFieldType;                 // 默认 'text'；非 'formula' 时清空 formulaExpr 与 dependenciesJson
  required: boolean;                          // 默认 false
  defaultVal?: string | null;
  optionsJson?: string | null;                // JSON 字符串（CustomFieldOption[]）
  options?: CustomFieldOption[];              // 仅前端解析缓存
  minVal?: number | null;
  maxVal?: number | null;
  stepVal?: number | null;
  unit?: string | null;
  description?: string | null;                // <= 300 字符
  configJson?: string | null;                 // JSON 对象字符串（<= 8192 字节，CustomFieldConfig）
  config?: CustomFieldConfig;                 // 仅前端解析缓存
  formulaExpr?: string | null;                // fieldType === 'formula' 时必填（<= 1000 字符）
  aggregationMode?: CustomFieldAggregationMode | null; // 默认 'avg'
  displayFormat?: CustomFieldDisplayFormat | null;     // 默认 'number'
  dependenciesJson?: string | null;           // 服务端解析并归一化的依赖键数组 JSON
  orderSeq: number;
  isActive: boolean;                          // 默认 true
  createdAt?: string;
  updatedAt?: string;
}

interface FormulaValidationErrorResponse {
  error: string;
  errorCode:
    | 'EMPTY_FORMULA'
    | 'EXPR_TOO_LONG'
    | 'TOKEN_LIMIT_EXCEEDED'
    | 'AST_DEPTH_EXCEEDED'
    | 'AST_NODE_LIMIT_EXCEEDED'
    | 'INVALID_TOKEN'
    | 'INVALID_SYNTAX'
    | 'FORBIDDEN_IDENTIFIER'
    | 'DISALLOWED_NAMESPACE'
    | 'DISALLOWED_FUNCTION'
    | 'CROSS_LAYER_REFERENCE'
    | 'CIRCULAR_DEPENDENCY';
  cyclePath?: string[]; // 仅 CIRCULAR_DEPENDENCY 时返回环路节点 key 列表
}
```

### 9.1 公式文法、前后端强一致约束与运行时引擎约定
> 契约测试用例见 `shared/formula-conformance-cases.json`（Java `FormulaValidatorTest` 与前端 `formulaEngine.test.ts` 共用同一份用例库）。
- **静态与运行时限额**：表达式 `<= 1000` 字符、Token `<= 256`、AST 嵌套深度 `<= 20`（Java `FormulaValidator` 与 TS `parser.ts` 均以 0-based `depth > 20` 严格一致判定，恰好 20 层允许、21 层拒绝）、AST 节点数 `<= 200`；前端求值器附加 `MAX_STEP_BUDGET = 500`、`MAX_EVAL_DEPTH = 16`（超限或运行时错误返回 `{ value: null, reason: 'STEP_BUDGET_EXCEEDED' | 'MAX_EVAL_DEPTH_EXCEEDED' | 'CIRCULAR_DEPENDENCY_RUNTIME' | 'DIV_BY_ZERO' | 'NON_FINITE_RESULT' | 'NULL_RESULT' | 'DISALLOWED_FUNCTION' | 'EVAL_ERROR' }`，且 `evaluateFormula` 亦透传 `parsed.errorCode`）。
- **优先级（低 → 高）**：`?:`（右结合） `<` `||` `<` `&&` `<` `== !=` `<` `< <= > >=` `<` `+ -` `<` `* / %` `<` 一元 `! - +` `<` `^`（右结合，高于一元负号，即 `-2^2 = -4`、`2^3^2 = 512`） `<` 函数调用 / 原子。
- **防注入与命名空间白名单**：严禁 `__proto__`、`constructor`、`prototype`、`window`、`globalThis`、`process`、`eval`、`Function`、`import`、`require`、`this`、`self`（大小写不敏感匹配）及 `;`、`=`、`[]`、字符串字面量、多级点链 `a.b.c`。变量引用必须为 `namespace.fieldKey`：
  - `MATCH` 允许：`match.*`、`cf.*`、`formula.*`
  - `PIT` 允许：`pit.*`、`pit_cf.*`、`cf.*`、`formula.*`
  - `TEAM` 允许：`match.*`、`official.*`、`opr.*`、`pit.*`、`pit_cf.*`、`cf.*`、`match_cf.*`、`formula.*`
- **跨层约束**：`MATCH` 公式不可引用 `TEAM`/`PIT` 公式或 `opr.*`/`official.*`/`pit.*`/`pit_cf.*`/`match_cf.*`；`PIT` 公式不可引用 `MATCH`/`TEAM` 公式或 `match.*`/`opr.*`/`official.*`/`match_cf.*`。
- **Java (`FormulaValidator.java`) 与 TS (`utils/formula/*`) 强一致词法/语法/图规则**：
  1. 字面量关键字：`true`、`false`、`null`（小写精确匹配；`null` 求值为 `null`，可供 `SAFE_DIV(a, b, null)`、`COALESCE(null, x)`、`ISNULL(...)` 使用）。
  2. 禁用标识符：对 `FORBIDDEN_IDENTIFIERS` 统一忽略大小写拦截并返回 `FORBIDDEN_IDENTIFIER`。
  3. 数字字面量：尾部悬空小数点（如 `1.`）在词法阶段统一拒绝并返回 `INVALID_TOKEN`。
  4. 零参函数调用：所有零参调用（如 `ABS()`、`SUM()`）在语法阶段统一拒绝并返回 `INVALID_SYNTAX`。
  5. 命名空间方法调用：在检查 `namespace` 合法性前先校验 `.` 后字段名与无 `LPAREN` 调用约束，对 `system.env()`、`opr.np()` 等统一返回 `INVALID_SYNTAX`。
  6. 目标隔离 DAG 与原位编辑：`fieldKey` 统一转小写并按 `<TARGET>:<fieldKey>`（如 `MATCH:score` vs `TEAM:score`）作用域建图，允许跨目标同名键且不误报伪自环；编辑已有公式时按 `candidate.id` 跳过自身旧定义；检测到环路时 `cyclePath` 统一剥离 `<TARGET>:` 前缀并返回首尾闭合路径（如 `[metric_a, metric_b, metric_a]`）。

### 9.2 允许函数白名单与语义 (`frontend/src/utils/formula/functions.ts`)
所有函数名大小写不敏感；数值转换规则：`boolean` 转为 `1/0`，`NaN`/`Infinity` 视为 `null`；真值规则：`boolean` 原值，有限非零数 `true`，其余 `false`。

| 类别 | 函数签名 | 语义与边界行为 |
| :--- | :--- | :--- |
| 数学 | `ABS(x)`, `FLOOR(x)`, `CEIL(x)`, `SIGN(x)` | 单参有限数，无效返回 `null` |
| 数学 | `ROUND(x, digits=0)` | `digits` 钳位 `0..10` 并截断取整 |
| 数学 | `MIN(...args)`, `MAX(...args)` | 展平数字/数组；空输入返回 `null` |
| 数学 | `CLAMP(x, min, max)` | `Math.max(min, Math.min(max, x))`，任一无效返回 `null` |
| 数学 | `SQRT(x)`, `POW(base, exp)` | `x < 0` 或非有限结果返回 `null` |
| 数学 | `LOG(x, base?)` | 省略 `base` 为自然对数 `ln(x)`；`x <= 0`、`base <= 0` 或 `base === 1` 返回 `null` |
| 条件/空值 | `IF(cond, whenTrue, whenFalse)` | 真值分支选择；`boolean` 原样返回，否则转有限数 |
| 条件/空值 | `COALESCE(...args)` | 返回首个可转为有限数的参数，全空返回 `null` |
| 条件/空值 | `ISNULL(x)` | `x === null \|\| x === undefined \|\| (typeof x === 'number' && !Number.isFinite(x))` 返回 `boolean` |
| 条件/空值 | `SAFE_DIV(a, b, fallback=null)` | 分母为 `0`/无效或结果非有限时返回 `fallback` |
| 统计 | `AVG(...args)`, `MEDIAN(...args)`, `STDDEV(...args)` | 展平有限数（`STDDEV` 为总体标准差 `sqrt(mean((v-mean)^2))`）；空输入返回 `null` |
| 统计 | `SUM(...args)`, `COUNT(...args)` | 展平有限数；**空输入均返回 `0`** |
| 统计 | `RATE(...args)` | `count(v > 0) / length`；空输入返回 `null` |
| 统计 | `TRIMMED_AVG(...args)` | 排序后若 `length >= 3` 剔除首尾各 1 个再求均值；空输入返回 `null` |
| 统计 | `RECENT_AVG(values, count=3)` | 取 `values` 末尾 `max(1, trunc(count))` 项均值；空输入返回 `null` |
| 统计 | `PERCENTILE(values, p)` | `p` 钳位 `0..100`，线性插值分位数；空输入返回 `null` |
| 统计 | `WEIGHTED_AVG(values, weights)` | 仅计入 `v` 有限且 `w > 0` 的配对项；总权重 `<= 0` 返回 `null` |
| 归一化 | `NORM(x, min, max)` | `clamp(((x - min) / (max - min)) * 100, 0, 100)`；`max === min` 返回 `null` |
| 归一化 | `MAP_RANGE(x, inMin, inMax, outMin, outMax)` | 线性映射；`inMax === inMin` 时返回 `outMin` |

### 9.3 各命名空间变量目录与数据来源 (`dataSources.ts` / `rankings.ts` / `npOpr.ts` / `predictCycleTime.ts`)
- **自定义字段数值解析 (`resolveCustomFieldNumericValue`)**：`boolean` → `1/0`；`select` 匹配 `options[].value` 的 `numericValue`；`multi_select` 对选中项 `numericValue` 求和（无权重项返回 `null`）；字符串 `'true'`/`'false'` 或 `Number(...)`。
- **聚合入队 (`TEAM` 下 `cf.*` 与 `match_cf.*`)**：跳过 `isDeleted || isBroken` 场次。`match_cf.<key>` 为该队所有有效场次数值数组 `number[]`（供 `MEDIAN`/`RECENT_AVG` 等使用）；`cf.<key>` 按字段定义 `aggregationMode`（`avg`/`median`/`max`/`min`/`sum`/`last3`/`trimmed_avg`/`stddev`/`rate`）聚合为标量。
- **内置命名空间字段**：
  - `match.*` (`MATCH` 目标)：`autoScore`, `teleopScore`, `endgameScore`, `totalScore`, `autoBalls`, `autoCyclesCount`, `teleopCyclesCount`, `autoLeave`, `autoPark`, `teleopPark`, `flowerNectars`, `flowerBottomBonusCount`, `flowerPollens`, `gardenBalls`, `isBroken`, `autoCycleTime`, `teleopCycleTime`, `predictCycleTime`（后两者等价，取自 `calcMatchPredictCycleTime`：`>= 5` 个 `<= 120s` 有效间隔去最快 1 次取接下来 4 次均值）。
  - `match.*` (`TEAM` 目标，来自 `RankingRow`)：`avgAutoScore`, `avgTeleopScore`, `avgEndgameScore`, `avgRating`, `maxScore`, `matchCount`, `brokenCount`, `avgTipsPerMatch`, `teleopParkRate`, `avgMobilityRpPts`, `avgFlowerNectars`, `avgFlowerBottomBonus`, `avgFlowerPollens`, `avgGardenBalls`, `descoreRate`, `g410FoulRate`, `autoCycleTime`, `autoCycleMatches`, `teleopCycleTime`, `predictCycleTime`, `predictCycleMatches`, `predictCycleSpread`, `estimatedMaxCycles`（基于 90s 有效窗口推算）, `minCycles`, `cycleVariance`。
  - `opr.*` (`TEAM` 目标，来自 `calculateEventNpOpr`)：`np` (`spNpOpr`), `rawNp` (`rawNpOpr`), `auto`, `teleop`, `endgame`, `delta`, `confidenceScore`, `officialMatches`, `brokenExcluded`。
  - `official.*` (`TEAM` 目标)：`advancementPoints`, `advancementRank`。
  - `pit.*` (`PIT` & `TEAM` 目标)：`weightLbs`, `claimedAutoScore`, `claimedTeleopCycles`, `claimedTeleopScore`, `claimedEndgameScore`, `claimedTotalScore`, `hasColorSensor`, `hasDescoreMech`, `hasApriltagVision`。
  - `pit_cf.*` (`PIT` & `TEAM`) / `cf.*` (`MATCH`/`PIT`/`TEAM`) / `formula.*`（同层或下层已求值公式结果）。

### 9.4 接口契约

#### `GET /api/events/{eventId}/custom-fields`
- **说明**：赛事成员查询赛事下所有自定义字段与公式定义（按 `order_seq ASC, created_at ASC`）。
- **Response**：`CustomFieldDefinition[]`
  - 错误码：`403` (`"Not a member of this event"`)

#### `POST /api/events/{eventId}/custom-fields`
- **说明**：Host 新增自定义字段或公式定义（校验 `eventId + target + fieldKey` 唯一性；`formula` 执行 AST + 跨层 + 3-color DFS 环检测并写入 `dependenciesJson`；非 `formula` 清空 `formulaExpr`/`dependenciesJson`）。
- **Request**：`Body: CustomFieldDefinition`
- **Response**：`201` -> `CustomFieldDefinition`
  - 错误码：`400` (`"Invalid JSON body"` / `"Field name is required"` / `"Field name cannot exceed 100 characters"` / `"Invalid target: must be 'MATCH', 'PIT', or 'TEAM'"` / `"Invalid fieldType: ..."` / `"TEAM custom fields must have fieldType 'formula'"` / `"Field key must contain only letters, numbers, and underscores (max 100 chars)"` / `"Field key '...' already exists for target ..."` / `"Description cannot exceed 300 characters"` / `"configJson cannot exceed 8192 bytes"` / `"configJson must be a valid JSON object"` / `"Invalid aggregationMode: ..."` / `"Invalid displayFormat: ..."` / `FormulaValidationErrorResponse`), `403` (`"Only event host can manage custom fields"`), `404` (`"Event not found"`)

#### `PUT /api/events/{eventId}/custom-fields/{id}`
- **说明**：Host 部分更新现有自定义字段或公式定义（`target` 与 `fieldKey` 不可变更；仅对 JSON 请求体中显式传入的字段执行更新，未传字段保留库内原值不被覆写为 `null`；修改时重新执行校验与全赛事 DAG 环检测）。
- **Request**：`Path: { eventId: string; id: string }`, `Body: Partial<CustomFieldDefinition>`
- **Response**：`CustomFieldDefinition`
  - 错误码：`400` (同 `POST` 参数及 `FormulaValidationErrorResponse`), `403` (`"Only event host can manage custom fields"`), `404` (`"Event not found"` / `"Custom field not found"`)

#### `DELETE /api/events/{eventId}/custom-fields/{id}`
- **说明**：Host 删除指定自定义字段或公式定义。
- **设计取舍**：后端删除接口有意不硬拦截仍被其他公式引用的字段（前端弹窗通过 `findDependentFormulas` 给出依赖警告并由 Host 确认），以便赛事中快速清理废弃字段；运行期 `evaluateFormula` 将缺失字段安全求值为 `null`。
- **Response**：`{ success: true; id: string }`
  - 错误码：`403` (`"Only event host can manage custom fields"`), `404` (`"Event not found"` / `"Custom field not found"`)

---

## 10. CRDT 状态快照与关系表投影模块 (`CrdtRoutes` & TinyBase 10 表架构)

### 10.1 TinyBase `MergeableStore` 快照结构与 10 张表 Schema (`services/scoutingSync/crdtSchema.ts`)
- **快照 JSON 形态 (`[tablesStamp, valuesStamp]`)**：
  ```
  [
    [ { [tableId]: [ { [rowId]: [ { [cellId]: [primitiveVal, hlc?, hash?] }, hlc?, hash? ] }, hlc?, hash? ] }, hlc?, hash? ],
    [ { [valueId]: [primitiveVal, hlc?, hash?] }, hlc?, hash? ]
  ]
  ```
- **10 张受管表定义**（注意：`pit_records` 与 `scouting_records` 中 JSON 单元格名均为 **`rawDataJson`** 而非 `rawData`）：

| TinyBase `tableId` | `rowId` 格式 | 单元格 (`cellId: type`) | 投影目标 / 备注 |
| :--- | :--- | :--- | :--- |
| `scouting_records` | `record.id` | `id`, `eventId`, `scoutId`, `scoutName`, `matchNumber: number`, `teamNumber: number`, `autoScore: number`, `teleopScore: number`, `endgameScore: number`, `totalScore: number`, `notes`, `rawDataJson`, `isBroken: boolean`, `version: number`, `isDeleted: boolean`, `createdAt`, `updatedAt`, `authorPubKey`, `authorSig`, `hostSig` | 投影至 `scouting_records`，强制 `sync_status='SYNCED'`；`scoutId` 空回退 `'crdt_sync'`，`scoutName` 空回退 `'Scout'` |
| `pit_records` | `String(teamNumber)` | `id`, `eventId`, `teamNumber: number`, `scoutId`, `scoutName`, `robotName`, `drivetrainType`, `weightLbs: number`, `chassisSize`, `ballCompatibility`, `launcherType`, `flowerMechanism`, `hasColorSensor: boolean`, `hasDescoreMech: boolean`, `hasApriltagVision: boolean`, `odometryType`, `claimedAutoStrategy`, `claimedAutoScore: number`, `claimedTeleopCycles: number`, `claimedTeleopScore: number`, `claimedTeleopPark: boolean`, `claimedFlowerNectars: number`, `claimedFlowerBottomBonus: number`, `claimedFlowerPollens: number`, `claimedGardenBalls: number`, `claimedEndgameScore: number`, `claimedTotalScore: number`, `rawDataJson`, `version: number`, `isDeleted: boolean` | 投影至 `pit_scouting_records`（`KEY(event_id, team_number)`）；聚合 `pit_photo_keys` 写入 `photo_keys` |
| `pit_photo_keys` | `${teamNumber}::${photoKey}` | `teamNumber: number`, `photoKey: string`, `active: boolean`, `addedBy: string` | LWW-Element-Set（禁止 `delRow`）；若仅 `pit_photo_keys` 脏则直接 `UPDATE pit_scouting_records.photo_keys` |
| `team_tags` | `${teamNumber}::${normalizedTag}` | `id`, `eventId`, `teamNumber: number`, `tag`, `color`, `isPreset: boolean`, `active: boolean`, `createdBy` | `active=false` 时硬删 `team_tags`；`active=true` 时 `MERGE KEY(event_id, team_number, tag)` |
| `custom_fields` | `field.id` | `id`, `eventId`, `target`, `phase`, `name`, `fieldKey`, `fieldType`, `required: boolean`, `defaultVal`, `optionsJson`, `minVal: number\|""`, `maxVal: number\|""`, `stepVal: number\|""`, `unit`, `description`, `configJson`, `formulaExpr`, `aggregationMode`, `displayFormat`, `dependenciesJson`, `orderSeq: number`, `orderKey: string`, `isActive: boolean`, `isDeleted: boolean` | `isDeleted=true` 硬删；`orderSeq<=0` 时按 `orderKey` 排序生成稠密序号；写入前先删同 `(event_id, target, field_key)` 不同 `id` 冲突行；公式仅调用 `FormulaValidator.validate`（允许离线合环落库） |
| `schedules` | `series > 0 ? ${LEVEL}_S${series}_${matchNumber} : ${LEVEL}_${matchNumber}` | `id`, `eventId`, `matchNumber: number`, `tournamentLevel` (`'QUALIFICATION' \| 'PLAYOFF'`), `series: number`, `description: string`, `red1..blue2: number`, `scoreRedFinal: number\|""`, `scoreBlueFinal: number\|""`, `isDeleted: boolean` | `isDeleted=true` 硬删 `match_schedules`；否则 `MERGE KEY(event_id, match_number, tournament_level, series)`（`QUALIFICATION` 下 `series` 强归 `0`） |
| `assignments` | `series > 0 ? ${LEVEL}_S${series}_${matchNumber}_${station} : ${LEVEL}_${matchNumber}_${station}` | `id`, `eventId`, `matchNumber: number`, `tournamentLevel` (`'QUALIFICATION' \| 'PLAYOFF'`), `series: number`, `station`, `teamNumber: number`, `scoutId`, `scoutName`, `isDeleted: boolean` | `isDeleted=true` 硬删 `scout_assignments`；否则 `MERGE KEY(event_id, match_number, tournament_level, series, station)` |
| `member_identities` | `${userId}::${deviceId}` | `eventId`, `userId`, `deviceId`, `signingPubKeyHex`, `trustedAt: number`, `hostPubKey`, `hostSig` | **仅存快照，不投影至关系表**；供 `EcdsaRecordVerifier` 与前端 P2P 验签读取 |
| `pit_batteries` | `batteryId` | `id`, `eventId`, `label`, `tagColor`, `status`, `chemistry` (`'NIMH_12V'\|'SLA_12V'`), `voltageV: number`, `internalResistanceMOhm: number`, `loadedVoltageV: number`, `loadTestCurrentA: number`, `postChargeVoltageV: number`, `chargedAt: number`, `lastChargeDurationMin: number`, `lastChargedMah: number`, `lastMeasuredAt: number`, `skippedCooldown: boolean`, `baselineIrMOhm: number`, `postMatchVoltageV: number`, `cycleCount: number`, `lastMatchKey`, `statusChangedAt: number`, `cooldownMinutes: number`, `chargeTargetMinutes: number`, `healthGrade`, `notes`, `updatedBy`, `isDeleted: boolean` | **仅存快照（零 Flyway 迁移）**；全队协同可写，`CrdtProjectionService.sanitizePitBoxTables` 执行跨赛事隔离、字段长度与数值范围钳位及 64 行上限 |
| `pit_ops_state` | `'ops'` | `eventId`, `targetTeamNumber: number`, `delayOffsetMin: number`, `manualCurrentMatchNum: number`, `avgMatchIntervalMin: number`, `manualTargetEpochMs: number`, `autoPredictEnabled: boolean`, `updatedBy`, `updatedAt: number` | **仅存快照（零 Flyway 迁移）**；全队协同可写，仅保留 `rowId='ops'`，后端钳位 `delayOffsetMin ∈ [-60,180]`、`autoPredictEnabled`（缺省 `true`）等边界 |

### 10.2 接口契约

#### `GET /api/events/{eventId}/crdt-state`
- **说明**：赛事成员获取 `event_crdt_state` 中的 TinyBase `MergeableStore` 快照（不存在时不自动回填，返回 `exists: false`）。
- **Response**：`{ exists: boolean; eventId: string; hostEpoch: number; snapshotRevision: number; snapshot: unknown[] | null; updatedAt: string | null }`
  - 错误码：`400` (`{ error: "Invalid eventId" }`), `403` (`"Not a member of this event"`)

#### `PUT /api/events/{eventId}/crdt-state`
- **说明**：保存 `snapshot` 至 `event_crdt_state` 并按 `dirtyRows`（或 `fullProjection === true`，或首次写入且 `dirtyRows` 为空）事务投影至关系表。
  - **Epoch / Revision、服务端 HLC 合并与 Host 独占抬升规则 (`CrdtProjectionService.java`)**：
    - `requestedEpoch = Math.max(1, hostEpoch)`；若 `< DB.hostEpoch` 返回 `409 (stale_epoch)`。
    - **非 Host 严禁抬升 `hostEpoch`**：当 `eventHostId` 为本机已设密注册账号（`isRegisteredUserWithPassword(eventHostId) == true`）且请求方非该 Host（`!callerUserId.equals(eventHostId)`）时，若 `requestedEpoch > currentEpoch` 直接拒绝并返回 `403 Forbidden`（`"Only the event host can advance hostEpoch"`），防止普通成员恶意抬高纪元锁死真 Host（`409`）。
    - 若 `requestedEpoch == DB.hostEpoch && snapshotRevision > 0 && snapshotRevision < DB.snapshotRevision` 返回 `409 (stale_revision)`（有意保留 `snapshotRevision === 0` 无版本写入与同修订号并发写入兼容既有调用）。
    - **并发同版本自动合并推进与显式空签名擦除**：在非 Host 净化后、写库与关系投影前，对 `previousSnapshotEl` 与入站快照执行 `mergeTinyBaseSnapshotsByHlc`（`scouting_records` 与 `member_identities` 为防止撕裂 ECDSA 签名采用**整行原子择优**；其余 8 张表按单元格 TinyBase 16 字符 HLC 合并，平局 `>= 0` 以入站为准兼容静态 HLC 测试夹具）。清除 `authorPubKey`/`authorSig`/`hostSig`（如账号合并、迁入/迁移、重定基与去重墓碑化）时严禁仅删 JSON 键，必须在更新的服务端 HLC 下显式盖章 `""` 空串，避免 TinyBase `applyMergeableChanges` 忽略缺失键而残留旧签名。若为同 `hostEpoch` 同 `snapshotRevision (>0)` 并发写入或从旧快照补回了任何缺失/较新单元格，将 `effectiveRev` 推进至 `existing.snapshotRevision + 1` 并在响应返回 `merged: true`。
    - **纯 HTTP 局域网无 WebCrypto 自签兼容（`recordSignature.ts#sanitizeIncomingCrdtSyncBody`）**：当非 HTTPS 局域网终端无法使用 WebCrypto 时，Host 在 `isHostMode && boundSenderUserId && scoutId === boundSenderUserId && !authorPubKey && !authorSig` 且不改变既有记录作者的前提下，接受本人未签名 `scouting_records` 并以 Host 设备 ECDSA 密钥代签写入本地 `store`（同时从入站克隆载荷剥离未签名原件），冒用他人 `scoutId` 或篡改作者仍直接拒绝。
    - **关系表 `version` LWW 守卫与复合键 PK 碰撞自愈**：`projectScoutingRecords` 与 `projectPitAndPhotos` 均跳过 `incomingVersion < existingDbVersion` 的降级覆写（`>=` 正常放行以支持同版本跨端 Pit 合并投影）；`pit_scouting_records`、`team_tags`、`match_schedules`、`scout_assignments` 在按复合唯一键 `MERGE` 前通过 `resolveSafeCompositeRowPk` 消除跨赛事或同赛事异键的主键 `id` 碰撞，避免整包事务 `500` 回滚。
    - **前端卸载增量与 `409` 自愈 (`prometheus-sync/crdt/*`)**：`crdtApi.saveCrdtState` 在 JSON UTF-8 体积 `> 60 KiB` 时自动将 `keepalive` 降级为 `false`（规避 Fetch 64 KiB 硬上限同步抛 `TypeError`）；`crdtPersistence` 在 `keepalive: true` 且服务端已有基准快照（`snapshotRevision > 0`）时仅裁剪脏行子树并附带 `isDelta: true`，并在 `pagehide`/`visibilitychange(hidden)` 提前刷盘；收到 `409 stale_revision` 时先回退乐观 `+1` 并触发 `hydrateFromH2()` 合并远端快照后再重排 `scheduleFlush()`（`MAX_STALE_RETRIES = 3`）；收到 `200 { merged: true }` 时异步回拉 `hydrateFromH2()` 吸收对端并发单元格。前端 `hydrateAndBindEventCrdt` 在 `h2Res.loaded === true` 时仅将版本化表（`scouting_records`、`pit_records`）中严格更高 `version` 的关系表行反向合入 CRDT 并自动补签因改 `scoutId`/过户清空签名的本人记录，不复活无版本号表或高版本软删墓碑。
    - 首次写入（`existing == null`）：`effectiveRev = Math.max(1L, snapshotRevision)`（即使传入 `0` 也返回 `1`）；新纪元跃迁（`requestedEpoch > existing.hostEpoch`）：`effectiveRev = Math.max(snapshotRevision, existing.snapshotRevision + 1)`。
  - **非 Host 快照强一致净化与只读表隔离（`member_identities`、`scouting_records`、`custom_fields`、`schedules`、`assignments`、`team_tags`、`pit_records`）**：
    - `member_identities`：当 `eventHostId` 为本机已设密注册账号时，严禁非 Host 成员注入自签名 Host 主密钥引导锚点（仅在从机冷备库 `eventHostId` 为无密码占位符且尚未钉住任何 Host 公钥时，允许引导唯一一条合法自签名 Host 锚点）；非 Host 仅可写入本人的无 `hostSig` 设备公钥行（`userId === callerUserId` 且不覆盖已有 `hostSig`）或经可信 Host 公钥有效背书（`SP27_ID_V1` 验签通过）的身份行；篡改或省略他人既有身份锚点自动回滚为库内可信行。
    - `scouting_records`：对快照内全部行执行作者归属、跨赛事 `id` 隔离（即使 Host 亦不可通过 CRDT 投影跨赛事劫持既有 `scouting_records.id`）与 ECDSA 验签；伪造新增行或跨赛事冲突行被剥离/跳过投影，篡改或省略他人已有行自动回滚为库内可信行并裁剪 TinyBase Stamp 哈希。
    - Host 独占配置表（`custom_fields`、`schedules`、`assignments`）：在权威 Host 本机库（`!isHost && hostIsRegisteredLocalUser`）中，非 Host 成员对这三张表的任意增删改均被回滚至库内最新可信快照并跳过关系表投影。
    - `team_tags`：在权威 Host 本机库上对非 Host 强制执行创建者删改隔离（不可删除他人创建的标签、不可伪造 `isPreset` 或冒充他人 `createdBy`、不可超越单队 15 标签上限及字符白名单，超限/越权行回滚至既有快照并同步跳过关系表越权删除）。
    - `pit_records`：非 Host 在权威 Host 本机库上不得将他人提交的 Pit 记录标记为 `isDeleted = true`（越权软删回滚为原记录）。
  - **设计取舍与有意边界（CRDT 离线协作模型）**：
    - **冷备副本例外 (`!hostIsRegisteredLocalUser`)**：当赛事由 `POST /api/events/external-sync` 同步进只读备机（`events.host_id` 为无密码占位符），允许授权事件成员将远端 P2P `Host Takeover` 产生的高 `hostEpoch` 与配置快照镜像写入本地备机，保证备机跨主切换与接管后不与远端主库分裂。
    - **Pit 侦察与备战展台协同写入**：与 `PitScoutRoutes` 一致，`pit_records` 与 `pit_photo_keys` 允许同赛事侦察员协作增补展位信息与照片，仅禁止非 Host 软删除他人 Pit 记录；`pit_batteries` 与 `pit_ops_state` 沿用 `member_identities` 的零 Flyway 快照持久化策略（全队协同可写，后端入库前执行 `sanitizePitBoxTables` 数值钳位与行上限清理；CAD 二进制模型与 DOF 关节配置刻意不进入 CRDT）。
    - **CRDT 离线公式环容错**：`projectCustomFields` 对离线同步的公式强制校验语法、注入、DoS 与命名空间白名单，但有意容忍多端离线编辑合入的潜在公式环并落盘持久化（前端求值器运行期通过 `CIRCULAR_DEPENDENCY_RUNTIME` 安全降级，避免单条坏公式阻塞整包 CRDT 同步）。
  - **Pit 投影归一化**：`projectPitAndPhotos` 写入 `pit_scouting_records` 前统一调用 `PitScoutRoutes.normalizePitRecord` 执行 BIOBUZZ 终局与总分归一化。
  - **`dirtyRows` 键名**：必须严格使用 snake_case（`scouting_records`, `pit_records`, `pit_photo_keys`, `team_tags`, `custom_fields`, `schedules`, `assignments`）。
- **Request**：`{ hostEpoch?: number; snapshotRevision?: number; fullProjection?: boolean; isDelta?: boolean; snapshot?: unknown[] | string; crdtSnapshotJson?: unknown[] | string; dirtyRows?: Record<string, string[]> }`
- **Response**：
  - `200 OK`: `{ saved: true, stale: false, merged: boolean, eventId, hostEpoch, snapshotRevision, projectedCounts: { pit_records, team_tags, custom_fields, schedules, assignments, scouting_records } }`
  - `409 Conflict`: `{ saved: false, stale: true, merged: false, error: 'stale_epoch' | 'stale_revision', eventId, hostEpoch, snapshotRevision }`
  - 错误码：`400` (`{ error: "Invalid eventId" | "Request body must be a JSON object" | "Invalid JSON body" | "snapshot array is required" }`), `403` (`"Not a member of this event"` / `"Only the event host can advance hostEpoch"`)

---

## 11. FTC 官方数据代理与晋级分汇算模块 (`FtcProxyRoutes` / `AdvancementCalculator` / `advancement.ts`)

> 所有 `/api/ftc/{season}/*/{eventCode}` 接口均要求：`season` 为 `2000..2100` 的整数，`eventCode` 匹配 `/^[A-Za-z0-9_-]{1,32}$/`；参数不合法返回 **`400` 纯文本**（如 `"Invalid season format"` / `"Invalid season"` / `"Invalid eventCode format"` / `"Invalid tournamentLevel"`，非 JSON），上游异常返回 `500 ({ error: string })`。
> 底层 `FtcApiClient` 内置 **45 秒内存 TTL 缓存**（`CACHE_TTL_MS = 45_000L`）与 `ETag` / `Last-Modified` HTTP `304` 协商缓存保护（上游 `404` 返回空 `{}`；其余非 `2xx` 抛出异常）；支持通过环境变量 `FTC_API_BASE_URL` / `FTC_API_USER` / `FTC_API_TOKEN` 覆盖默认官方端点与凭证（**环境变量优先于** `-Dftc.api.*` JVM 属性，见 `§14.4`）。

### `GET /api/ftc/{season}/matches/{eventCode}`
- **说明**：优先通过 FTC Events API v2.0 双通道 **`/v2.0/{season}/schedule/{eventCode}/qual/hybrid`** 与 **`/v2.0/{season}/schedule/{eventCode}/playoff/hybrid`** 拉取混合赛程（同时包含未开赛 `scores: null` 与已完赛比分、`series`、`description`、`startTime`、`station` 与 `onField`），并按请求来源强绑定归一化 `tournamentLevel`；当单通道返回空集或无有效已完赛比分（含混合接口仅下发赛程占位、或未指定 `tournamentLevel` 时 `qual/hybrid` 已有数据而 `playoff/hybrid` 尚空/未出分）时，自动补充回退至 `/v2.0/{season}/matches/{eventCode}`（必要时附带 `?tournamentLevel=playoff`）。自动过滤 `PRACTICE` 场次，将 `SEMIFINAL` / `FINAL` / `ELIM*` 统一归类为 `PLAYOFF`（保留 `rawTournamentLevel`），并计算净得分（`totalPointsNp = max(0, scoreFinal - opponentFoul)`）。结果按 `(tournamentLevel, series, matchNum)` 去重后按 `QUALIFICATION -> PLAYOFF -> OTHER`、`series ASC`、`matchNum ASC` 排序；`teams` 按 `Red1, Red2, Red3, Blue1, Blue2, Blue3` 排序。不支持 `BIOBUZZ_SYNTHETIC`/`SYNTHETIC` 合成数据。
- **设计取舍与有意边界**：
  - **为什么主用 `/schedule/{code}/{level}/hybrid` 而非 `/matches/{code}`**：官方 OpenAPI 契约（`docs/ftc-events-api-v2.0-openapi.json`）明确 `/matches/{code}` 仅含已出分历史场次且官方无参查询混杂 `PRACTICE`/`SEMIFINAL`/`FINAL`/`PLAYOFF` 标签，而 `/hybrid` 既包含未开赛赛程、又通过路径严格隔离 `qual` 与 `playoff`，同时保留 `/matches/{code}` 按通道补充回退以兼容混合赛程缺失比分、延迟更新或 Mock 测试场景。
  - **3 机联盟过滤 (`onField !== false`)**：Playoff 阶段联盟含第 3 顺位或替补机器人（`Red3`/`Blue3` 或轮休标记 `onField === false`）。赛程导入与 NP-OPR 求解先按 `station` 顺序排列再过滤 `onField !== false` 选取实际出场的 2 台机器（若不足 2 台则按站位顺延回填），避免将场边替补席机器误判为当场上场车。
  - **未开赛场次 (`scores: null`) 严格透传 `null`**：绝不将未完赛场次夹紧为 `0:0`；前端对账审计 (`audit.ts`)、排行榜 (`rankings.ts`)、NP-OPR (`npOpr.ts`) 与双端晋级算分 (`AdvancementCalculator.java` / `advancement.ts`) 均要求显式跳过 `scores === null` 的未开赛场次。
- **Request**：`Path: { season: number; eventCode: string }`, `Query: { tournamentLevel?: 'QUAL' | 'QUALIFICATION' | 'PLAYOFF' }`（大小写不敏感；`play*` 归一化为 `playoff`，其余归一化为 `qual`；缺省时并发/串行合并 `qual/hybrid` + `playoff/hybrid`）
- **Response**：
  ```ts
  interface FtcNormalizedMatch {
    matchNum: number;
    tournamentLevel: 'QUALIFICATION' | 'PLAYOFF' | string;
    rawTournamentLevel?: string;
    series: number;          // >= 0，QUALIFICATION 为 0
    description?: string;    // 最长 120 字符
    startTime?: string;
    actualStartTime?: string; // 来自官方 schedule/hybrid 或 matches 的实际开赛时间（若存在）
    scores: {
      red: { penaltyPointsCommitted: number; totalPointsNp: number; finalScore: number; totalTips?: number };
      blue: { penaltyPointsCommitted: number; totalPointsNp: number; finalScore: number; totalTips?: number };
    } | null;
    teams: Array<{
      teamNumber: number;
      alliance: 'Red' | 'Blue';
      station?: string;
      dq?: boolean;
      onField?: boolean;
      surrogate?: boolean;
      noShow?: boolean;
    }>;
  }
  type GetFtcMatchesResponse = FtcNormalizedMatch[];
  ```

### `GET /api/ftc/{season}/scores/{eventCode}`
- **说明**：获取 FTC 官方比赛详细小分（Score Breakdown 原始 JSON 对象）。
- **Request**：`Path: { season: number; eventCode: string }`, `Query: { tournamentLevel?: 'QUAL' | 'QUALIFICATION' | 'PLAYOFF' }`（缺省按 `qual` 请求）
- **Response**：`Record<string, unknown>`（FTC v2.0 `/v2.0/{season}/scores/{eventCode}/{level}` 响应体）

### `GET /api/ftc/{season}/teams/{eventCode}`
- **说明**：获取自动翻页聚合后的 FTC 官方参赛战队列表（最多翻页 20 页；跳过 `teamNumber <= 0`）。不支持 `BIOBUZZ_SYNTHETIC`/`SYNTHETIC` 合成数据。
- **Request**：`Path: { season: number; eventCode: string }`
- **Response**：
  ```ts
  interface FtcNormalizedTeam {
    teamNumber: number;
    nameFull: string;
    robotName: string;
    city: string;
    country: string;
  }
  type GetFtcTeamsResponse = FtcNormalizedTeam[];
  ```

### `GET /api/ftc/{season}/rankings/{eventCode}`
- **说明**：获取归一化后的 FTC 官方资格赛排名列表（`eventCode` 为 `BIOBUZZ_SYNTHETIC` / `SYNTHETIC` 时返回 16 支合成测试队伍排名）。
- **Request**：`Path: { season: number; eventCode: string }`
- **Response**：
  ```ts
  interface FtcNormalizedRanking {
    rank: number;
    teamNumber: number;
    sortOrder1?: number;
    sortOrder2?: number;
    sortOrder3?: number;
    sortOrder4?: number;
    sortOrder5?: number;
    sortOrder6?: number;
    wins?: number;
    losses?: number;
    ties?: number;
    qualMatchesPlayed?: number;
    dq?: number;
  }
  type GetFtcRankingsResponse = FtcNormalizedRanking[];
  ```

### `GET /api/ftc/{season}/awards/{eventCode}`
- **说明**：获取归一化后的 FTC 官方赛事奖项列表（支持 `BIOBUZZ_SYNTHETIC` / `SYNTHETIC` 合成测试数据）。
- **Request**：`Path: { season: number; eventCode: string }`
- **Response**：
  ```ts
  interface FtcNormalizedAward {
    teamNumber: number;
    name: string;
    series: number;
    awardId?: number;
  }
  type GetFtcAwardsResponse = FtcNormalizedAward[];
  ```

### `GET /api/ftc/{season}/alliances/{eventCode}`
- **说明**：获取归一化后的 FTC 官方季后赛联盟选队列表（支持 `BIOBUZZ_SYNTHETIC` / `SYNTHETIC` 合成测试数据）。
- **Request**：`Path: { season: number; eventCode: string }`
- **Response**：
  ```ts
  interface FtcNormalizedAlliance {
    number: number;
    captain: number;
    round1: number;
    round2?: number;
    round3?: number;
    backup?: number;
    name?: string;
  }
  type GetFtcAlliancesResponse = FtcNormalizedAlliance[];
  ```

### `GET /api/ftc/{season}/advancement/{eventCode}`
- **说明**：实时汇算赛事全部战队的 FTC 官方标准晋级分、晋级状态及顺延结果。若 `rankings` 为空但 `teams` 非空，则按队伍顺序构建默认 `rank = 1..N`。
- **设计取舍（真实 API 名额链、往站已晋级合并与无晋级赛事判定）**：
  - **名额解析优先级**（`FtcApiClient.fetchAdvancement` / `fetchOfficialAdvancementSlots`）：
    1. 显式 `?slots=<N>`（`N > 0`，`advancementSlotsSource = 'OVERRIDE'`）；
    2. `/v2.0/{season}/advancement/{eventCode}` 直出 `slots > 0`（`'OFFICIAL'`）；
    3. `/v2.0/{season}/advancement` 区域锦标赛分配表匹配 `rcmpEventCode` 的 `totalSlots > 0`（`'OFFICIAL'`）；
    4. 若 `advancesTo` 为单个赛事代码，查询 `/v2.0/{season}/advancement/{advancesTo}/source`（复用 45 秒数组缓存）：本场 `ownSlots > 0`（`'OFFICIAL'`）→ 同赛区其他已公布场次 `slots` 的众数/中位数参考值（`'SIBLING_API'`）；
    5. 若仍无正数名额：命中 `isOfficialNonAdvancing`（显式 `slots <= 0`、无 `advancesTo`、无晋级队）或缺失 `slots` 且 `isNonAdvancingEventType` 命中无晋级类型码（`0`/`1`/`6`/`7`/`10`–`15`/`17` 或对应关键词，绝不排除 Qualifier `2`、LeagueTournament `3`、Regional/State `4`、SuperQualifier `5`）直接返回 `[]`；否则回退默认 `4`（`'FALLBACK'`）。
  - **往站已晋级队伍提前合并**：只要 `advancesTo` 为有效单赛事代码，从 `/v2.0/{season}/advancement/{advancesTo}/source` 收集其他来源站（`advancedFrom != currentEventCode`）已获 `FIRST`（非 `declined`）晋级的队伍，深拷贝合并为 `ALREADY_ADVANCING`（`criteria: "Advanced from <eventCode>"`），避免赛前/赛中误把已晋级队伍重复算入本场有效晋级名额。
  - **未开赛全零 ranking 保护**：当 `officialRankings` 非空且每队显式 `qualMatchesPlayed`/`matchesPlayed == 0`、无联盟/奖项/已完赛淘汰赛时，双端将 `qualPoints` 保持为 `0`（不伪造 `16..2` 分），仍保留 `advancementRank` 与有效名额顺延计数。
  - 前端 `RankingsTable` 与 `RankingsTableToolbar` 仅在存在非 `'NONE'` `advancementStatus` 时渲染行高亮、队号旁晋级徽章（区分 `已晋级` / `顺延晋级` / `晋级区` / `往站已晋级`）、名额来源汇总胶囊与“仅看已晋级”筛选；无晋级赛事完全保持原样照常显示。
  - `records.ts#fetchRecords` 在调用方省略 `ftcYear`/`ftcEventCode` 时自动从 `useEventStore()` 补齐，且 `TeamDetailView` 进入已加载赛事详情时不再误清空 `officialMatches`/`officialAdvancement`。
  - 负队号双端统一夹紧丢弃；字段同时兼容 FTC API 原始 PascalCase 与前端归一化 camelCase。
- **Request**：`Path: { season: number; eventCode: string }`, `Query: { slots?: number }`（可选覆盖官方晋级名额；**非整数或 `<= 0` 时静默忽略**并回退至官方 `/v2.0/{season}/advancement/{eventCode}` 的 `slots`，再回退默认 `4`）
- **Response**：
  ```ts
  interface AdvancementBreakdown {
    qualPoints: number;
    alliancePoints: number;
    playoffPoints: number;
    awardPoints: number;
  }

  interface TeamAdvancementEntry {
    teamNumber: number;
    advancementRank: number;
    totalAdvancementPoints: number;
    qualRank: number;
    qualPoints: number;
    alliancePoints: number;
    playoffPoints: number;
    awardPoints: number;
    advancementStatus: 'ADVANCING' | 'BUBBLE' | 'COMPETING' | 'ALREADY_ADVANCING' | 'DECLINED' | 'INELIGIBLE';
    rolledDown: boolean;
    declined?: boolean;             // 仅当 declined === true 时序列化
    officialStatus?: string;        // 原始 FTC API 状态（如 'FIRST'、'ALREADY_ADVANCING'、'INELIGIBLE'；'ALREADY_ADVANCED' 归一化为 'ALREADY_ADVANCING'）
    advancementSlot?: number;       // 仅当 > 0 时序列化
    advancementSlots?: number;      // 本场解析后的有效晋级名额（> 0 时序列化）
    advancementSlotsSource?: 'OFFICIAL' | 'SIBLING_API' | 'FALLBACK' | 'OVERRIDE';
    advancementCriteria?: string;   // 仅当非空时序列化
    advancesTo?: string;            // 仅当官方返回非空 advancesTo 时序列化
    breakdown: AdvancementBreakdown;
  }
  type GetFtcAdvancementResponse = TeamAdvancementEntry[];
  ```

### FTC 晋级积分与顺延规则契约（Java + TS 双端必须严格同步）
> [!IMPORTANT]
> 后端 `AdvancementCalculator.java` 与前端 `frontend/src/utils/analytics/advancement.ts` **同时实现了以下完整算法**（前端用于离线/实时重算，后端用于 `/api/ftc/{season}/advancement/{eventCode}`）。修改任意一方计分、平分或顺延逻辑时，**必须同步修改另一端**。

1. **Qualification Phase Performance Points (`qualPoints`, `2..16`)**：
   - 常数 `ALPHA = 1.07`；若 `totalTeams <= 0 || rank <= 0` 返回 `0`，`totalTeams === 1` 返回 `16`。
   - 公式：`ceil( invErf(clamp((N - 2*rank + 2) / (ALPHA * N), -0.999999, 0.999999)) * (7 / invErf(1 / ALPHA)) + 9 )`，结果夹紧至 `[2, 16]`（`erf` 采用 Abramowitz & Stegun 7.1.26，`invErf` 采用 Winitzki 初值 + 2 轮 Newton-Raphson）。
2. **Alliance Selection Results Points (`alliancePoints`)**：
   - `totalAlliances = alliances.length >= 2 ? max(alliances.length, maxSeed) : max(4, maxSeed)`。
   - Captain 与 Round 1 Pick：`max(0, 21 - seed)`。
   - Round 2 Pick（蛇形逆序）：`max(0, 21 - (2 * totalAlliances - seed + 1))`。
   - Round 3 Pick：`max(0, 21 - (2 * totalAlliances + seed))`。
3. **Playoff Advancement Points (`playoffPoints`)**：
   - 仅统计 `tournamentLevel` 为 `'PLAYOFF' | 'SEMIFINAL' | 'FINAL'` 且已完赛（`scores !== null` 且红蓝得分非负）的场次，结合非个人/非评审类奖项（`Winner = 40`, `Finalist = 20`, `3rd = 10`, `4th = 5`）。Finals 识别同时支持 `description` 关键词与 `rawTournamentLevel === 'FINAL'`。
   - 双败淘汰赛通过 `description` 含 `upper bracket`/`lower bracket`/`final bracket` 识别：进入 Finals 的队伍按 `officialWinnerTeams`/`officialFinalistTeams` 或胜场决出 `40`/`20`；未进 Finals 的队伍优先匹配官方 3rd/4th 奖项，若 Finals 未开赛则胜场 `> 0` 暂定 `20` 否则 `5`；双败已进 Finals 时按最高淘汰轮次 `tierIndex 0 -> 10, tierIndex 1 -> 5`，单败/兜底则胜场 `> 0 -> 10` 否则 `5`。
4. **Judged Team Award Points (`awardPoints`, Rule A215)**：
   - 排除 `dean` / `compass` / `promote` / `volunteer` / `safety`。
   - **Inspire / 启迪**：1st=`60`, 2nd=`30`, 3rd=`15`。
   - **其他官方评审团队奖**（Think, Connect, Innovate, Design, Motivate, Control, Sustain, Reach, Judges' Choice 及对应中文名）：1st=`12`, 2nd=`6`, 3rd=`3`。
   - 若 `series <= 1` 但奖项名含 `2nd`/`second`/`finalist`/`第二`/`第2` 或 `3rd`/`third`/`第三`/`第3`，自动修正 `effectiveSeries` 为 `2` 或 `3`。
   - **Rule A215**：单支队伍单场赛事仅取最高一项评审奖项积分（`max(awardPoints, pts)`）。
5. **Table 4-2 排序与平分规则（7 级降序 + 队号升序兜底）**：
   1. `totalAdvancementPoints` (`qual + alliance + playoff + award`) 降序
   2. `awardPoints` 降序
   3. `playoffPoints` 降序
   4. `alliancePoints` 降序
   5. `qualPoints` 降序
   6. `tiebreakerSort1`（来自 `rankings.sortOrder1`）降序
   7. `tiebreakerSort2`（来自 `rankings.sortOrder2`）降序
   8. `teamNumber` 升序
6. **状态与顺延逻辑 (`applyAdvancementStatuses`)**：
   - 跳过资格判定：`rawStatus === 'ALREADY_ADVANCING'`（或 `'ALREADY_ADVANCED'`）-> `'ALREADY_ADVANCING'`；`'INELIGIBLE'` -> `'INELIGIBLE'`；`declined === true` -> `'DECLINED'`。
   - 若未显式传 `?slots=` 且官方列表含有效 `FIRST` 记录，优先按官方 `FIRST` 标记分配 `ADVANCING`（最多 `slots` 个），随后按积分排序顺延补足剩余名额；`rolledDown = (advancementSlot > slots) || (advancementRank > slots)`。
   - 剩余未跳过且未晋级队伍中，前 **2** 名标记为 `'BUBBLE'`，其余标记为 `'COMPETING'`。

---

## 12. AI Copilot 配置、连通性探测、实时语音与多会话模块 (`AiRoutes` / `routes/ai/*`)

> 路由入口由 `AiRoutes` 协调注册，具体实现拆分为 `AiProfileRoutes`（配置档案与旧版 `/ai-settings`）、`AiStreamAndProbeRoutes`（连通性探测与流式/非流式对话）、`AiThreadRoutes`（多会话线程与旧版 `/ai-chat`）、`AiVoiceRoutes`（全双工实时语音中继 `WS /ws/ai/voice` 与语音识别 `POST /api/ai/audio/transcribe`）、`AiUrlGuard`（HTTP/WS SSRF 校验与 Key 脱敏）及 `AiSchemaBootstrap`（幂等建表自愈）。

```ts
interface AiProviderProfile {
  id: string;
  userId?: string;
  name: string;
  presetId: string;
  protocol: 'OPENAI' | 'GEMINI' | 'ANTHROPIC';
  apiKeyEncrypted: string; // 响应中始终脱敏：长度 > 6 时为 "<前2字符>****************<后4字符>"，1..6 时为 "****"，无密钥为 ""，主密钥丢失解密失败为 "ERR_KEY_LOST"
  hasApiKey: boolean;
  baseUrl: string;
  modelName: string;
  customModels: string[];
  customModelsJson?: string;
  systemPrompt: string;
  temperature: number;     // 默认 0.4
  maxTokens: number;       // 默认 4096 (<= 0 时重置为 4096)
  enableThinking: boolean; // 默认 false（可在前端聊天栏按次切换 off/low/medium/high）
  thinkingBudget: number;  // 默认 4096 (< 1024 时重置为 4096；按次覆盖支持 0 关闭)
  anthropicVersion: string;// 默认 '2023-06-01'
  maxContextMsgs: number;  // 默认 16 (<= 0 时重置为 16)
  proxyHost: string;
  proxyPort?: number | null;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

interface AiSettings { // 旧版兼容模型
  userId?: string;
  provider: 'OPENAI' | 'GEMINI' | 'ANTHROPIC';
  apiKeyEncrypted: string; // GET 响应中脱敏
  modelName: string;
  systemPrompt: string;
  proxyHost: string;
  proxyPort: number | null;
  baseUrl?: string;
  createdAt?: string;
  updatedAt?: string;
}
```

### `GET /api/users/{userId}/ai-profiles`
- **说明**：获取当前用户的多 AI 服务商配置档案列表（若尚无新档案但有旧版 `ai_settings`，自动迁移生成 `migrated-<uuid>`；API Key 自动脱敏）。
- **Request**：`Path: { userId: string }`（必须等于当前登录 `userId`）
- **Response**：`AiProviderProfile[]`
  - 错误码：`403` (`"Cannot access AI profiles of another user"`)

### `POST /api/users/{userId}/ai-profiles`
- **说明**：创建或更新 AI 服务商配置档案。
  - **归属与列宽安全**：若客户端传入 `id`（先 `trim()`，上限 `128` 字符）且该 `id` 在全局已存在但 `user_id != sessionUserId`，直接返回 `403`；`UPDATE` 严格限定 `WHERE id = :id AND user_id = :userId`。校验 `baseUrl`（<=500）与 `proxyHost`（<=255，`AiUrlGuard.isSafeProxyHost`）、`proxyPort`（`1..65535`）、`temperature`（`[0, 2]`），拒绝 `apiKey`/`anthropicVersion` 中的 CR/LF 控制字符，并对 `name`（120）、`presetId`（48）、`modelName`（200）、`anthropicVersion`（32）安全截断。
  - **Key 解析、密文损坏拦截与沿用**：优先读取 `body.apiKey`，其次 `body.apiKeyEncrypted`；当更新已有档案但库内密文不可解密（`!AiUrlGuard.isDecryptableEncryptedKey`）时，若请求未提供有效新明文（空串、脱敏占位符或 `"ERR_KEY_LOST"`，且非显式 `clearApiKey === true` 本地免密清除），强制返回 `400 ("Saved API key could not be decrypted; please re-enter your API key")` 严禁静默覆盖或保留坏密文；当库内密文完好且提交值为空或非 `"ERR_KEY_LOST"` 的脱敏占位符（`***` / `****`）时沿用原加密 Key；仅当 `protocol === 'OPENAI'` 且 `baseUrl` 为 Loopback 地址时允许免 Key（`""`）或通过 `clearApiKey: true` 清除。
  - **默认值与激活**：新建 `GEMINI` 档案且 `customModels` 为空时自动填充 `["gemini-flash-latest", "gemini-pro-latest", "gemini-flash-lite-latest"]`。若 `isActive === true`、用户尚无任何档案、或更新当前激活档案且请求体未显式传 `isActive` 字段，则自动设为唯一激活档案。
- **Request**：
  ```ts
  interface SaveAiProfileBody {
    id?: string;
    name?: string;
    presetId?: string;
    protocol: 'OPENAI' | 'GEMINI' | 'ANTHROPIC';
    apiKey?: string;
    apiKeyEncrypted?: string;
    clearApiKey?: boolean;
    baseUrl?: string;
    modelName?: string;
    customModels?: string[];
    systemPrompt?: string;
    temperature?: number;
    maxTokens?: number;
    enableThinking?: boolean;
    thinkingBudget?: number;
    anthropicVersion?: string;
    maxContextMsgs?: number;
    proxyHost?: string;
    proxyPort?: number | null;
    isActive?: boolean;
  }
  ```
- **Response**：`AiProviderProfile`
  - 错误码：`400` (`{ error: "Request body must be a JSON object" | "Invalid JSON body: ..." | "Invalid profile fields: ..." | "Missing profile payload" | "Unsupported AI protocol: ..." | "Forbidden baseUrl: SSRF protection blocked access" | "API Key is required for non-local AI provider profile" }`), `403`, `500`

### `POST /api/users/{userId}/ai-profiles/{profileId}/activate`
- **说明**：将指定 AI 配置档案设为当前用户的唯一激活档案。
- **Request**：`Path: { userId: string; profileId: string }`
- **Response**：`{ success: true; activeProfileId: string }`
  - 错误码：`403`, `404` (`{ error: "AI profile not found" }`)

### `DELETE /api/users/{userId}/ai-profiles/{profileId}`
- **说明**：删除指定 AI 配置档案；若删除的是当前激活档案，自动激活剩余列表中的第一个档案；否则返回当前激活档案 ID（或 `null`）。
- **Request**：`Path: { userId: string; profileId: string }`
- **Response**：`{ success: true; nextActiveProfileId: string | null }`
  - 错误码：`403`, `404` (`{ error: "AI profile not found" }`)

### `GET /api/users/{userId}/ai-settings` & `POST /api/users/{userId}/ai-settings`（旧版兼容）
- **说明**：读取或保存旧版按 `provider`（`OPENAI | GEMINI | ANTHROPIC`）存储的 `AiSettings`（Key 脱敏与沿用规则同上，但不支持免 Key；`POST` 同样强制执行 `baseUrl` / `proxyHost` SSRF 校验、`proxyPort` `1..65535` 校验及 Key CR/LF 校验）。
- **Response (`GET`)**：`AiSettings[]`；**Response (`POST`)**：`{ success: true }`
  - 错误码：`400` (`{ error: "Invalid JSON body..." | "Invalid JSON body or missing provider" | "API Key is required for new provider configuration" | "Forbidden baseUrl: SSRF protection blocked access" | "Forbidden proxyHost: SSRF protection blocked access" }`), `403`, `500`

### `POST /api/ai/test-connection`（别名：`GET /api/ai/test-connection`、`POST /api/ai/models`）
- **说明**：测试 AI 服务商连通性并在线拉取可用模型列表（支持 `OPENAI`、`GEMINI`、`ANTHROPIC`；当未传明文 `apiKey` 且按协议归一化比对 `AiUrlGuard.isTrustedSavedUrl(customBaseUrl, savedBaseUrl, protocol)` 为真时——包括库内或请求 `baseUrl` 为空回退协议默认基址及尾部斜杠 `/` 差异——允许解密已存 Key，防止篡改远端宿主触发 SSRF 窃取 Key）。
  - **SSRF 安全边界（`AiUrlGuard.isSafeUrl` / `isSafeProxyHost`）**：仅允许 `http://` 或 `https://`（禁止 URL `userInfo` 与控制字符）；通过 `InetAddress.getAllByName` 校验全部解析记录；除显式放行本机 Loopback（`localhost`、`127.0.0.1`、`::1`、`0:0:0:0:0:0:0:1`）外，严禁访问其他 Loopback（如 `127.0.0.2`）、局域网私网段（`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`）、CGNAT（`100.64.0.0/10`）、链路本地/云元数据地址（`169.254.0.0/16`、`fe80::/10`）、IPv6 ULA（`fc00::/7`）、IPv4-mapped IPv6（`::ffff:0:0/96`）、IPv4-compatible IPv6（`::/96`，按内嵌 `bytes[12..15]` IPv4 规则校验并拦截私网/元数据/回环段）、多播与未指定地址（`0.0.0.0/8`、`::`）；自定义 `proxyHost` 同样受 `isSafeProxyHost` 约束。
  - **HTTP 状态码约定**：参数或 SSRF 校验失败返回 HTTP `400`；进入上游 HTTP 探测后，即使上游返回错误或超时（8s 连接/请求超时），本接口 HTTP 状态码**始终返回 `200`**。
- **Request**：（支持 JSON Body 或同名 Query 参数）
  ```ts
  interface AiProbeRequest {
    profileId?: string;
    protocol?: 'OPENAI' | 'GEMINI' | 'ANTHROPIC';
    provider?: string; // protocol 的兼容别名
    baseUrl?: string;
    apiKey?: string;
    anthropicVersion?: string; // 默认 '2023-06-01'
    proxyHost?: string;
    proxyPort?: number | string;
  }
  ```
- **Response**：
  ```ts
  interface AiProbeResponse {
    success: boolean;
    modelsSupported?: boolean;
    statusCode?: number;
    latencyMs: number;
    models: string[];
    messageCode?: 'PROBE_AUTH_OK' | 'PROBE_REACHABLE_OK' | 'PROBE_MODELS_UNSUPPORTED' | 'PROBE_NEEDS_KEY' | 'PROBE_AUTH_FAILED' | 'PROBE_HTTP_ERROR';
    message?: string;
    error?: string;
  }
  ```
  - 错误码：`400` (`{ error: "Missing provider/protocol" | "Unsupported protocol: ..." | "Forbidden target URL: SSRF protection blocked access to private or metadata addresses" | "Invalid proxy port" }`)

### `POST /api/ai/chat`
- **说明**：执行非流式 AI 对话请求（当仅传旧版 `provider` 而未传 `profileId` 且未显式传 `enableThinking` 时自动关闭深度思考 `enableThinking = false`；若无正文返回 `"[No Content Returned]"`）。**与流式接口同样强制执行 `AiUrlGuard.isSafeUrl` / `isSafeProxyHost`、`temperature` (`[0, 2]`) 及严格 JSON 类型校验（非法类型返回 `400`）**。
- **Request**：
  ```ts
  interface AiChatBody {
    profileId?: string; // profileId 与 provider 二选一必填
    provider?: string;
    systemPrompt?: string;
    modelName?: string;
    temperature?: number;
    enableThinking?: boolean;   // 可选：按次覆盖档案深度思考开关（Gemini 显式下发 thinkingConfig.includeThoughts/thinkingBudget）
    thinkingBudget?: number;    // 可选：按次覆盖思考 Token 预算（>= 0；false+0 时 Gemini 自动降级 128/省略以兼容仅支持思考模型）
    reasoningEffort?: 'none' | 'minimal' | 'low' | 'medium' | 'high'; // 可选：OpenAI o1/o3/o4/gpt-5 reasoning_effort 映射
    messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  }
  ```
- **Response**：`{ reply: string }`
  - 错误码：`400` (`{ error: "Request body must be a JSON object" | "Invalid JSON format: ..." | "Missing provider or profileId" | "AI Settings not configured for provider: ..." }`), `401`, `500` (`{ error: string }`)

### `POST /api/ai/chat/stream`
- **说明**：执行三协议统一的 SSE（`text/event-stream; charset=UTF-8`）流式 AI 对话（显式设置 `AsyncContext.setTimeout(300_000L)`、含 15 秒 `: heartbeat` 保活、深度思考 `reasoning` 块、正文 `text` 块与 Token `usage` 统计；进入流式前及 `AiClient.chatStream` 拼接最终 endpoint 后均执行 `AiUrlGuard.isSafeUrl` 校验）。
- **Request**：同 `AiChatBody`
- **Response**：`200 text/event-stream; charset=UTF-8`
  ```ts
  // SSE 帧序列（三大协议适配器均统一输出 camelCase usage）：
  // : heartbeat
  // data: {"reasoning": string}
  // data: {"text": string}
  // data: {"usage": { promptTokens: number; completionTokens: number; totalTokens: number; thoughtsTokens?: number }}
  // data: {"error": string}
  // data: [DONE]
  ```
  - 错误码：`400` (`{ error: "Missing provider or profileId" | "AI Settings not configured..." | "Forbidden baseUrl: SSRF protection blocked access" }`), `401`
  - **前端兼容注意**：`useAiChatStream.ts` 解析 `usage` 时同时兼容 camelCase (`promptTokens`) 与 snake_case (`prompt_tokens`)，且采用 `requestAnimationFrame` 合并高频 delta。

### `WS /ws/ai/voice`
- **说明**：AI Copilot 原生全双工实时语音中继通道（Jetty WS 单帧上限 `2 MB`、空闲超时 `15 min`，每 20s 自动 Ping 保活）。建立连接后须在 **`10s`** 内发送首帧 `start` 完成 JWT 鉴权与档案绑定；后端在服务端解密 Key，按协议路由至：
  - Google Gemini Live (`BidiGenerateContent` v1beta，GA 默认 `gemini-live-1`，16kHz PCM16 上行 / 24kHz PCM16 下行)，或
  - Google Live Interactions API (`/v1beta/interactions/live`，当模型含 `duplex` 如 `gemini-live-duplex-1` 时自动切换，16kHz PCM16 上行 / 24kHz PCM16 下行)，或
  - OpenAI Realtime (`/v1/realtime`，GA 默认 `gpt-realtime` / 含 `preview` 模型自动附加 `OpenAI-Beta: realtime=v1`，24kHz PCM16 上下行)，
  并复用 `AiProxyResolver` 与 `AiUrlGuard.isSafeUrl` / `isSafeWebSocketUrl`。
- **Live 模型解析优先级 (`resolveEffectiveLiveModel`)**：
  1. `start.model` 非空时优先使用；
  2. 否则仅当 `profile.modelName` 含 `live` / `native-audio`（Gemini）或含 `realtime`（OpenAI）时继承；
  3. 否则回退至 `gemini-live-1`（Gemini）或 `gpt-realtime`（OpenAI）。
- **Gemini Live 1 / Duplex 1 / 4 Live 跨代兼容与设计取舍**：
  - **统一推理级别 (`thinkingLevel`) 与思考摘要 (`includeThoughts`)**：`gemini-live-1` 与 `gemini-4-live` 将低延迟对话与后台多步推演合并至统一端点。当 `start.thinkingLevel` 为 `'low'` / `'medium'` / `'high'` 时，向 `generationConfig.thinkingConfig` 下发对应大写 `thinkingLevel`（`"LOW" | "MEDIUM" | "HIGH"`）与 `includeThoughts: true`；当为 `'minimal'`（默认极速模式）或未指定时，**显式省略 `thinkingConfig`**，既保持最低首音延迟，也避免反代或旧端拒绝 `"MINIMAL"` 枚举。对旧版 `*-extended-thinking`（如 `gemini-3.8-live-extended-thinking`）自动钳位至 `LOW | MEDIUM | HIGH` 并附带 `includeThoughts: true`；对 `gemini-3.8-live` / `gemini-3.1-*` / `gemini-2.5-*` 等旧非思考模型严格省略 `thinkingConfig`。
  - **Duplex 1 双轨协议路由 (`GeminiLiveInteractionsRelaySession`)**：`gemini-live-duplex-1` 不支持 `BidiGenerateContent`，必须经由 `/v1beta/interactions/live` 建立会话：
    1. 建连发送 `{"event_type":"interaction.create","model":"gemini-live-duplex-1","store":false,...}`（强制 `store: false`，`generation_config.thinking_level` 为 `'low' | 'medium' | 'high'` 默认 `'medium'`，`speech_config: [{"voice": "<voice>"}]`，默认音色 `Fola`）；若有历史上下文，仅在建连时通过 `input: { input_mode: "silent", turns: [...] }` 静默注入；
    2. 断线/到期重连时发送 `{"event_type":"interaction.connect","id":"<interactionId>"}`；
    3. `ready` 发出后启动 **200ms 零填充 PCM16 静音保活调度器**（间隔 `>= 180ms` 无麦克风上行帧时自动发送 `6400` 字节零填充 `input.audio.append`），防止静音或静音键期间推理卡死或触发 60s `session_idle_timeout`；
    4. 由于 Duplex 1 不支持通话中离散文本注入（`input.text`）与 `system_instruction` 热更新（`interaction.update`），前端隐藏通话中文字框与 VAD/PTT 切换并将 `sendTextInCall` / `context_update` / `sendAudioEnd` 降级为 no-op；
    5. 由于 Duplex 1 直连 WebSocket 不下发 `output.interrupted`，`ready` 携带 `duplex: true`，前端 `PcmAudioPlayer` 启用 **280ms 浅缓冲上限**（`maxBufferedSeconds = 0.28`），确保边听边说插话响应延迟可控；
    6. 上游 `event_type` 帧（`interaction.created`/`connected`、`step.delta`、`output.audio.delta`、`output.transcript.start|delta|stop`、`interaction.status_update`、`output.interrupted`、`interaction.requires_reconnection`）统一归一化为 `AiVoiceServerFrame`。
  - **通话中动态上下文刷新 (`context_update`)**：针对 `gemini-live-1+` 与 `gemini-4-live+`（非 Duplex）的活跃通话，前端监听上下文切换（Focus 战队、人设、数据源开关）并在 450ms 防抖后发送 `context_update`，后端映射为 `BidiGenerateContentClientMessage.contextUpdate.systemInstruction`（对 Duplex 1 及旧版 3.x/2.x Gemini 模型静默降级为 no-op；OpenAI Realtime 通过 `session.update` 同步刷新 `instructions`）。
  - **会话恢复 (`sessionResumption`)**：前端追踪服务端推送的 `session_resumption`（仅在 `resumable === true` 且 `handle` 非空时更新），在 `go_away` 续接或异常断线重试时通过 `start.resumptionHandle` 传递至 `setup.sessionResumption.handle`（`BidiGenerateContent`）或 `interaction.connect.id`（Live Interactions API）并跳过重复注入历史；若续接在 `ready` 前即握手报错，自动丢弃过期句柄以回退全新会话。
  - **前端偏好版本迁移 (`VOICE_PREFS_VERSION = 3`)**：`localStorage['sp27_ai_voice_prefs']` 若 `prefsVersion < 3` 且 `geminiModel` 为旧默认 `'gemini-3.8-live'` 或 `'gemini-4-live'`，在加载时一次性自动升级为 `'gemini-live-1'`；显式在 v3+ 切回旧模型后不再覆盖。
- **Client → Server JSON 帧**：
  ```ts
  type AiVoiceClientFrame =
    | {
        type: 'start';
        token: string;
        profileId?: string;
        provider?: 'GEMINI' | 'OPENAI' | string;
        model?: string;
        voice?: string;        // GEMINI 默认 'Kore'（Duplex 默认 'Fola'）；OPENAI 默认 'alloy'
        inputMode?: 'vad' | 'ptt'; // 默认 'vad'；OPENAI 'ptt' 模式将 turn_detection 设为 null；Duplex 1 恒为连续流
        thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high'; // GEMINI Live 1 / 4+ / Duplex 1 / extended-thinking 推理深度
        resumptionHandle?: string; // 上一会话的 sessionResumptionUpdate.newHandle 或 interaction.id 续接令牌
        systemPrompt?: string; // 含赛事上下文与人设的完整系统提示词
        history?: Array<{ role: 'user' | 'assistant' | 'model'; content: string }>; // 最多截取最近 12 轮 / 12,000 字符（传 resumptionHandle 时跳过重复注入）
      }
    | { type: 'audio'; data: string }            // Base64 Raw PCM16 Little-Endian Mono
    | { type: 'audio_end'; commit?: boolean }    // 暂停拾音 / PTT 结束提交（默认 commit = true；OpenAI 仅 'ptt' 模式发送 commit+response.create；Duplex 1 忽略）
    | { type: 'mode'; inputMode: 'vad' | 'ptt' } // 通话中动态切换 OpenAI Realtime 的 VAD/PTT 模式
    | { type: 'text'; text: string }             // 通话中静默补充文字指令（Duplex 1 忽略）
    | { type: 'context_update'; systemPrompt: string } // 通话中热更新系统提示词（Gemini Live 1/4+ contextUpdate / OpenAI session.update；Duplex 1 忽略）
    | { type: 'interrupt' }                      // 主动打断 AI 当前语音输出
    | { type: 'stop' };                          // 主动结束并关闭会话
  ```
- **Server → Client JSON 帧**：
  ```ts
  type AiVoiceServerFrame =
    | {
        type: 'ready';
        engine: 'gemini-live' | 'openai-realtime';
        model: string;
        voice: string;
        duplex?: boolean; // Gemini Live Duplex 1 为 true，触发前端 280ms 浅播放缓冲与全双工 UI
        inputSampleRate: 16000 | 24000;
        outputSampleRate: 24000;
      }
    | { type: 'audio'; data: string; sampleRate: number; mimeType: string }
    | { type: 'reasoning'; text: string }        // 可选：Gemini Live `part.thought === true` / `step.delta(thought)` 后台思考摘要（写入消息 reasoning，不混入字幕）
    | { type: 'transcript'; role: 'user' | 'assistant'; text: string; interim: boolean; replace?: boolean; final?: boolean }
    | { type: 'interrupted' }
    | { type: 'status'; interactionStatus: 'IN_PROGRESS' | 'IDLE' | string }
    | { type: 'turn_complete'; turnComplete?: boolean; generationComplete?: boolean; interactionStatus?: string }
    | { type: 'session_resumption'; handle: string; resumable: true } // Gemini Live 可恢复检查点令牌 / interaction.id
    | { type: 'go_away'; timeLeft?: string }
    | { type: 'usage'; usage: { promptTokens: number; completionTokens: number; totalTokens: number; thoughtsTokens?: number } }
    | { type: 'error'; code: string; message: string };
  ```
- **完整错误码 (`error.code`)**：
  - 鉴权/协议与帧校验：`AUTH_TIMEOUT`、`UNAUTHORIZED`、`ALREADY_STARTED`、`BAD_MESSAGE`、`INVALID_JSON`、`MISSING_TYPE`、`UNKNOWN_TYPE`、`NOT_STARTED`、`MISSING_PROFILE`、`PROFILE_NOT_FOUND`、`FORBIDDEN_URL`、`KEY_DECRYPT_FAILED`、`API_KEY_REQUIRED`、`UNSUPPORTED_PROTOCOL`。
  - 上游中继：`UPSTREAM_CONNECT_FAILED`、`UPSTREAM_SEND_FAILED`、`UPSTREAM_ERROR`、`UPSTREAM_WS_ERROR`。
- **Token 用量帧闭环**：前端 `useAiVoiceSession.ts` 在 `socket.onmessage` 中监听 `type: 'usage'` 帧，无论该帧先于或紧随 `turn_complete` 到达，均将 `usage`（`promptTokens`/`completionTokens`/`totalTokens`/`thoughtsTokens`）挂载至对应 `viaVoice` 助手消息并触发 `scheduleSaveThread` 持久化。

### `POST /api/ai/audio/transcribe`
- **说明**：统一语音识别（STT）后端接口（请求体上限 `15 MB`、音频解码上限 `10 MB` 且使用 `Base64.getMimeDecoder()` 兼容换行，并对 `profile.baseUrl` 与 `proxyHost` 执行 `AiUrlGuard` 校验）。
  - `GEMINI`：向 `:generateContent` 发送 `inline_data` 音频做逐字转录；模型优先取 `model` 覆盖参数，其次取不含 `live`/`tts` 的 `profile.modelName`，否则回退 `gemini-flash-latest`。
  - `OPENAI`：向 `<baseUrl>/audio/transcriptions` 发送 `multipart/form-data`（若未传 `model`，按厂商自动选择：Groq → `whisper-large-v3-turbo`、SiliconFlow → `FunAudioLLM/SenseVoiceSmall`、OpenAI 官方 → `gpt-4o-mini-transcribe`、其余兼容网关 → `whisper-1`）。
  - `ANTHROPIC`：返回 `400`（不支持音频转录）。
- **Request**：
  ```ts
  interface AiTranscribeBody {
    profileId?: string; // profileId 与 provider 二选一必填
    provider?: string;
    audioBase64: string; // Base64 编码或 data:audio/...;base64,...（解码后 1 B .. 10 MB）
    mimeType?: string;   // 默认 'audio/wav'
    language?: string;   // 可选语言提示（如 'zh' / 'en'）
    model?: string;      // 可选覆盖识别模型
  }
  ```
- **Response**：`{ text: string }`
  - 错误码：`400` (`"Request body must be a JSON object"` / `"Invalid JSON format: ..."` / `"Missing provider or profileId"` / `"audioBase64 is required"` / `"Invalid audioBase64 encoding"` / `"Audio payload cannot be empty"` / `"Audio payload exceeds 10 MB limit"` / `"AI Settings not configured for provider: ..."` / `"Forbidden baseUrl: SSRF protection blocked access"` / `"Anthropic protocol does not support audio transcription"` / `"Failed to decrypt API key; please re-save it in settings"` / `"API Key is required for audio transcription"` / `"Unsupported protocol for transcription: ..."`), `401`, `502` (`{ error: string }`)

### AI 会话线程消息与上下文数据结构（`AiChatThread`）
```ts
interface AiTokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  thoughtsTokens?: number;
}

interface AiTurboActionResult {
  id: string;
  type: string;
  status: 'pending' | 'success' | 'error';
  summary: string;
  detail?: string;
  error?: string;
  actedAsUsername?: string;
  executedAt?: string;
}

interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  reasoningDurationMs?: number;
  createdAt?: string;
  modelName?: string;
  profileName?: string;
  usage?: AiTokenUsage;
  durationMs?: number;
  contextSummary?: string;
  viaVoice?: boolean;
  stopped?: boolean;
  error?: string;
  aiMode?: 'ask' | 'turbo';
  turboActions?: AiTurboActionResult[];
}

interface AiContextSections {
  rankings: boolean;
  schedule: boolean;
  pit: boolean;
  matches: boolean;
  tags: boolean;
  playoff?: boolean; // 前端 normalizeContextConfig() 默认补全为 true，兼容历史会话
}

interface AiContextFocusMatch {
  matchNumber: number;
  tournamentLevel?: string;
  series?: number;
}

interface AiContextConfig {
  enabled: boolean;
  sections: AiContextSections;
  focusTeams: number[];
  focusMatch: AiContextFocusMatch | null;
}
```
> **前后端默认差异**：后端创建线程时若省略 `contextConfig`，默认持久化 `{"enabled":true}`（无 `sections`/`focusTeams`/`focusMatch`）；前端 `normalizeContextConfig()` 会将缺省字段补全为全 `true`（含 `sections.playoff = true`）、`focusTeams: []`、`focusMatch: null`（若存在 `focusMatch.series` 则原样保留，兼容 Playoff 分组场次定位）。

### `GET /api/events/{id}/ai-threads`
- **说明**：赛事成员获取本人在该赛事下的 AI 战术会话线程摘要列表（若无线程但有旧版 `ai_chat_sessions` 记录则自动迁移生成）。
- **Request**：`Path: { id: string }`
- **Response**：
  ```ts
  interface AiThreadSummary {
    id: string;
    eventId: string;
    title: string;
    personaId: string;
    pinned: boolean;
    messageCount: number;
    lastMessagePreview: string; // 剥离已闭合及尾部未闭合 sp27-action 块并压缩空白后截断 80 字符；纯 action 消息回退 "[Turbo] <summary>"
    createdAt?: string;
    updatedAt?: string;
  }
  type GetAiThreadsResponse = AiThreadSummary[];
  ```
  - 错误码：`401`, `403` (`"Not a member of this event"`)

### `POST /api/events/{id}/ai-threads`
- **说明**：赛事成员在当前赛事下创建新的 AI 会话线程（强归属校验：若传入 `id` 在全局已存在且属于其他用户返回 `403`，同用户但属于其他赛事返回 `409`；`id` 上限 `128` 字符，`personaId` 截断 `48` 字符，`pinned` 必须为布尔值）。
- **Request**：
  ```ts
  interface CreateAiThreadBody {
    id?: string;
    title?: string;     // 默认 'New Tactical Chat'，最长 180 字符
    personaId?: string; // 默认 'strategist'
    pinned?: boolean;
    messages?: AiChatMessage[];
    contextConfig?: Partial<AiContextConfig>;
  }
  ```
- **Response**：
  ```ts
  interface AiThreadPayload {
    id: string;
    userId: string;
    eventId: string;
    title: string;
    personaId: string;
    pinned: boolean;
    messages: AiChatMessage[];
    contextConfig: AiContextConfig | { enabled: boolean };
    createdAt?: string;
    updatedAt?: string;
  }
  ```
  - 错误码：`400` (`{ error: "Invalid JSON body" }`), `401`, `403`, `409`

### `GET /api/events/{id}/ai-threads/{threadId}`
- **说明**：赛事成员获取单个 AI 会话线程的完整消息与上下文配置（线程属于其他用户返回 `403`，不存在或属于其他赛事返回 `404`）。
- **Request**：`Path: { id: string; threadId: string }`
- **Response**：`AiThreadPayload`
  - 错误码：`401`, `403`, `404` (`{ error: "Thread not found" }`)

### `PUT /api/events/{id}/ai-threads/{threadId}`
- **说明**：赛事成员更新（或按 ID 幂等创建）单个 AI 会话线程（归属核验：属于其他用户返回 `403`，同用户属于其他赛事返回 `409`，SQL `UPDATE` 严格限定 `WHERE id = :id AND user_id = :userId AND event_id = :eventId`）；`messages`/`messagesJson` 与 `contextConfig`/`contextConfigJson` 互斥优先取对象/数组字段。
- **Request**：
  ```ts
  interface UpdateAiThreadBody {
    title?: string;
    personaId?: string;
    pinned?: boolean;
    messages?: AiChatMessage[];
    messagesJson?: string;
    contextConfig?: Partial<AiContextConfig>;
    contextConfigJson?: string;
  }
  ```
- **Response**：`AiThreadPayload`
  - 错误码：`400` (`{ error: "Request body must be a JSON object" | "Invalid JSON: ..." | "messages must be a JSON array" | "messagesJson must be a JSON array string" | "contextConfig must be a JSON object" | "contextConfigJson must be a JSON object string" }`), `401`, `403`, `409`

### `DELETE /api/events/{id}/ai-threads/{threadId}`
- **说明**：赛事成员删除本人的指定 AI 会话线程（属于其他用户返回 `403`）。
- **Request**：`Path: { id: string; threadId: string }`
- **Response**：`{ success: true }`
  - 错误码：`401`, `403`, `404` (`{ error: "Thread not found" }`)

### `GET /api/events/{id}/ai-chat` & `PUT /api/events/{id}/ai-chat`（旧版兼容）
- **说明**：赛事成员读取或覆盖当前用户在指定赛事下的旧版单会话消息 JSON 数组（统一通过 `requireEventMember` 校验 `isMember`）。
- **Request (`PUT`)**：`Body: unknown[]`（必须为 JSON 数组）
- **Response (`GET`)**：`unknown[]`；**Response (`PUT`)**：`{ success: true }`
  - 错误码：`400` (`"Body must be a JSON array"` / `"Invalid JSON"`), `401`, `403` (`"Not a member of this event"`), `500`

### AI 前端目录、人设与上下文构建关键不变量
- **`personas.ts`**：`DEFAULT_PERSONA_ID = 'strategist'`；内置 5 个 `personaId`：`strategist`、`match_coach`、`brag_auditor`、`concise_brief`、`custom`。`SLASH_COMMANDS` 提供 `/pick`、`/match`、`/compare`、`/audit`、`/brief` 与 `/playoff`（季后赛对阵、晋级路径与概率推演分析指令）。`assembleSystemPrompt` 对非 `custom` 人设自动注入 `getBiobuzzRulesBase(locale)` + 人设指令 + 非 `LEGACY_GENERIC_PROMPT` 的档案附加提示词 + `dataContext`；若 `personaId === 'custom'` 且 `profileSystemPrompt` 为空则回退至 `strategist`。队号须按 `#27570` 或 `Team 27570` 格式输出以支持前端团队芯片解析。
- **`protocolCatalog.ts` / `presets.ts`**：
  - `PROTOCOL_META` 定义三协议默认基址与鉴权头：`OPENAI` (`https://api.openai.com/v1`, `Authorization: Bearer <KEY>`)、`GEMINI` (`https://generativelanguage.googleapis.com/v1beta`, `x-goog-api-key: <KEY>`)、`ANTHROPIC` (`https://api.anthropic.com`, `x-api-key: <KEY>` + `anthropic-version: 2023-06-01`)。
  - `GEMINI_DEFAULT_MODELS` 为 `['gemini-flash-latest', 'gemini-pro-latest', 'gemini-flash-lite-latest']`。
  - `AI_PROFILE_DEFAULTS` 与后端一致：`temperature: 0.4`, `maxTokens: 4096`, `enableThinking: false`, `thinkingBudget: 4096`, `anthropicVersion: '2023-06-01'`, `maxContextMsgs: 16`。
  - `isMaskedOrPlaceholderApiKey` 识别空串、`****`、`ERR_KEY_LOST` 或含 `***` 的脱敏串，避免前端回传覆盖后端密文。
- **`AiContextRibbon.vue` (`frontend/src/components/ai/workspace/AiContextRibbon.vue`)**：上下文分段开关栏除 `rankings` / `schedule` / `pit` / `matches` / `tags` 外包含 `playoff` 分段开关（`ai.ctx_sec_playoff`），允许用户按需开关 Playoff 推演上下文注入。
- **`turboAgent.ts` & `sp27-action` 协议隔离**：
  - 公共数据写入 actions：Turbo 模式以当前登录用户身份执行前端/CRDT/后端真实写入（`add_tag`/`remove_tag`/`create_match_record`/`update_match_record`/`delete_match_record`/`upsert_pit_record`/`ban_team`/`unban_team`/`assign_scout`/`set_my_team`/`create_custom_field`/`update_custom_field`/`delete_custom_field`），严格校验 Host/作者权限。
  - Playoff 推演沙盘 actions（7 类）：`playoff_configure`（切换 4/6/8 联盟或 2/3 机）、`playoff_set_alliance`（按用户指定队号录入联盟阵容）、`playoff_set_match_winner`（假设/覆盖指定场次 `M1..M15` 胜方或清除单场覆盖）、`playoff_clear_overrides`（清空所有用户手动假设锁）、`playoff_sync_official`（触发拉取最新 FTC 官方 Playoff 赛况）、`playoff_switch_view`（切换 `'bracket' | 'matrix' | 'schedule' | 'path'` 视图）、`playoff_save_scenario`（保存当前推演为命名方案快照）。`buildTurboEditableEntitySnapshot` 同步提供当前 Playoff 赛制、联盟阵容、官方赛果及 `M1..M15` 场次状态索引。
  - **Playoff 权限与安全边界（强约束）**：
    1. **全员可执行本地沙盘**：Playoff 状态仅存储于本机 `localStorage`（见 `§16.1`），不写入任何共享侦察记录、WebRTC 广播、CRDT 表或后端 DB，因此**所有赛事成员（Host 与 Scout）在 `turbo` 模式下均可执行 `playoff_*` action**（仍受单轮 `MAX_ACTIONS_PER_TURN = 20` 限制）。
    2. **`ask` 模式严格只读**：在 `ask` 模式下严格只读不执行任何 `sp27-action` 块（含 `playoff_*`）。
    3. **严禁自动选联盟 / 自动排种子**：系统提示词与 `playoff_set_alliance` 契约**严禁 AI 在未经用户明确指定具体队号的情况下擅自编造、自动挑选联盟搭档或自动排种子**；仅当用户明确提供具体队号时方可写入对应联盟。
  - 剥离与持久化规则：`sp27-action` 块在历史上下文（`payloadMessages`）、消息复制、Markdown 导出、TTS 朗读（流式推送同步保留末尾反引号前缀缓冲）及侧边栏摘要中统一剥离，仅持久化人类可读正文 + `turboActions` 回执；纯 action 无正文且有已执行回执时**不填充** `ai.no_content_returned`；SSE 流错误响应仅单次读取 `res.text()` 后尝试 `JSON.parse`，保留上游非 JSON 明文错误提示。
- **`teamMatcher.ts` 设计取舍（3–6 位 FTC 队号约束）**：交互式队号高亮与芯片解析刻意限定匹配 3–6 位数字（`100..999999`），避免比赛场号/得分等 1–2 位常见数字误触发战队跳转芯片（`#1`、`Q2` 等）。
- **`contextBuilder.ts`**：`DEFAULT_MAX_CHARS_BUDGET = 28000`；`ContextOptions` 新增 `playoffContextText?: string`；`buildEventDataContext` 按 Focus/MyTeam → BannedTeams → Rankings（含 SP-NP OPR、Predict Cycle、Advancement）→ Schedule（优先相关场次，最多 32 场）→ Playoff（当 `sections.playoff !== false` 且 `playoffContextText` 非空时注入 `[Playoff Bracket & Simulation Snapshot]`，含赛制、手动联盟阵容、官方实时/离线快照状态、用户假设锁、剩余胜率与夺冠率；**即使赛事侦察记录 `records` 为空也照常注入**）→ Tags → Pit → CustomMetrics → Budgeted Matches 组装紧凑文本快照。

---

## 13. JCEF 桌面容器、静态托管与前端全局桥接 (`Main.java` / `window.*`)

> 本项目 JCEF 容器未注册 `CefMessageRouter`（无 `window.cefQuery`），桌面宿主与前端通过内嵌 Javalin HTTP/WS 服务及以下全局 Window Hook / 控制台拦截交互：

### `JCEF Shell Query: ?shell=desktop`（仅 Windows 桌面壳）
- **说明**：`Main.buildLocalAppUrl(port, hasCustomTitleBar)` 在 Windows 桌面端（`hasCustomTitleBar = true`，使用无边框 `JFrame` + Swing `CustomTitleBar` + `WindowResizer`，`1024x768`，`#0B0E10` 背景，`24px` 圆角、`MAXIMIZED_BOTH` 时取消圆角）启动内嵌浏览器时加载 `http://localhost:<port>/index.html?shell=desktop`；macOS / Linux 使用系统原生标题栏（`hasCustomTitleBar = false`，macOS 额外追加 `--no-sandbox` 防止 `NSWindowStyleMaskBorderless` SIGTRAP），加载 `http://localhost:<port>/index.html`（不带 `shell` 参数）。
- **前端识别与表现**：`frontend/src/utils/desktopShell.ts#hasDesktopTitleBar()` 通过 `new URLSearchParams(window.location.search).get('shell') === 'desktop'` 判定；返回 `true` 时，`DashboardView.vue` 为 `.topbar` 添加 `.is-desktop-shell` 并用 `.page-heading` 替代 `.brand` Logo，`EventView.vue` 隐藏 `.event-brand-logo`，避免与桌面自定义标题栏重复展示品牌元素。
- **标题栏结构不变量**：`CustomTitleBar` 高 28px、背景 `#07090A`（比网页 topbar 的 `#0B0E10` 深一级，不画底线，以色阶分层，避免与网页页头形成两条同色叠栏）；WEST 品牌区仅含 14px Logo + “ScoutingPro 27”（`#8A959D`），全部子组件挂拖拽监听；CENTER 为空白拖拽 `JPanel`；EAST 为 44×28 的最小化/最大化/关闭按钮。动效：悬停 200ms ease-out 渐变、最大化↔还原图标 200ms 交叉淡化、窗口失焦/获焦 200ms 渐变降亮度；按下态瞬时切换。由 `CustomTitleBarDragTest` 守护拖拽行为。

### `JCEF & E2E Bridges: window.__rtcDisconnect` / `__sp27FlushAndDisconnect` / `__rtcSimulateNetworkDrop` / `__sp27E2eBridge`
- **说明**：
  - `window.__rtcDisconnect()`：在 `frontend/src/stores/connection.ts` 中绑定 `() => svc?.disconnect()`，立即广播 `HOST_LEAVING` 并断开 WebRTC / 信令连接。
  - `window.__sp27FlushAndDisconnect()`：在 `frontend/src/services/scoutingSync/adapters.ts` 安装；桌面主窗口关闭（`windowClosing`）时，Swing 宿主通过 `Main.awaitFrontendShutdownFlush` 触发该函数（先调 `__rtcDisconnect()` 断连信令，再 `await flushAllCrdtToH2({ keepalive: false })` 刷盘全部防抖 CRDT 脏行，最后输出控制台标记 `[SP27_SHUTDOWN_FLUSH_DONE]` 释放 `CountDownLatch`，保证至少 `150ms` 排空窗口、最多等待 `2500ms` 超时兜底），随后再销毁 CEF 与 Javalin/H2。
  - `window.__rtcSimulateNetworkDrop()`（测试辅助 Hook）：在 `frontend/src/stores/connection.ts` 中绑定，仅关闭底层 `DataChannel`（不关闭信令连接），供 E2E 模拟断网重连测试使用。
  - `window.__sp27E2eBridge`（含 `sendForgedRecordAttacks`、`sendUnauthorizedTableAttack`、`addBatteryForTest`、`seedLargeRecordsForTest`）与 `__LAST_CRDT_FUTURE_SKEW__` / `__LAST_CRDT_SECURITY_REJECTS__`（含 `rejectedTableMutations`）：仅在 `import.meta.env.DEV || import.meta.env.VITE_ENABLE_E2E_BRIDGE === 'true'` 编译期门禁为真时挂载至 `window`（`useEventWebRtcBridge.ts` / `useScoutingSyncBindings.ts`），生产打包（`npm run build`）完全剔除，严禁暴露给线上 PWA 或桌面正式版。

### `JCEF Bridge: CefDisplayHandler.onConsoleMessage`
- **说明**：JCEF 拦截前端所有 `console.log / warn / error` 输出，自动格式化为 `[<ISO_LOCAL_DATE_TIME>] [Frontend-Console] (<source>:<line>) <message>` 并追加落盘至桌面端 `<logDir>/scoutingpro_*.log`（`<logDir>` 解析规则见 `§14`）。

### `JCEF Bridge: CefDownloadHandler.onBeforeDownload`
- **说明**：前端触发文件下载（如 `.csv` 导出、`.info` 离线同步包、`.event` 赛事配置包、`.md` AI 战报导出）时，JCEF 自动在 Swing EDT 线程弹出原生 `JFileChooser` 保存对话框，填入 `suggestedName` 并写入用户选定的本地路径；若用户取消选择，先记录 `downloadItem.getId()` 并调用 `Continue("", false)` 立即释放原生回调，随后在 `onDownloadUpdated` 中调用 `itemCallback.cancel()` 真正中止下载，防止按默认路径落盘。

### `Javalin Static Hosting & CORS`（`Main.createJavalinApp` / `Main.registerClasspathStaticRoutes`）
- **静态资源托管**：使用 Unicode 路径安全的类路径路由（`Main.registerClasspathStaticRoutes`，基于 `Class.getResource()` + `JarURLConnection`），**不再使用** Jetty 12 `Location.CLASSPATH`（规避安装包位于中文/非 ASCII 路径时百分比编码 `jar:file:///` 返回 `404 Endpoint GET /index.html not found` 的白屏缺陷）。映射规则：`/` → `/public/index.html`，`/<path>` 先查 `/public/<path>`、若以 `assets/` 开头且未命中则回退 `/<path>`；显式拒绝 `..`、`%2e`/`%2f`/`%5c`/`%00`、`\` 与控制字符；`api`/`api/*` 与 `ws`/`ws/*` 命名空间直接抛出 `404`（不干扰 `/api/*` `401` 鉴权过滤器与 WS 升级）。
- **CORS 策略**：启用 `config.bundledPlugins.enableCors(cors -> cors.addRule(rule -> rule.anyHost()))` 允许任意来源跨域访问。
- **无 SPA History Fallback**：未配置 Javalin `spaRoot`；前端强制使用 `vue-router` 的 `createWebHashHistory()`（`#/...`），未知 HTTP 路径直接返回 `404`。

### `JCEF & Javalin Network / Profile / Bundle Storage`（端口、请求上限、目录隔离与原生库缓存）
- **HTTP/WS 上限与端口开孔**：Javalin `config.http.maxRequestSize = 15_000_000L`（15 MB）；Jetty WebSocket 配置 `maxTextMessageSize = 2 * 1024 * 1024`（2 MB）、`maxBinaryMessageSize = 2 * 1024 * 1024`（2 MB）、`idleTimeout = 15 min`；JCEF 设置 `background_color = #0B0E10` 防首帧闪白、注册 `CefLoadHandler` 对 `http://localhost:<port>/` 主框架加载错误自动退避重试最多 3 次（`400ms`/`800ms`/`1500ms`），启动参数固定包含 `--use-fake-ui-for-media-stream`、`--proxy-bypass-list=localhost;127.0.0.1;[::1];<local>`、`--disable-features=WebRtcHideLocalIpsWithMdns,WebUsb,MediaRouter`（保留原生窗口遮挡节流 `CalculateNativeWinOcclusion`）、`--force-fieldtrials=WebRTC-IPv6Default/Enabled/WebRTC-BindUsingInterfaceIndex/Enabled/WebRTC-IceFieldTrials/send_ping_on_switch_ice_controlling:true,send_ping_on_selected_ice_controlling:true,send_ping_on_nomination_ice_controlled:true/WebRTC-Bwe-Bbr/Enabled/`、`--disable-device-discovery-notifications`、`--disable-usb-keyboard-detect`、`--disable-extensions`、`--disable-component-update`、`--disk-cache-size=33554432`、`--media-cache-size=16777216`、`--js-flags=--max-old-space-size=512`（macOS 追加 `--no-sandbox`）；`onContextInitialized` 锁定 `webrtc.udp_port_range=50000-50099`；后台 `PortForwardingService` 在物理网卡上以 `12_000 ms` 预算异步探测 UPnP IGDv1/v2（含 `WANIPv6FirewallControl:1`）、NAT-PMP、PCP，为 `50000-50009/UDP` 申请短租约（默认 `300s`，上限 `600s`，退出时自动清理）。
- **Profile 隔离（`<dataDir>/jcef_profile*`）**：`Main.resolveJcefProfileDir()` 优先锁定持久化主目录 `<dataDir>/jcef_profile`（检查 Chromium `lockfile` 并持有应用级 `.instance.lock`）；被占用时依次探测 `jcef_profile_2` .. `jcef_profile_10`；全满时回退至 `java.io.tmpdir/scoutingpro-jcef-<timestamp>`。`gracefulShutdown`（含 `windowClosing`、`/api/test/shutdown` 与 JVM ShutdownHook）统一执行 `cefApp.dispose()`、释放实例锁并清理 `scoutingpro-jcef-*` 临时目录（绝不删除持久化主目录 `jcef_profile`）。
- **原生二进制缓存与静默防火墙策略**：`Main.ensureJcefBundle()` 固定使用 `~/.scoutingpro27/jcef-bundle`（以 `.extracted_v3_ok` 标记与分平台必需运行时文件完整性共同校验，如 Windows 校验 `jcef.dll`/`libcef.dll`/`jcef_helper.exe`/`icudtl.dat`/`chrome_elf.dll`/`v8_context_snapshot.bin` 与非空 `locales/`，避免首次解压中断后误复用残缺目录；当打包内嵌离线归档 `/jcef-bundle.tar.gz` 或 `/jcef-bundle.zip` 存在时，额外通过 `CefInstallationChecker.checkInstallation()` 校验 `install.lock` 与 `build_meta.json` 版本匹配，防止跨版本升级后残留旧版 JCEF 触发离线联网下载；macOS 解压或复用时自动执行 `xattr -r -d com.apple.quarantine`；GUI 模式下在 `ensureJcefBundle()` 完成后再异步触发 `firewall-check`，且启动期检测与管理员静默配置均改用带超时并发读流保护的纯 `netsh`，支持中英文 `netsh` 规则块与折行路径展开，零 `powershell.exe`；`isWindowsFirewallPortAllowed(port)` 核验 `Enabled` + `Inbound` + `Allow` + 当前 `Program` 路径并缓存 5s；`openWindowsFirewallPrompt(port)` 若当前进程已具备管理员权限则直接走 `netsh` 静默配置而不二次弹 UAC/PowerShell，脚本内对路径 `$`、反引号与双引号做转义；非管理员启动不再自动弹 UAC/PowerShell 窗口，按需放行仍通过本机回环 `POST /api/system/open-firewall-cmd` 触发）。
- **原生安装包构建规范（`.github/workflows/build-installer.yml`）**：Windows `.msi` 固定 `--win-upgrade-uuid 1640af3f-2837-35d3-b98a-d8d8fe87e5e7` 与 `--vendor "FTC Team 27570 B.E.A.R."`；Windows 与 macOS `jpackage` 均固定注入 JVM 内存上限与空闲归还参数（`-Xms64m -Xmx512m -XX:MaxMetaspaceSize=192m -XX:+UseG1GC -XX:MinHeapFreeRatio=15 -XX:MaxHeapFreeRatio=35 -XX:G1PeriodicGCInterval=60000`）；macOS Apple Silicon 先产出 `.app` (`--type app-image` + `java.awt.peer`/`sun.awt`/`sun.lwawt`/`sun.lwawt.macosx` `--add-opens`)，向 `Info.plist` 注入 `NSMicrophoneUsageDescription`、`NSCameraUsageDescription` 与 `LSMinimumSystemVersion=11.0`，由内向外执行 Apple Silicon ad-hoc `codesign --force --sign -` 验签后通过 `ditto` + `ln -s /Applications` + `hdiutil create -format UDZO` 封装 `.dmg`，并在 CI 挂载 `.dmg` 复验签名与 `Info.plist`。
- **Fat JAR `META-INF/services` 合并规范（`Backend/pom.xml`）**：`maven-shade-plugin` 必须在 `ManifestResourceTransformer` 之前启用 `ServicesResourceTransformer`，将 Jetty 12.1.15 多个子模块（`jetty-ee10-websocket-jetty-server`、`jetty-ee10-annotations`、`jetty-ee10-plus`、`jetty-ee10-webapp`）同名的 `META-INF/services/org.eclipse.jetty.ee10.webapp.Configuration` 追加合并而非覆盖，防止 Fat JAR 运行时丢失 WebSocket/注解发现能力。

---

## 14. 运行时存储路径、数据库解析与启动引导契约 (`Main.java` / `AppConfig.java`)

### `14.1 运行环境判定（AppConfig.getEnvironment()）`
- **判定优先级**（高 → 低）：
  1. 单测覆盖：`AppConfig.setEnvironmentOverride(...)`
  2. JVM 系统属性：`scouting.env` > `app.env`
  3. 环境变量：`SCOUTING_ENV` > `APP_ENV`
  4. 源码根目录自动探测：`AppConfig.findProjectRootDir()` 从当前工作目录（`new File(".").getCanonicalFile()`）逐级向上查找 `Backend/pom.xml`，命中则为 `DEV`，否则为 `PROD`。
- **值映射规则**：忽略大小写与首尾空白后，`prod` / `production` → `PROD`；`test` / `testing` → `TEST`；其他非空值 → `DEV`。

### `14.2 数据基准目录 <dataDir> 与持久化资产（AppConfig.resolveBaseDataDir() / resolveAppDbFile() / resolveAppDbUrl()）`
- `resolveAppDbFile()` 与所有持久化资产统一落盘于 `resolveBaseDataDir()`（即 `<dataDir>`）之下：

| 模式 / 条件 | `<dataDir>` 解析结果 | H2 数据库物理文件（`resolveAppDbFile()` + `.mv.db`） |
|---|---|---|
| **显式隔离目录**（`--data-dir` / `-Dscouting.data.dir` / `SCOUTING_DATA_DIR`） | `<explicitDir>`（自动剥离首尾匹配引号并创建目录） | `<explicitDir>/app_data.mv.db` |
| **`DEV` 默认**（命中 `Backend/pom.xml` 且无显式目录） | `<project_root>/app_data` | `<project_root>/app_data/app_data.mv.db` |
| **`PROD` 默认**（无 `Backend/pom.xml` 且无显式目录） | `~/.scoutingpro27` | `~/.scoutingpro27/app_data.mv.db` |

- **JDBC URL 解析（`resolveAppDbUrl()`）**：
  - 若环境变量 `DB_URL` 非空，直接返回该值。
  - 否则将 `resolveAppDbFile()` 路径中的 `\` 归一化为 `/`，默认构造 `jdbc:h2:<dbPath>;AUTO_SERVER=TRUE;LOCK_TIMEOUT=15000;AUTO_RECONNECT=TRUE`；若启用 `--no-auto-server` / `-Dscouting.noAutoServer=true` / `SCOUTING_NO_AUTO_SERVER=true`，则构造 `jdbc:h2:<dbPath>;AUTO_SERVER=FALSE;LOCK_TIMEOUT=15000`。
  - `AppConfig` 静态块及 `Main.initAndRun` 在未预设 `h2.bindAddress` 时强制设置为 `127.0.0.1`。
  - **HikariCP 连接池（`JdbiConfig.java`）**：`maximumPoolSize = 10`、`minimumIdle = 2`、`connectionTimeout = 10000 ms`、`idleTimeout = 60000 ms`、`maxLifetime = 1800000 ms`，默认凭据 `user = "sa"`, `password = ""`。
  - **Schema 迁移与启动期幂等自愈**：`Main.initAndRun` 依次执行 `Flyway.locations("classpath:db")`（**`V1`–`V11`**，含 `cleanDisabled(false)`；先执行 `flyway.repair()` 再执行 `flyway.migrate()`），随后执行 `CrdtProjectionService.ensureCrdtSchema(jdbi)`、`AiRoutes.ensureAiCopilotSchema(jdbi)`（委托 `AiSchemaBootstrap.ensureAiCopilotSchema(jdbi)`）、`UserDeterministicIdMigrator.migrate(jdbi)`、`LegacyInviteCodeUpgrader.migrate(jdbi)` 与 `DuplicateRecordCleaner.migrate(jdbi)`。
  - **仿真数据生成器幂等契约（`SimulateScouting.java`）**：同步执行 `CrdtProjectionService.ensureCrdtSchema` 与 `LegacyInviteCodeUpgrader.migrate`；保留已有合法 V2 邀请码，否则以 `InviteCodeUtil.deriveValidV2FromRaw`（冲突时加 `:eventId` 盐或 `generate()`）生成确定性 7 位 V2 邀请码；重置目标赛事前同步执行 `DELETE FROM event_crdt_state` 与 `DELETE FROM event_users`；全部业务行（自定义字段、赛程、排班、Pit、打分记录、标签）采用自然复合键推导的确定性 UUIDv3，且 `scouting_records`/`match_schedules`/`scout_assignments` 使用 `MERGE INTO ... KEY(id)`；不覆盖既有 `Lucalmz`/`Scouter A..D` 的非空自定义密码。
- **`<dataDir>` 内标准子路径清单**：
  - `app_data.mv.db`（H2 数据库）、`jwt.secret`（HMAC-SHA256 密钥）、`master.key`（AES-256 主密钥）、`pit_photos/{eventId}/{key}.webp`、`jcef_profile`（及多开 `jcef_profile_2..10`）。

### `14.3 日志目录 <logDir> 与文件命名（AppConfig.resolveLogDir() / resolveLogFile()）`
- **解析优先级**：
  1. 若指定显式隔离目录（`--data-dir` / `-Dscouting.data.dir` / `SCOUTING_DATA_DIR`）→ `<explicitDir>/log/`
  2. 否则若 `AppConfig.findProjectRootDir() != null` → `<project_root>/log/`（直接按源码根目录判定，即使通过 `SCOUTING_ENV=prod` 切换环境但未指定 `--data-dir`，日志仍写入 `<project_root>/log/`）
  3. 否则 → `<dataDir>/log/`（`PROD` 模式下即 `~/.scoutingpro27/log/`）
- **单实例日志文件**：单次 JVM 运行缓存唯一文件 `<logDir>/scoutingpro_yyyy-MM-dd_HH-mm-ss[_N].log`（遇非空同名文件时自增 `_1`、`_2`），同步聚合后端 stdout/stderr、JCEF 前端控制台与 `POST /api/system/log` 远端日志。

### `14.4 CLI 启动参数与环境变量对照（Main.java / NetworkUtil.java / ApiRoutes.java / FtcApiClient.java / AiProxyResolver.java）`

| 参数 / 变量 | 类型 | 作用与优先级说明 |
|---|---|---|
| `--data-dir=<path>` / `--data-dir <path>` | CLI 参数 | 在日志与数据库初始化前写入 `-Dscouting.data.dir`（剥离首尾匹配引号），覆盖 `<dataDir>` 与 `<logDir>`。 |
| `--no-auto-server` | CLI 参数 | 写入 `-Dscouting.noAutoServer=true`，禁用 H2 `AUTO_SERVER`。 |
| `--headless` | CLI 参数 | 设置 `java.awt.headless=true`，跳过 Swing Splash 与 JCEF 窗口仅运行 Javalin 服务（**不会**单独跳过 Windows 防火墙检测）。 |
| `--port=N` | CLI 参数 | 指定 HTTP/WS 监听端口，高于 `DEV_PORT` 与默认 `8080`；绑定失败时按 `::` → `0.0.0.0` → `8081`（仅原目标为 `8080` 时）/`0` → `0` 回退。 |
| `--jcef-prewarm` | CLI 参数 | CI 专用，将当前平台 JCEF 原生库下载解压至 `./jcef-bundle` 后立即退出（退出码 `0` 或 `1`）。 |
| `DEV_PORT` | 环境变量 | 覆盖默认监听端口 `8080`（低于 `--port=N`）。 |
| `DB_URL` | 环境变量 | 直接覆盖 H2 JDBC URL（高于 `resolveAppDbFile()` 自动拼接）。 |
| `SCOUTING_DATA_DIR` / `-Dscouting.data.dir` | 环境变量 / JVM 属性 | 指定显式隔离数据目录（**JVM 属性优先级高于环境变量**）。 |
| `SCOUTING_NO_AUTO_SERVER` / `-Dscouting.noAutoServer` | 环境变量 / JVM 属性 | 设为 `"true"`（忽略大小写）时禁用 H2 `AUTO_SERVER`（**JVM 属性高于环境变量**）。 |
| `SCOUTING_ENV` / `APP_ENV` / `-Dscouting.env` / `-Dapp.env` | 环境变量 / JVM 属性 | 覆盖运行环境（`DEV` / `PROD` / `TEST`，**JVM 属性高于环境变量**）。 |
| `ENABLE_TEST_CLEANUP` / `-DENABLE_TEST_CLEANUP` | 环境变量 / JVM 属性 | `trim()` 后忽略大小写设为 `"true"` 时注册 `/api/test/cleanup` 与 `/api/test/shutdown` 并跳过防火墙检测（`ApiRoutes.isTestCleanupEnabled()` 与 `NetworkUtil.isTrueFlag()` 行为完全一致）。 |
| `SKIP_FIREWALL_CHECK` / `-DSKIP_FIREWALL_CHECK` | 环境变量 / JVM 属性 | 设为 `"true"`（忽略大小写+`trim()`）时跳过 Windows 启动防火墙检测与管理员静默配置（不注册测试接口）。 |
| `FTC_API_BASE_URL` / `-Dftc.api.base.url` | 环境变量 / JVM 属性 | 覆盖 FTC 官方 API v2.0 基准地址（默认 `https://ftc-api.firstinspires.org`；**环境变量优先级高于 JVM 属性**）。 |
| `FTC_API_USER` / `-Dftc.api.user` | 环境变量 / JVM 属性 | 覆盖 FTC 官方 API Basic Auth 用户名（**环境变量优先级高于 JVM 属性**）。 |
| `FTC_API_TOKEN` / `-Dftc.api.token` | 环境变量 / JVM 属性 | 覆盖 FTC 官方 API Basic Auth Token（**环境变量优先级高于 JVM 属性**）。 |
| `HTTPS_PROXY` / `HTTP_PROXY` | 环境变量 | `AiProxyResolver` 在非回环目标 URL 时优先读取 `HTTPS_PROXY`，其次 `HTTP_PROXY`（格式为 URI，需含 `host` 与 `port > 0`），否则探测本地常见代理端口。 |

---

## 15. H2 数据库 Schema 与索引契约 (`V1`–`V11` + 启动期幂等引导)

> 以下为执行完 Flyway `V1`–`V11` 迁移及启动期 `CrdtProjectionService.ensureCrdtSchema`、`AiSchemaBootstrap.ensureAiCopilotSchema` 后的**最终生效表结构**（H2 数据库）。修改 `Dao` / SQL 查询时必须严格对齐以下列名与类型：

### `users` (`V1`, `V4`)
- `id VARCHAR(2048) PRIMARY KEY`（由 `V1` `VARCHAR(36)` 经 `V4` 扩至 `2048`）
- `username VARCHAR(50) NOT NULL`
- `password VARCHAR(255) DEFAULT ''`
- `created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
- **索引**：`idx_users_username ON users(username)` (`V4`)

### `events` (`V1`, `V4`, `V8`)
- `id VARCHAR(2048) PRIMARY KEY` (`V4`)
- `name VARCHAR(100) NOT NULL`
- `invite_code VARCHAR(10) UNIQUE`
- `host_id VARCHAR(2048) NOT NULL REFERENCES users(id)` (`V4`)
- `ftc_year INT`
- `ftc_event_code VARCHAR(50)`
- `turn_config_encrypted TEXT` (`V8`)
- `created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
- **索引**：`idx_events_host ON events(host_id)` (`V4`)

### `event_users` (`V1`, `V4`)
- `event_id VARCHAR(2048) REFERENCES events(id) ON DELETE CASCADE`
- `user_id VARCHAR(2048) REFERENCES users(id) ON DELETE CASCADE`
- **PK**：`(event_id, user_id)`
- **索引**：`idx_event_users_user ON event_users(user_id)` (`V4`)

### `scouting_records` (`V1`, `V4`, `V8`)
- `id VARCHAR(2048) PRIMARY KEY` (`V4`)
- `event_id VARCHAR(2048) NOT NULL REFERENCES events(id) ON DELETE CASCADE` (`V4`)
- `scout_id VARCHAR(2048) NOT NULL` (`V4`)
- `scout_name VARCHAR(50) NOT NULL`
- `match_number INT NOT NULL`
- `team_number INT NOT NULL`
- `auto_score INT DEFAULT 0`
- `teleop_score INT DEFAULT 0`
- `endgame_score INT DEFAULT 0`
- `total_score INT DEFAULT 0`
- `notes TEXT`
- `raw_data TEXT`
- `sync_status VARCHAR(20) DEFAULT 'PENDING'`
- `is_broken BOOLEAN DEFAULT FALSE`
- `version INT DEFAULT 1 NOT NULL`
- `host_seq INT`
- `is_deleted BOOLEAN DEFAULT FALSE NOT NULL`
- `author_pub_key VARCHAR(256)` (`V8`)
- `author_sig VARCHAR(256)` (`V8`)
- `host_sig VARCHAR(256)` (`V8`)
- `created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
- `updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
- **索引**：`idx_records_event(event_id)`, `idx_records_sync(sync_status)` (`V1`); `idx_records_scout(scout_id)`, `idx_records_event_team(event_id, team_number)`, `idx_records_tombstone(is_deleted, updated_at)` (`V4`)

### `banned_teams` (`V1`, `V4`)
- `event_id VARCHAR(2048) NOT NULL REFERENCES events(id) ON DELETE CASCADE`
- `team_number INT NOT NULL`
- **PK**：`(event_id, team_number)`

### `team_tags` (`V1`, `V4`)
- `id VARCHAR(2048) NOT NULL PRIMARY KEY` (`V4`)
- `event_id VARCHAR(2048) NOT NULL REFERENCES events(id) ON DELETE CASCADE` (`V4`)
- `team_number INT NOT NULL`
- `tag VARCHAR(30) NOT NULL`
- `color VARCHAR(16) NOT NULL DEFAULT 'blue'`
- `is_preset BOOLEAN NOT NULL DEFAULT FALSE`
- `created_by VARCHAR(2048)` (`V4`)
- `created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP`
- `updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP`
- **约束/索引**：`UNIQUE uq_event_team_tag (event_id, team_number, tag)`；`idx_team_tags_event_team(event_id, team_number)`, `idx_team_tags_event(event_id)`

### `match_schedules` (`V2`, `V4`, `V11`)
- `id VARCHAR(2048) PRIMARY KEY` (`V4`)
- `event_id VARCHAR(2048) NOT NULL REFERENCES events(id) ON DELETE CASCADE` (`V4`)
- `match_number INT NOT NULL`
- `tournament_level VARCHAR(20) DEFAULT 'QUALIFICATION'`
- `series INT NOT NULL DEFAULT 0` (`V11`)
- `description VARCHAR(120)` (`V11`)
- `red1 INT NOT NULL`, `red2 INT NOT NULL`, `blue1 INT NOT NULL`, `blue2 INT NOT NULL`
- `created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
- **约束/索引**：`UNIQUE uq_event_match_level_series(event_id, match_number, tournament_level, series)`（`V11` 替换原 `uq_event_match_level`）；`idx_schedules_event(event_id)`, `idx_schedules_event_match(event_id, match_number)`

### `scout_assignments` (`V2`, `V4`, `V11`)
- `id VARCHAR(2048) PRIMARY KEY` (`V4`)
- `event_id VARCHAR(2048) NOT NULL REFERENCES events(id) ON DELETE CASCADE` (`V4`)
- `match_number INT NOT NULL`
- `tournament_level VARCHAR(20) DEFAULT 'QUALIFICATION'`
- `series INT NOT NULL DEFAULT 0` (`V11`)
- `station VARCHAR(10) NOT NULL`（`'red1' | 'red2' | 'blue1' | 'blue2'`）
- `team_number INT NOT NULL`
- `scout_id VARCHAR(2048)`（可为 `NULL`）(`V4`)
- `scout_name VARCHAR(50)`（可为 `NULL`）
- `updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
- **约束/索引**：`UNIQUE uq_event_match_station_series(event_id, match_number, tournament_level, series, station)`（`V11` 替换原 `uq_event_match_station`）；`idx_assignments_event(event_id)`, `idx_assignments_scout(event_id, scout_id)`

### `event_official_teams` (`V3`, `V4`)
- `event_id VARCHAR(2048) NOT NULL REFERENCES events(id) ON DELETE CASCADE` (`V4`)
- `team_number INT NOT NULL`
- `name_full VARCHAR(500)`（`V4` 扩至 `500`）
- `robot_name VARCHAR(100)`, `city VARCHAR(100)`, `country VARCHAR(100)`
- `updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
- **PK**：`(event_id, team_number)`

### `pit_scouting_records` (`V3`, `V4`, `V5`, `V6`, `V7`)
> 注意：`V4` 已删除 `V3` 原有的 `sizing_passed`, `mechanism_type`, `hang_type`, `claimed_auto_pieces`, `claimed_auto_hang_level`, `claimed_teleop_cycle_sec`, `claimed_endgame_hang_level`, `claimed_endgame_time_sec`。
- **标识与元数据**：`id VARCHAR(2048) PRIMARY KEY`、`event_id VARCHAR(2048) NOT NULL REFERENCES events(id) ON DELETE CASCADE`、`team_number INT NOT NULL`、`scout_id VARCHAR(2048) NOT NULL`、`scout_name VARCHAR(50) NOT NULL`、`robot_name VARCHAR(100)`
- **硬件与 BIOBUZZ 特性**：`drivetrain_type VARCHAR(30) NOT NULL DEFAULT 'mecanum'`、`weight_lbs DOUBLE DEFAULT 0.0`、`odometry_type VARCHAR(30) DEFAULT 'none'`、`ball_compatibility VARCHAR(30) DEFAULT 'universal'` (`V4`)、`launcher_type VARCHAR(100) DEFAULT ''` (`V4`)、`flower_mechanism VARCHAR(100) DEFAULT ''` (`V4`)、`has_color_sensor BOOLEAN DEFAULT FALSE` (`V4`)、`has_descore_mech BOOLEAN DEFAULT FALSE` (`V6`)、`has_apriltag_vision BOOLEAN DEFAULT FALSE` (`V6`)、`chassis_size VARCHAR(64) DEFAULT ''` (`V7`)
- **量化自述指标**：`claimed_auto_score INT DEFAULT 0`、`claimed_auto_strategy TEXT` (`V4`)、`claimed_teleop_score INT DEFAULT 0`、`claimed_teleop_cycles INT DEFAULT 0` (`V4`)、`claimed_endgame_score INT DEFAULT 0` (`V4`)、`claimed_total_score INT DEFAULT 0`、`claimed_teleop_park BOOLEAN DEFAULT FALSE` (`V6`)、`claimed_flower_nectars INT DEFAULT 0` (`V6`)、`claimed_flower_bottom_bonus INT DEFAULT 0` (`V6`)、`claimed_flower_pollens INT DEFAULT 0` (`V6`)、`claimed_garden_balls INT DEFAULT 0` (`V6`)
- **扩展与版本**：`photo_keys TEXT`、`raw_data TEXT` (`V5`)、`version INT DEFAULT 1 NOT NULL`、`host_seq INT`、`is_deleted BOOLEAN DEFAULT FALSE NOT NULL`、`created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`、`updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
- **约束/索引**：`UNIQUE uq_pit_event_team(event_id, team_number)`；`idx_pit_records_event(event_id)`, `idx_pit_records_team(event_id, team_number)`, `idx_pit_records_active(event_id, is_deleted, team_number)` (`V4`)

### `event_custom_fields` (`V5`, `V10`)
- `id VARCHAR(2048) PRIMARY KEY`
- `event_id VARCHAR(2048) NOT NULL REFERENCES events(id) ON DELETE CASCADE`
- `target VARCHAR(30) NOT NULL`（`'MATCH' | 'PIT' | 'TEAM'`）
- `phase VARCHAR(30) NOT NULL DEFAULT 'overall'`
- `name VARCHAR(100) NOT NULL`, `field_key VARCHAR(100) NOT NULL`, `field_type VARCHAR(30) NOT NULL`
- `required BOOLEAN DEFAULT FALSE NOT NULL`, `default_val TEXT`, `options_json TEXT`
- `min_val DOUBLE`, `max_val DOUBLE`, `step_val DOUBLE`, `unit VARCHAR(30)`
- `order_seq INT DEFAULT 0 NOT NULL`, `is_active BOOLEAN DEFAULT TRUE NOT NULL`
- `description VARCHAR(300)` (`V10`), `config_json TEXT` (`V10`), `formula_expr TEXT` (`V10`), `aggregation_mode VARCHAR(30) DEFAULT 'avg'` (`V10`), `display_format VARCHAR(30) DEFAULT 'number'` (`V10`), `dependencies_json TEXT` (`V10`)
- `created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`, `updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
- **约束/索引**：`UNIQUE uq_event_target_field_key (event_id, target, field_key)`；`idx_custom_fields_event(event_id, target, is_active)`

### `event_crdt_state` (`V8`)
- `event_id VARCHAR(2048) PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE`
- `host_epoch INT NOT NULL DEFAULT 1`
- `snapshot_revision BIGINT NOT NULL DEFAULT 0`
- `crdt_snapshot_json CLOB NOT NULL`
- `updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`

### `ai_settings`（旧版兼容，`V1`, `V4`）
- `user_id VARCHAR(2048) NOT NULL REFERENCES users(id) ON DELETE CASCADE` (`V4`)
- `provider VARCHAR(20) NOT NULL`
- `api_key_encrypted TEXT NOT NULL`
- `model_name VARCHAR(100) DEFAULT ''`, `system_prompt TEXT`, `proxy_host VARCHAR(255) DEFAULT '127.0.0.1'`, `proxy_port INT DEFAULT NULL`, `base_url VARCHAR(500) DEFAULT ''`
- `created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`, `updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
- **PK**：`(user_id, provider)`

### `ai_chat_sessions`（旧版兼容，`V1`, `V4`）
- `user_id VARCHAR(2048) NOT NULL REFERENCES users(id) ON DELETE CASCADE` (`V4`)
- `event_id VARCHAR(2048) NOT NULL REFERENCES events(id) ON DELETE CASCADE` (`V4`)
- `chat_history_json TEXT`, `updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
- **PK**：`(user_id, event_id)`

### `ai_provider_profiles` (`V9` + `AiSchemaBootstrap`)
- `id VARCHAR(128) PRIMARY KEY`, `user_id VARCHAR(2048) NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `name VARCHAR(120) NOT NULL`, `preset_id VARCHAR(48) DEFAULT 'custom'`, `protocol VARCHAR(20) NOT NULL`
- `api_key_encrypted TEXT DEFAULT ''`, `base_url VARCHAR(500) DEFAULT ''`, `model_name VARCHAR(200) DEFAULT ''`
- `custom_models_json CLOB DEFAULT '[]'`, `system_prompt TEXT`
- `temperature DOUBLE DEFAULT 0.4`, `max_tokens INT DEFAULT 4096`, `enable_thinking BOOLEAN NOT NULL DEFAULT FALSE`（`AiSchemaBootstrap`；`V9` 历史迁移为 `TRUE`）, `thinking_budget INT DEFAULT 4096`
- `anthropic_version VARCHAR(32) DEFAULT '2023-06-01'`, `max_context_msgs INT DEFAULT 16`
- `proxy_host VARCHAR(255) DEFAULT ''`, `proxy_port INT DEFAULT NULL`, `is_active BOOLEAN NOT NULL DEFAULT FALSE`
- `created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`, `updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
- **索引**：`idx_ai_profiles_user ON ai_provider_profiles(user_id, is_active DESC, updated_at DESC)`

### `ai_chat_threads` (`V9` + `AiSchemaBootstrap`)
- `id VARCHAR(128) PRIMARY KEY`
- `user_id VARCHAR(2048) NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `event_id VARCHAR(2048) NOT NULL REFERENCES events(id) ON DELETE CASCADE`
- `title VARCHAR(200) NOT NULL DEFAULT 'New Tactical Chat'`, `persona_id VARCHAR(48) DEFAULT 'strategist'`, `pinned BOOLEAN NOT NULL DEFAULT FALSE`
- `messages_json CLOB NOT NULL DEFAULT '[]'`, `context_config_json CLOB DEFAULT '{}'`
- `created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`, `updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
- **索引**：`idx_ai_threads_user_event ON ai_chat_threads(user_id, event_id, pinned DESC, updated_at DESC)`

---

## 16. 前端持久化存储契约、Pinia Stores、路由与离线同步格式

### `16.1 Pinia Stores 与状态不变量 (frontend/src/stores/)`
- **`user.ts` (`useUserStore`)**：
  - 监听 `window` 事件 `'auth-unauthorized'` 自动登出；`logout()` 先并发执行 `beforeLogoutHooks`（上限 `2000ms`），同步调用 `useAiStore().resetUserSession()` 清理 AI 用户态，再断连 WebRTC、清除用户态与单赛事内存态缓存（`scoutingpro-user`、`recordStore.clearMemoryOnly()`、`pitStore.clearLocalCache()`、`scheduleStore.clearLocalCache()` 等），**刻意保留**跨账号共享缓存（`sp27_epoch_*`, `sp27_clock_anchor_*`, IndexedDB 密钥与离线照片）。
- **`events.ts` (`useEventsStore`)**：
  - `isHost` 严格限定为桌面端与 Android 原生壳（`if (!canActAsHost()) return false`）；`create()` 同样拦截 PWA/手机浏览器（拒绝建房）。Android 原生壳（`hasAndroidLocalHostDb()`）的所有 `/user/*`、`/events*`、`/records*` 请求直连 Room SQLite WAL `sp27_host.db`（生成真实 RFC4122 UUID 与 7 位 Luhn mod 32 邀请码）；`probeRoom` 中的 `isLocalOwnedAuthoritative` 同样要求 `canActAsHost()`；`sanitizeEventList` 自动剔除与权威 UUID 同 `inviteCode` 的 `evt-*` / `ext_*` 占位符；删除赛事时同步清理 `scoutingpro27_schedule_<id>`、`scoutingpro27_assignments_<id>`、`sp27_playoff_v1_<id>` 及其余 `sp27_*_<id>` 缓存键；切换 `currentEvent` 时同步更新 `connectivity.ts` 的自定义 TURN 配置。
  - **全端前置房间探测（`probeRoom` / `confirmJoinProbedRoom`）与纪元迁移**：`DashboardView` 与 `LoginView`（含扫码）均不再静默进入幽灵房，而是先经 `validateInviteCode`（7 位 Luhn mod 32，精准区分易混字符 `0/1/I/O`、校验位错误与 6 位旧码；`DashboardView` 对未失焦的 `<7` 位输入延后报错并同步 `aria-invalid`/`aria-describedby`）→ 当未携带 `&hp=` 钉扎（或本机即为该赛事权威桌面 Host）时先查本地缓存 / 同源严格 `checkEventExists` + `joinEvent`，**否则（如扫局域网 `:8080` 带 `&hp=` 的二维码）必须先经 `discoverRoomWitness` 校验通过后再调用 `joinEvent`** → 全端 `discoverRoomWitness`（带 `sessionStorage['sp27-pending-host-pin-<CODE>']`），按 `local_hit` / `live_host` / `beacon_only` / `pin_mismatch` / `not_found_online` / `offline_unverified` / `invalid_code` / `legacy_code` 明确分流；打开/扫描不含 `&hp=` 的二维码或在 Dashboard 入房输入框手动输入时自动清理旧 `sp27-pending-host-pin-<CODE>`，防止会话被过期钉扎永久锁死。**`LEGACY_6` 仍执行在线信令探测以兼容仍在赛场运行的 v1.3.2 6 位主机**（不自动补第 7 位、禁止离线建存根）。`syncUpgradedEventEpochWitness` 在 `sanitizeEventList`/`fetchEvents`/`upsertAndSelectEvent` 时将匹配的 `sp27_epoch_<legacy6>` 迁移至 `sp27_epoch_<7位码>`，防止 H2 升级后以 `hostEpoch = 1` 触发 `409 stale_epoch`。`EventView` 对尚未连上主机的 `evt-*`/`ext_*` 存根渲染顶部警示横幅并提供「更换邀请码 / 退出」按钮，离场且零数据时自动清理空存根。
- **`records.ts` (`useRecordStore`)**：
  - 维护跨赛事严格隔离：`currentRecords` 与 `currentTeamTags` 按 `currentEventId` 过滤，提供 `getTagsForEvent(eventId)` 与 `getTagsForTeam(teamNumber, eventId)`；`officialMatches` 与 `officialAdvancement` 采用 `shallowRef` 避免大数组深度响应式代理；`fetchRecords` 切换赛事前先冲刷上一赛事防抖持久化，并通过单调序号 `fetchSeq` 拦截过期异步返回对 `officialMatches`/`officialAdvancement`/`bannedTeams` 的回写，同时仅在内存中保留当前赛事记录及跨赛事待同步 `PENDING` 记录（通过 `releaseEventMemory()` 在离场时释放大赛事内存并保留 `localStorage` 中其他赛事缓存）；跨 Tab `storage` 监听仅按 `sp27_*_<currentEventId>` 同步当前赛事；`applyTagsFullSync` 严格剔除非目标赛事标签后再落盘与投影至 CRDT。
- **`pitScout.ts` (`usePitScoutStore`) & `schedule.ts` (`useScheduleStore`)**：
  - 单赛事内存态模型：切换或离开赛事（`fetchPitData` / `loadSchedule` / `EventView` 离开路由）时先清空内存并仅加载目标 `eventId` 缓存，同时对 `localStorage` 反序列化与持久化执行 `eventId` 自愈过滤，严禁将上一赛事数据带入新赛事缓存或后端合并；所有异步拉取均带 `fetchSeq` 过期丢弃守卫，CRDT/WebRTC 同步入口严格校对 `eventId` 并暴露 `clearLocalCache()` 供登出与离场清理；`customFields.ts` 亦暴露 `clearMemoryOnly()` 在离场/登出时清理跨赛事内存缓存。
- **`connection.ts` (`useConnectionStore`)**：
  - `isStandbyHost`（getter/setter）、`setStandbyHost` 与 `takeoverHost` 严格受 `canActAsHost()` 门禁（仅桌面端与 Android 原生壳开放，PWA/手机浏览器恒为 `false` 且拒绝接管）；移动端在 Android 原生壳内通过 `MobileStatusPill` HUD 展示 Host 在线态、已连侦察员人数、邀请二维码按钮与 Standby 接管按钮；`takeoverHost` 受 `3000ms` 互斥冷却保护；`setRtcService(svc)` 在传入实例时挂载 `window.__rtcDisconnect` 与 `window.__rtcSimulateNetworkDrop`，传入 `null`（如登出或清理）时立即删除上述全局闭包引用；`pendingSasQueue` 驱动 `isSasModalOpen`。
- **`nearby.ts` (`useNearbyStore`)**：
  - 仅在 Android 原生壳 (`isAndroidShell()`) 启用；管理无网近场射频生命周期（`idle`/`starting`/`active`）、引擎模式（`auto`/`aosp_compat`，运行期切换时自动重启以完成 GMS ↔ AOSP 引擎热切换，因原生 `NearFieldRouter.setMode` 仅更新连接策略）、免配对 **BLE GATT Inbox v1**（随 `nearby.start` 自动拉起 `BleGattInboxServer`，并支持扫描与投递至桌面 BLE Helper 或其他安卓摆渡机：`startBleInboxScan`/`stopBleInboxScan`/`sendCurrentEventToBleInbox`）、运行时蓝牙/附近 Wi-Fi 权限检测与申请（API 31+ `BLUETOOTH_{SCAN,ADVERTISE,CONNECT}` + API 33+ `NEARBY_WIFI_DEVICES` / API ≤ 32 `ACCESS_FINE_LOCATION`）、4 位 SAS 待核验队列（在 `nearby.connected` 到达时保留先前从 `SP27|...|username` 解析的显示名与校验码，防 `GoogleNearbyEngine` 原始 `endpointId` 覆写）、`idle_timeout` 自动复位、`radios_disabled` 非致命告警、LAN 连接变化自动联动 `NON_DISRUPTIVE` / `BALANCED` 无线电策略、以及基于 `processInboundNearFieldPayload` 的 ECDSA 验签与 Host 侧 `CLIENT_PUSH` CRDT 净化合并；离开赛事或切换至新赛事时由 `EventView.vue` 自动 `stop()`。
- **`ai.ts` & `stores/aiModules/*` (`useAiStore`)**：
  - `aiProfiles.ts`：`activeProfile` 优先取服务端 `isActive` 标志，其次 `localStorage['sp27_ai_active_profile_id']`，再回退列表首项。
  - `aiDockState.ts`：`sp27_ai_dock_width` 强制夹紧至 `[360, 680]`，默认 `420`。
  - `aiThreads.ts`：采用 `650ms` 防抖保存（`scheduleSaveThread`），切换/创建线程或卸载前通过 `flushPendingSaves(threadId, keepalive)` 冲刷挂起 `PUT` 请求；`threadDetailsById` 强制 `6` 条有界 LRU 上限（自动保护活跃线程与未落盘脏线程），并在离开赛事时经 `clearEventThreadDetails(eventId)` 清理非脏缓存；删除或清空线程前必须先调用 `stopStreaming(threadId)` 中止 `AbortController`。
  - `aiStreaming.ts`：仅允许同一线程单并发流式请求；每次发送至 `/api/ai/chat/stream` 时按 `profile.maxContextMsgs`（默认 `16`）截断历史消息并过滤含 `error` 的失败消息。
  - `AiCopilotWorkspace.vue` & `contextBuilder.ts`：注入至 AI 系统提示词、Token 预算统计、队伍 `@` 自动补全与 Hover 预览卡的全部赛事数据（`records`、`teamTags`、`pitRecords`、`officialTeams`、`schedules`、`assignments`、`rankings`、`bannedTeams`）均按当前 `props.eventId` 严格过滤，杜绝跨赛事上下文串台。
- **`navigation.ts` (`useNavigationStore`)**：
  - 管理跨页面跳转前的滚动位置与上下文恢复（`EventTab = 'scout' | 'rankings' | 'history' | 'schedule' | 'whiteboard' | 'scouts' | 'ai' | 'pit' | 'pitbox' | 'playoff'`）。
  - 持久化至 `sessionStorage` 键 `sp27_nav_pos_<eventId>`；内存态按时间戳保留最多 `10` 条赛事位置，提供 `saveEventPosition`、`getEventPosition`、`consumeEventPosition`（读取后删除）、`clearEventPosition`、`clearAllPositions`（登出时清理全部位置状态与 `sessionStorage`）。
- **`pitBox.ts` (`usePitBoxStore`)**：
  - **混合同步边界**：电池台账（`pit_batteries`）与赛程延误偏移（`pit_ops_state`）通过 TinyBase CRDT + WebRTC + `event_crdt_state` 队内实时同步（换电通过单次 `store.transaction()` 原子切换旧 `IN_ROBOT -> COOLDOWN` 并挂载新电池）；3D CAD 二进制资产存本机 IndexedDB（`sp27_cad_assets_v1`），模型单位、确定性 `nodePath` DOF 关节绑定与动作预设存 `localStorage['sp27_pitbox_local_v1_<eventId>']`，不进入 CRDT/WebRTC，支持 `.pitbox.json` 单文件导出导入。
  - **按需加载与资源释放**：进入赛事时仅加载轻量本地配置（`loadEventState(eventId, { loadCadBinary: activeTab === 'pitbox' })`），切入 `PitBoxView` 时才按需调用 `ensureCadAssetLoaded()` 从 IndexedDB 读取 CAD 二进制并按需初始化 `WebGLRenderer`；离开 `PitBoxView` 时调用 `releaseCadAssetData()` 释放内存缓冲与 WebGL 资源；`events.ts` 删除赛事时同步清理 `sp27_pitbox_local_v1_<id>` 与 IndexedDB `sp27_cad_assets_v1` 中对应 `eventId` 资产；`user.ts` 登出时调用 `resetMemoryState()`。
- **`playoff.ts` (`usePlayoffStore`)**：
  - **按赛事隔离的纯本地存储**：全部推演状态按 `eventId` 持久化至 `localStorage['sp27_playoff_v1_<eventId>']`（含 `bracketSize: 4 | 6 | 8`、`allianceSize: 2 | 3`、`alliances`、`overrides`、`scenarios`、已激活官网数据 `lastOfficialSnapshot`/`lastOfficialAlliances`/`lastOfficialTeamCount`/`lastOfficialSyncAt`、后台静默缓存 `cachedOfficialSnapshot`/`cachedOfficialAlliances`/`cachedOfficialTeamCount`/`cachedOfficialSyncAt` 与状态标记 `hasCachedUpdate`/`wasOfflineOrFailed`、`viewMode`、`highlightedAlliance`），并在 `events.ts` 删除赛事或 `clearAllLocalCache()` 时同步清除（读取旧版存储键时不强依赖新缓存字段，自动从 `lastOfficial*` 向下兼容回填）。
  - **刻意不跨用户同步设计边界（Deliberate Non-Cross-User-Sync Boundary）**：Playoff Mode **故意不接入** WebRTC DataChannel（不新增 `WebRtcMessage` 类型）、TinyBase CRDT 8 张表（见 `§10`）及后端 DB/HTTP 接口（零数据库表、零 Flyway 迁移）。原因在于季后赛推演与 What-If 假设属于个人/教练组战术沙盘，跨用户同步会导致成员间互相覆盖联盟配置与假设锁，同时纯本地化使离线 PWA 与静态云端托管场景零开销运行；跨设备/成员离线交流统一通过 `.playoff.json` 单文件导出/导入完成（见 `§16.4`）。
  - **单按钮官方同步与全图覆盖语义（已退役 45s 定时轮询）**：
    - 顶部唯一同步主控按钮（`syncOfficialNow`，`[data-testid="playoff-auto-sync-btn"]`）在线时通过 `Promise.allSettled` 并发拉取 `fetchFtcMatches(season, code, 'playoff')`、`fetchFtcAlliances(season, code)` 与（缺省时）`fetchFtcTeams(season, code)`；按 `(tournamentLevel, series, matchNum)` 增量合并 `PLAYOFF` 场次至 `recordStore.officialMatches`（**绝不清空既有 `QUALIFICATION` 场次**），并更新激活态与后台缓存（`officialSyncStatus = 'live'`、`hasCachedUpdate = false`）。
    - **自动跳表与全图直接覆盖（Overwrite-All）**：每次点击同步都会直接用最新官方数据包覆盖当前工作台：按 `inferPlayoffFormatFromOfficialData` 自动匹配 `bracketSize`（`/alliances` 最大种子/数量 → 赛程连通聚类与队伍总数 → FTC 官方竞赛手册 Table 13-2 阈值：`<=20 -> 4`、`21..40 -> 6`、`>=41 -> 8`）与 `allianceSize`（`2` 或 `3` 机），若有 `/alliances` 数据则全量覆盖 `alliances`（若 `/alliances` 为空且当前联盟全空而官方赛程已存在，则通过 `inferProvisionalAlliancesFromMatches` 暂态推导；若 `/alliances` 与 `teamCount` 均缺省则保留用户当前手动配置以避免误缩表），并**强制清空全部手动 `overrides = {}`**、恢复全官方真实对阵（含替补席/第 4 台机器人 `backup`/`round3` 辅助匹配与实际出场阵容回显 `officialResult.redTeams`/`blueTeams`）。
    - **没网→有网静默入缓存、点击后再覆盖**：监听浏览器 `online`/`offline` 事件与前次失败状态 `wasOfflineOrFailed`；当设备从离线/失败恢复在线（或在 `ScheduleImportModal` 执行官方赛程导入触发 `ingestOfficialDataIntoCache`）时，仅在后台静默拉取并比对数据包签名写入 `cachedOfficial*`、点亮 `hasCachedUpdate = true` 提示，**绝不打断或偷偷修改用户屏幕上正在进行的 What-If 手动推演**，直到用户主动点击同步按钮后再将缓存整套覆盖上屏。
    - **断网 / 失败 / 静态托管缓存覆盖兜底**：当设备离线、请求超时/失败或静态托管降级返回全空（且本地 `cachedOfficial*` / `lastOfficial*` / 同赛事 `recordStore.officialMatches` 非空）时，取最新可用缓存包执行全图覆盖（包含 `bracketSize`、`allianceSize`、官方联盟、清零 `overrides` 与赛果），并将 `officialSyncStatus` 置为 `'offline_cached'`；**严禁用失败空响应 `[]` 覆盖既有缓存**。
    - **平时推演优先级与失效保护**：在同步覆盖之后的沙盘推演期间，单场严格执行 `manualOverride > officialResult > officialSchedule / predictedFavorite`（`0-0` 未出分占位识别为 `officialSchedule`「官方已排」并透传 `P#-##` 场次标识而不误标为已完赛 `OFFICIAL`），支持点击红/蓝行自由假设、单场恢复官方赛果与一键清空覆盖；上游联盟阵容或上游胜负变动导致某场参战联盟变化时，自动清理过期下游 `overrides` 且不误套用失效的官方旧场次比分。
  - **Web Worker 异步蒙特卡洛仿真（`playoffWorker.ts` + `playoffAsyncRunner.ts`）**：确定性路径在主线程即时计算，蒙特卡洛全盘采样与目标联盟 Swing Match 敏感度计算卸载至独立 Vite ESM Web Worker；`playoffAsyncRunner.ts` 实现 `60ms` 轻防抖合并、单调递增 `seq` 竞态丢弃、硬件核数自适应采样迭代（`hardwareConcurrency <= 4` 默认 `3000` 次，桌面端 `5000` 次），以及无 `Worker` 环境下的分片异步 Promise 降级。
- **`inbox.ts` (`useInboxStore`)**：
  - 管理站内系统通知（`messages: SystemMessage[]`，按 `msg.id` 幂等去重，上限 `200` 条）与 P2P 直发消息发件箱（`outbox: DirectMessageOutboxItem[]`，上限 `100` 条并优先保留 `PENDING_DELIVERY` / `DELIVERING` 待投递项）。
  - 按 `userStore.userId` 隔离持久化至 `localStorage`：`inbox-messages-<userId>` 与 `inbox-outbox-<userId>`；切换/登出用户时自动重载或清理。
- **`toast.ts` (`useToastStore`)**：
  - 全局轻提示队列（`toasts: Toast[]`，支持 `error | success | info | warning`，默认 `3500ms`，同 `message + type + detail` 去重防刷屏）；`showError()` 自动经 `errorHelper.formatUserFriendlyError()` 转译后展示（默认 `4500ms`）。

### `16.2 路由、国际化与视图转场 (router/index.ts / i18n.ts / transitionState.ts)`
- **Vue Router Hash 路由**（`createWebHashHistory()`，非 `login` 路由通过 `localStorage.getItem('scoutingpro-user')` 校验 `{ id, token }`，未登录重定向至 `/` 并保留 `query`）：
  - `/` (`name: 'login'`, `depth: 0`) → `LoginView.vue`
  - `/join` → 重定向至 `/` 并透传 `query`
  - `/dashboard` (`name: 'dashboard'`, `depth: 1`) → `DashboardView.vue`
  - `/event/:eventId` (`name: 'event'`, `depth: 2`, `props: true`) → `EventView.vue`
  - `/event/:eventId/team/:teamNumber` (`name: 'team-detail'`, `depth: 3`, `props: true`) → `TeamDetailView.vue`
- **视图转场（`transitionState.ts` + `router.beforeResolve`）**：基于 `canUseViewTransition()`（遵守 `prefers-reduced-motion: reduce` 与 `document.hidden`）及 `document.documentElement.dataset.{direction, transitionType, toType, fromType}`；通过全局单调递增 `claimGlobalVtEpoch()` / `getGlobalVtEpoch()` 协调路由级与局部/`user-profile` 转场（启动根级 VT 前调用 `skipActiveLocalViewTransition()` 清理活跃局部 VT，旧转场异步 `finished` 严格校验自身 `epoch` 与实例身份防止竞态误删新转场 `dataset`，并辅以 `router.onError` + `1200ms` failsafe）。从 `dashboard` 进入 `event` 或从 `event` 返回 `dashboard` 时同时触发 `event-card-shell`（整张 `.event-card` ↔ `.event-stage-shell`，前进 `540ms` 统一壳体与标题时长消除拖尾 / `460ms var(--motion-ease-liquid)` 收回，保持静态 `12px` `image-pair` 裁切以消除每帧位图圆角重栅格化，`z-index: 20`）与 `event-card-title`（前进 `540ms var(--motion-ease-spring-smooth)` 展开 / `540ms var(--motion-ease-liquid)` 收回，`mix-blend-mode: normal`，`z-index: 9999`）共享元素转场，期间强制屏蔽 `EventView` 内部 `topbar`/`topbar-right`/`tab-bar`/`tab-indicator`/`tab-content` 的 VT 名称以保持完整舞台留在 `event-card-shell` 内裁切收缩，非选中 `page-view` 在底层退隐缩放（`1 -> 0.975`）；**Dashboard → EventView 共享飞行四拍零重叠与按需锁定挂载**：`DashboardView.vue` 在空闲期预热轻量化 `EventView.vue` 壳层，`EventView.vue` 将 `ScoutingForm`/`MobilePhaseWizardForm` 与全部隐藏弹窗（`SasVerificationModal`、`SessionConflictModal`、`TakeoverPromptModal`、`RenameModal`、`OfflineSyncModal`、`MobileQrModal`、`AiSettingsModal`）异步化并通过首次打开锁存（`dockMounted`/`aiSettingsMounted`/`renameMounted` 等）按需挂载；`transitionState.ts` 新增 `isSharedDashboardEnter`、`markSharedDashboardEnter`、`beginRouteTransition`、`endRouteTransition` 与 `waitForRouteTransition(850)`（由 `router.beforeResolve` 绑定 `thisTransition.finished`，Promise 置于模块级避免 Vue `reactive` 代理），`EventView.vue` 严格执行四拍：① **飞行期**仅挂载 `.topbar`（飞行标题）、`.tab-bar` 与轻量 `.stage-flight-placeholder`（优先内存读取 `event` 跳过 `restoreFromCache`/`fetchEvents`）；② **框架稳定缓冲**（VT 结束后 `2 rAF + 80ms` 零 JS 争抢）；③ **当前 Tab 刷入**（单独 `preloadTab(activeTab)` 后置 `stageReady = true`，桌面 `ScoutingForm` 触发 3 阶段拼装，其余 Tab 播放 `420ms EASE_BLOOM` 纯合成层入场并清理 `will-change`）；④ **入场后两级水合**（让步 `440ms` 等入场播完再拉取 Tier 1 当前首屏核心数据，再让步 `160ms` 加载 Tier 2 非当前 Tab 状态、CRDT、WebRTC、离线补传与 AI 配置，随后空闲预热其余非 WebGL Tab；中途卸载通过 `pendingTimers`/`idlePreloadCleanup` 彻底取消）；`Login <-> Dashboard` `root` 转场采用方向深度位移（入场 `440ms EASE_BLOOM`，出场 `280ms EASE_OUT`，`±32px` + `scale(0.988)` + `blur(3px -> 0px)`）；同赛事 `event <-> team-detail` 内部滑出抽屉跳过根级 VT 以保持背景交互与滚动上下文，抽屉挂载时对 `.team-detail-view` 施加 `640ms EASE_BLOOM` 纯合成层张力形变（`translate3d(0, 18px, 0) scaleY(1.02 -> 1)` + `opacity`，移除大尺寸 `clip-path`）。
- **前端动效约束、实心液体体系与性能优先（`utils/motion.ts` + `utils/viewTransition.ts` + `utils/liquidOrigin.ts` + `utils/liquidDetach.ts` + `components/common/LiquidModal.vue` + `components/common/LiquidMorphPopover.vue` + `components/common/InboxWidget.vue` + `directives/liquidBloom.ts` + `components/common/MotionCollapse.vue`）**：
  - **200ms 时长下限及核心令牌（`utils/motion.ts` + `assets/main.css`）**：
    - 全仓可见动画/过渡时长下限为 `200ms`（`0.2s`，`MIN_MOTION_MS = 200` / `MIN_MOTION_S = 0.2`），由 `motionDurationFloor.test.ts` 与 `motionDurationScanner.ts`（已识别 `--motion-liquid-*` 及 `--motion-morph-*` 变量）守卫。短于 `200ms` 的过渡在赛场强光与手机端难以感知；高频点击的 `PhaseCycleTracker` HIT/MISS 靶区采用 `200ms` 配合 `--motion-ease-out`，保留即时按压响应；全局实心按钮按压使用独立 CSS `scale: 0.97`（不覆盖定位用 `transform: translateX/Y(-50%)`，并排除分段控件按钮以防点击瞬间缩水干扰矩形测量）。
    - **Solid Liquid 核心令牌（缓舒弹簧化）**：缓动 `EASE_LIQUID = [0.65, 0, 0.35, 1]`、`EASE_LIQUID_LEAD = [0.2, 0.9, 0.1, 1]`、`EASE_BLOOM = [0.16, 1, 0.3, 1]`，配合纯 CSS/WAAPI 物理采样弹簧曲线 `SPRING_LINEAR_CARD`（`--motion-ease-spring-card`，`ζ=0.62` ~8.3% 弹性过冲，用于模式分离、弹窗 FLIP、开关滑块）与 `SPRING_LINEAR_SMOOTH`（`--motion-ease-spring-smooth`，`ζ=0.76` ~2.5% 微过冲，符合抽屉/页面 `≤ 0.04` 约束，用于 Tab 条、面板与抽屉）；`motion-v` 弹簧 `SPRING_SNAPPY`（`0.24s, bounce: 0.14`）、`SPRING_LIQUID`（`visualDuration: 0.62, bounce: 0.14`）、`SPRING_CRISP`（`0.62s, bounce: 0.04`）、`SPRING_PAGE`（`0.60s, bounce: 0.04`）、`SPRING_GENTLE`（`0.68s, bounce: 0.04`，收敛 Dock 展开/侧栏/列表回流以符合页面与抽屉 `≤ 0.04`；`LIQUID_BUD` 单独保留内联 `0.68s, bounce: 0.12` 以维持小胶囊徽标手感）；已真删除未使用的 `SPRING_EXPAND`；时长常量 `LIQUID_MS = { tab: 540, tabContentDelay: 60, split: 700, modal: 700, modalSmall: 520, sheet: 640, disclosure: 480, disclosureExit: 340, popover: 480, popoverExit: 340, exit: 340, stagger: 55, listStagger: 40, listStaggerMax: 8 }`；同步写入 CSS 变量 `--motion-liquid-{tab: 540ms, split: 700ms, modal: 700ms, sheet: 640ms, disclosure: 480ms, disclosure-exit: 340ms, exit: 340ms}`、共用盒模型变形令牌 `--motion-morph-{duration: 480ms, exit-duration: 340ms, color-duration: 320ms, content-duration: 320ms, content-exit-duration: 200ms, content-delay: 120ms, ease: var(--motion-ease-bloom)}` 与 `--motion-duration-{normal: 340ms, slow: 640ms, page: 620ms, shared: 660ms, profile: 580ms}`（`@media (prefers-reduced-motion: reduce)` 下统一降级为 `200ms` / `delay: 0ms`）。
    - **统一弹窗/抽屉/折叠与共用 Inbox-Bloom 盒模型变形体系**：`MODAL_CARD`（入场 `0.64s`、`bounce: 0.12`，退场 `0.34s`）、`MODAL_BACKDROP`（入场 `0.48s` / 退场 `0.34s`）；`SHEET_BOTTOM` / `DRAWER_RIGHT`（入场 `0.62s` / 退场 `0.38s`）搭配挂载 WAAPI `640ms SPRING_LINEAR_SMOOTH` **纯合成层 `transform + opacity`** 边缘张力形变（移动端 `translate3d(0, 18px, 0) scaleY(1.02 -> 1)`，桌面端 `translate3d(20px, 0, 0) scaleX(0.975 -> 1)`，全面消除全高 `100vh clip-path` 与大面积 `box-shadow` 逐帧软件栅格化，并统一在 `.finished`/`cancel` 清理 `will-change`）。
    - **共用盒模型变形（`InboxWidget.vue` + `LiquidMorphPopover.vue` + `MotionCollapse.vue`）与设计取舍**：① **共用令牌与节律**：`InboxWidget.vue` 与新建单根透传组件 `components/common/LiquidMorphPopover.vue` 共用同一组 `--motion-morph-*` 令牌与 `--motion-ease-bloom` 曲线（展开 `480ms` / 收起 `340ms` / 色彩 `320ms`，内容延迟淡入 `320ms`、关闭先行快退 `200ms`；`InboxWidget` 大面板保留 `240ms` 内容延迟，`LiquidMorphPopover` 默认 `120ms`）。② **`LiquidMorphPopover.vue`（按钮触发浮层）**：替代 `AiContextRibbon`、`AiModelQuickSwitcher`、`RankingsTableToolbar`、`AiChatComposer`（thinking 及 `@`/`/` 补全）与 `AiVoiceCallOverlay`（Model / Voice / Thinking Level / STT Source 4 处设置下拉）中的百分比 `clipPath` 预设与原生 `<select>`；测量最终自然盒模型后，从触发器几何推算的小胶囊种子直接对绝对定位脱流壳体做 `width / height / border-radius / box-shadow / transform` 连续变形，期间锁定 `.liquid-morph-inner` 为目标内容宽并加 `contain: layout style`，避免文字压扁、框内逐帧重排、整页回流与阴影裁切，且中途点击由 CSS 原生平滑折返（`MODE === 'test'` 下同步直出）；取舍上未采用会冻结整页交互的 View Transition。③ **`MotionCollapse.vue`（含迁移接入的 `AiModelChipInput` `.fetched-models-drawer` 与 `AiVoiceCallOverlay` `.voice-settings-panel`）**：保留文档流友好的 CSS Grid `0fr <-> 1fr` 与等比 `scale(0.985 -> 1)` + `±6px` 位移（避免内联盒模型测量抖动），对齐共用 `--motion-morph-*` 时长与 `bloom` 曲线，种子改用平滑 `round 14px`（消除 `999px` 收尾直角突变），内容打开延迟 `80ms` 淡入、关闭先行 `200ms` 淡出；同时新增可选 `allowOverflowWhenOpen` 与 `forceOverflow`（在展开落定或内部打开浮层时放行 `overflow: visible` 与 `clip-path: none`，关闭前重提交 `inset(0)` 避免跳变），避免裁切内部 `LiquidMorphPopover`。④ **`createLiquidPopoverMotion`（供 `AiTeamHoverCard` 与 `MobileStatusPill` 非 VT 降级使用）**：同步对齐 `480ms` / `340ms` `EASE_BLOOM`、平滑 `14px` 种子圆角、`0.08s` 透明度延迟与负 `inset(-20% ...)` 阴影保护。⑤ **已真删除退役**：`utils/liquidDisclosure.ts`、`utils/liquidSeparation.ts`、`playLiquidDropletMorph`、`playLiquidSeparation`、`playLiquidTriggerRecoil` 及 `MotionCollapse` 的 `neck` / `trigger` prop 保持零残留；仅保留 `useLiquidMorph` 与 `LIQUID_BUD`/`LIQUID_PUSH`。
  - **豁免清单**：① `prefers-reduced-motion: reduce` 媒体查询块内的降级时长；② `delay` / `stagger`；③ `0ms` 瞬时离散切换（如 `z-index 0ms step-start`）；④ 直接操控或实时数据跟随（如拖拽、语音音量 orb、CAD 关节 rAF、`OfflineSyncModal` 进度条 `scaleX`、`RankingsTable` `AnimatedNumber` `useTween(360)`）；⑤ 局部 VT 期间被伪元素遮盖的 `motion-v` 瞬时状态切换（`VT_INSTANT_TRANSITION = { duration: 0 }`；上述 ④⑤ 需标注 `motion-exempt: <原因>`）。
  - **点击原点追踪、纯合成层按钮分离（Button-Detach）与液体绽放指令（`utils/liquidOrigin.ts` + `utils/liquidDetach.ts` + `components/common/LiquidModal.vue` + `directives/liquidBloom.ts`）**：
    - `main.ts` 全局安装幂等 `installLiquidOriginTracker()`，通过 `{ capture: true, passive: true }` 的 `pointerdown` 记录 `{ x, y, t }` 并快照最近触发交互元素（含 `rect`、`borderRadius`、`backgroundColor` 与 `borderColor`），并在 `Enter` / `Space` `keydown` 时清空原点；`consumeLiquidOrigin(800)` / `consumeLiquidTrigger(800)` / `peekLiquidTrigger(800)` 读取并消费 `800ms` 内有效激活数据，超时、缺失或键盘触发返回 `null` 并退回居中绽放。
    - **弹窗方向锚定轻弹落定（Directional Lift & Crisp Settle，`utils/liquidDetach.ts` + `components/common/LiquidModal.vue` + `AiSettingsModal.vue` + `PlayoffMatchInspectorModal.vue`）**：`openLiquidDetach` / `closeLiquidDetach` / `useLiquidDetach`（兼容点击后立即卸载的菜单触发器快照 `snapped.rect`）不调用会冻结整屏交互的 `startViewTransition`，也不挂载顶层 SVG 液滴叠层或扭曲触发按钮形状；弹窗入场零等待从 `opacity: 0, scale(0.94)` + 朝向触发器钳制微位移（`dx ∈ [-32, 32]px`、`dy ∈ [-24, 24]px`，居中心触发回退 `dy = 12px`）配合柔化锚点 `transformOrigin`（钳制在 `[20%, 80%]`）以 `EASE_BLOOM` 立即轻弹落定（`large` `380ms` + 前 `6` 个 `[data-bloom-item]` `70 + index * 35ms`、`260ms` 上浮显影 / `small` `300ms` 无子项错峰，`MobileQrModal` 二维码显影同步调整为 `delay: 140ms, duration: 340ms`；遮罩同步 `260ms EASE_OUT`）；关闭时 `240ms EASE_OUT` 向触发按钮回缩 `55%` 位移 + `scale(0.96)` 并恢复焦点，中途打断同步清理 WAAPI 句柄（设计取舍：彻底退役按钮 SVG 液滴分离以消除按钮失去 `:hover` 变灰后描边残留高亮及 `280ms` 空白等待期）。`useUserProfileTransition.ts` 与 `MobileStatusPill.vue` 共享的 `buildLiquidVtOpenFrames` / `buildLiquidVtCloseFrames` 几何计算内联于 `liquidDetach.ts`（`resolveVtArcTrajectory`），保持四拍/三拍连续减速 VT 轨迹不依赖已退役的 `liquidSeparation.ts`。
    - 全局注册 `v-liquid-bloom="'large' | 'small'"`（默认 `'large'`）：在非 VT/非减动效下执行**纯 GPU 合成层原点 FLIP-Bloom**（设置 `transform-origin: ox oy`，卡片从 `translate3d(dx, dy, 0) scale(0.88)`、`opacity: 0` 以 `SPRING_LINEAR_CARD` 在 `700ms`/`520ms` 弹开落定，**全面移除全弹窗 `clipPath: circle(...)` 逐帧软件遮罩栅格化**；仅 `'large'` 对前 `6` 个 `[data-bloom-item]` 子节点施加 `140 + index * 55`ms、`400ms` 交错显影；动画结束自动清理 `will-change`，卸载时 `cancel()`）。
  - **局部 VT 工具（`utils/viewTransition.ts`）**：
    - 导出 `VT_INSTANT_TRANSITION`、`clampMotionMs`、`canUseViewTransition`、`claimGlobalVtEpoch`、`getGlobalVtEpoch`、`registerExternalLocalVtSkip`、`skipActiveLocalViewTransition`、`runLocalViewTransition`、`animateVtPseudo`、`rectFrame`、`liquidDragFrames`。
    - `LocalTransitionType` 联合类型为 `'tab-switch' | 'liquid-split' | 'liquid-merge' | 'liquid-expand' | 'liquid-modal-open' | 'liquid-modal-close' | 'scout-split' | 'scout-merge' | 'image-zoom'`。局部 VT 在 `<html>` 写入 `data-vt-scope="local"` 与 `data-transition-type`，在 `App.vue` 严禁在 `html[data-vt-scope='local']` 与 `::view-transition-*` 之间加后代空格（由 `viewTransition.test.ts` 静态门禁守卫），屏蔽壳层与非当前类型目标的 `view-transition-name`。**严禁在 `startViewTransition` `update` 回调内部 `await requestAnimationFrame` 或 `setTimeout` 轮询**。
  - **主视图、Tab 工作台平移、多组拼装、排行榜接力与 Inbox 直接变形清单**：
    - **EventView 经典高光条 + 100% 工作台连续平移（`EventView.vue` + `EventView.css`）**：废弃并移除 `.tab-pill-glider` 圆角底块、`color-mix` 透明背景混合与 `.tab-btn-label`，恢复通栏同宽 `2px` `--primary` (`#39FF14`) 底部高光条 `.tab-indicator`（`bottom: -1px; height: 2px; z-index: 3`），使用单合成层 `transform: translate3d(calc(var(--tab-index) * 100%), 0, 0)` 配合 `540ms var(--motion-ease-spring-smooth)` 平滑滑行。桌面端 `.tab-t2-forward-*` / `.tab-t2-back-*`（`600ms`）与移动端 `.tab-mob-forward-*` / `.tab-mob-back-*`（`580ms`）采用全宽 `translate3d(±100%, 0, 0)` 同步双向平移（新页 `z-index: 2` `opacity: 0.25 -> 1`，旧页 `z-index: 1` `opacity: 1 -> 0` over `460ms`/`440ms`）配合 `KeepAlive` 与 `contain: layout style`，并通过 `@before-leave="onTabBeforeLeave"` / `@after-leave="onTabAfterLeave"` / `@leave-cancelled="onTabAfterLeave"` 锁定已滚动离开页面的视觉 `top: ${baseTop - scrollTop}px` 并重置滚动条，零 `startViewTransition` 冻结。
    - **ScoutingForm 离场淡出修复、三段式多组拼装与 Single↔Alliance `0.7s` 弹簧重构（`ScoutingForm.vue` + `ScoutingForm.css`）**：移除 `.scouting-wrapper` 根节点的 `animation: tactical-stagger-rise ... both` 关键帧锁定（避免 CSS `forwards` 层叠优先级压制 Vue `<Transition>` 离场 `opacity`/`transform`）；从 Dashboard 首次进入时由 `assemblyStage`（`0` Top/TeamInfo -> `1` Auto/Teleop `baseWait+80ms` -> `2` Endgame/Submit `baseWait+160ms`）分 3 帧挂载并以 WAAPI `fill: 'backwards'` + `SPRING_LINEAR_CARD` 执行多组方向性拼装动效（上 `560ms` / 左 `580ms` / 右 `600ms` / 左 `600ms` / 下 `620ms,580ms`，`editRecord`、`assignedTask` 或再次 `onActivated` 直接收口至 `2`，测试与减动效同步直达 `2`）。移除 `.team-column` 外层 `<MotionPresence mode="popLayout">` 与逐帧 `clipPath`，改为原生 `<div class="team-column">` 配合 `switchScoutMode` **700ms (`LIQUID_MS.split`) `SPRING_LINEAR_CARD` 纯合成层 GPU FLIP + Team 2 弹簧浮现**（桌面横向 `translate3d(-36px,0,0) scale(0.94,0.985)`，窄屏纵向 `translate3d(0,-24px,0) scale(0.985,0.94)`）；`.mode-pill-slider`（`440ms`）与 `.spdt-thumb`（`460ms`）同步升级 `--motion-ease-spring-card`。
    - **RankingsTable 与 HistoryList 统一定频右侧逐条滑入接力（`composables/useRightSlideCascade.ts` + `RankingsTable.vue` + `HistoryList.vue`）**：
      - 两表共用 `useRightSlideCascade`（`RIGHT_SLIDE_CASCADE`: `baseDelayMs = 240ms`, 固定单条步进 `stepMs = 85ms`, `durationMs = 540ms`, `maxVisibleItems = 20`, `SPRING_LINEAR_SMOOTH`, `fill: 'backwards'`），在首屏加载与 `KeepAlive` `onActivated` 重入时按真实可见/近视口范围逐条从右向左 `translate3d(84px, -6px, 0) scaleY(0.94) -> 0, 1` 顺延展开；**刻意不按列表总长度压缩也不对可见行设低上限封顶截断**，保证少条目与多条目下相邻两行加载间隔严格恒定为 `85ms`、`240ms` 起步延迟确保面板先随工作台平移动效滑入视野再清晰显现列表伸长，且滚出视口下方的超长余项不挂 `opacity: 0` 延时阻塞快速下滑；`prefers-reduced-motion: reduce` 与后台 CRDT 增量刷新均跳过接力。
      - `RankingsTable.vue`：实时刷新由同步计算的 `sortedOrderKey` 绑定 `:layout-dependency="`${sortTriggerSeq}-${sortedOrderKey}`"` 在同帧触发 `index < 40` 的 `<motion.tr layout="position">` 行间 FLIP 换位，并在用户切换排序/筛选或实时名次变化时立即 `cancelCascade()` 解除仍在排队的入场延迟，确保 `.rank-delta-pill`（`▲N`/`▼N`）与换位动画不被 `fill: 'backwards'` 遮挡；动画结束释放内联 `transform` 保证双列 `position: sticky` 冻结列不被破坏。
      - `HistoryList.vue`：卸载 `<transition-group>` 旧 `appear` + `translateY(8px)` 竖向淡入，仅保留本地 `addRecord`（`LIQUID_BUD`）与本地 `deleteRecord`（`LIQUID_BUD.exit`）单条动效；CRDT 后台同步增量更新维持零动画。
    - **InboxWidget 恢复直接盒模型变形（`InboxWidget.vue`）**：卸载 `<LayoutGroup id="inbox-morph"><motion.div layout>`、`BLUR_CROSSFADE` 与 `LIQUID_BUD`/`ICON_SWAP` 弹簧，恢复 `.inbox-morph-container` 无回弹直接 CSS 圆形 (`56×56px, 50%`) ↔ 面板 (`350×430px, 16px`) 连续变形（`width/height/border-radius/box-shadow` `480ms var(--motion-ease-bloom)`，`background-color/border-color` `320ms var(--motion-ease-bloom)`）与 `.fade`/`.fade-delay`（`320ms`，进延迟 `240ms`，出 `200ms` 满足时长下限）。
    - **AI Copilot Dock、Playoff 与全局动效算力收口**：`AiCopilotDock.css` 移除 `container-type: inline-size` 上的 `width/top/right/bottom` CSS 过渡，改为 `AiCopilotDock.vue` 展开/收起触发时通过 `flush: 'pre'` 单次测量执行 `640ms` `SPRING_LINEAR_SMOOTH` 纯合成层 FLIP，仅触发一次 `ResizeObserver` 避免逐帧 Markdown 重排；`PlayoffBracketTree.vue` 列/胜者线揭晓与 `PlayoffProbabilityMatrix.vue`（由 ~80 单元格压缩为 ≤10 行逐行入场 stagger，`380ms`）改用纯 `transform + opacity`；`PlayoffSimulatorView.css` 移除 `.po-bracket-canvas` 的 `width` 过渡与 `.po-editor-aside` 移动端的 `padding` 过渡（仅保留 `grid-template-rows` 与合成层属性）；`AiEmptyState.vue` 停止空闲 `.empty-hero-badge .material-icons` 无限 `ai-badge-breath` 循环动画；`EventView.css` `.copilot-stream-dot` 移除 `box-shadow` 发光；`PhaseCycleTracker.vue` HIT/MISS 靶区及 `DashboardView.css` `.event-card` 移除 `box-shadow` 过渡避免逐帧阴影重绘；`ConnectionStatus.vue` 停止空闲 `.waiting .status-icon` 的无限 `pulse` 定时器；`ImagePreviewModal.vue`（开图 `600ms` / 关图 `360ms`）、`MobileStatusPill.vue`、`TagPicker.vue` 与 `PlayoffAllianceEditor.vue` 保留各自专用局部 VT。
    - **已真删除退役（生产代码零残留）**：`.tab-pill-glider` / `.tab-btn-label`（`EventView.vue` / `EventView.css`）、`event-tab-pill`、`.tab-active-bg` / `layout-id="event-tab-active-bg"`、`.po-seg-active-bg`（`PlayoffSimulatorView` 仅保留 `po-seg-indicator` 搭配 `SPRING_LIQUID`）、`.liquid-detach-shell` 整屏 VT 规则（由纯 GPU WAAPI 接管）、`utils/liquidSeparation.ts`、`playLiquidDropletMorph` 与顶层 SVG 液滴桥接（`svg[data-liquid-bridge]` / `[data-liquid-overlay-host]`）、`tactical-stagger-rise` 对 `.scouting-wrapper` 根节点的 `forwards` 锁定、`InboxWidget` 外层 `LayoutGroup`/`BLUR_CROSSFADE` 替换壳、`SPRING_EXPAND`（`utils/motion.ts`）、`.accordion-collapse-wrapper`/`.accordion-inner-content`（`RenameModal.vue`）、`AiContextRibbon.vue` 原生 `<select class="persona-select">` 与 `onPersonaSelectChange`，以及 `AiVoiceCallOverlay.vue` 设置抽屉内 4 个原生 `<select>` 与 `.voice-setting-row select`。
  - **核心设计取舍与有意不做（边界）**：
    - **实心液体与算力边界（Compositor-First）**：弹窗、抽屉与全局遮罩全量清除 `backdrop-filter` 磨砂与大面积高饱和发光外晕、禁用 SVG `goo` 滤镜，并严格避免在含数十/上百表单控件或 `box-shadow` 的大容器上叠加动态 `clip-path`、`width/height`、`border-radius` 动画或 `MotionPresence mode="popLayout"`（仅在右下角微尺寸独立浮动角标 `InboxWidget` `.inbox-morph-container` 上保留直接盒模型形变，以兼顾手感与极低局部重绘面积），将重渲染从单核 CPU 布局/软件栅格化彻底卸载至 GPU 合成层。
    - **List/Table 与高频交互节制**：`HistoryList.vue` CRDT 后台增量同步**零动画**（仅首屏 `40ms` stagger 与本地增删）；`RankingsTable` 排序 FLIP 上限 `40` 行；`PhaseCycleTracker`、白板拖拽、3D CAD `rAF` 与语音音量 orb 排除 VT；`PlayoffSimulatorView` 子 Tab 与 `MobilePhaseWizardForm` 不用 VT 以避免伪元素栈冲突或丢焦点；`ConnectionStatus.vue` 仅对 `unstable` 瞬态闪烁提示，常态 `waiting` 保持静态避免空闲帧计时器耗电。
- **国际化（`i18n.ts`）**：`vue-i18n`（`legacy: false`），词典文件位于 `frontend/src/locales/en.json` 与 `frontend/src/locales/zh.json`，默认 `'en'`，通过 `switchLanguage('en' | 'zh')` 同步更新 `localStorage['app-locale']` 与 `document.documentElement.lang`。

### `16.3 全局浏览器存储键汇总 (localStorage / sessionStorage / IndexedDB)`

| 存储介质 | 键名 / 库名 | 所属模块 | 用途 |
|---|---|---|---|
| `localStorage` | `scoutingpro-user` | `stores/user.ts`, `router/index.ts`, `services/api.ts`, `crdtApi.ts` | 当前登录用户会话 `{ id, username, token, ... }` |
| `localStorage` | `app-locale` | `i18n.ts` | UI 语言偏好 (`'en' \| 'zh'`) |
| `localStorage` | `inbox-messages-<userId>` / `inbox-outbox-<userId>` | `stores/inbox.ts` | 按用户隔离的系统通知与直发消息发件箱 |
| `localStorage` | `scoutingpro_events` / `scoutingpro_current_event` | `stores/events.ts` | 赛事列表与当前选中赛事缓存 |
| `localStorage` | `sp27_records_<eventId>` / `sp27_official_matches_<eventId>` / `sp27_advancement_<eventId>` / `sp27_banned_teams_<eventId>` / `sp27_records_active_event_id` / `scoutingpro_records` / `scoutingpro_officialMatches` / `scoutingpro_advancement` / `scoutingpro_bannedTeams` / `scoutingpro_tags` | `stores/records.ts`, `stores/events.ts` | 比赛侦察记录、按赛事隔离及全局兼容的官方赛果/晋级分/禁选队伍与标签本地缓存 |
| `localStorage` | `sp27_pit_records_<eventId>` / `sp27_pit_teams_<eventId>` | `stores/pitScout.ts` | Pit 记录与官方战队底册缓存 |
| `localStorage` | `scoutingpro27_schedule_<eventId>` / `scoutingpro27_assignments_<eventId>` | `stores/schedule.ts` | 赛程与排班缓存 |
| `localStorage` | `sp27_custom_fields_<eventId>` / `sp27_cf_<eventId>` | `stores/customFields.ts`, `stores/events.ts` | 赛事自定义字段缓存 |
| `localStorage` | `sp27_team_tags_<eventId>` / `sp27_known_scouts_<eventId>` | `services/scoutStorage.ts`, `stores/events.ts` | 战队标签与已知侦察员缓存 |
| `localStorage` | `sp27_active_draft_<eventId>` | `useScoutingDraft.ts` | 桌面端比赛侦察未提交草稿 |
| `localStorage` | `sp27_mobile_active_draft_<eventId>` | `useMobileWizardForm.ts` | 移动端向导比赛侦察未提交草稿 |
| `localStorage` | `sp27_clock_anchor_<eventId>` | `services/clock/calibratedClock.ts` | 赛事校准时钟锚点偏移缓存 |
| `localStorage` | `sp27_whiteboard_v1_<eventId>` | `useTacticalWhiteboard.ts`, `whiteboardChains.ts` | 战术白板本地状态（含 `WhiteboardStroke` 可选多笔连线元数据 `chainId`/`order`/`linkedFromId` 与多行直接板面文本标注，向后兼容 v1） |
| `localStorage` | `sp27_playoff_v1_<eventId>` | `stores/playoff.ts`, `stores/events.ts` | Playoff Mode 纯本地推演状态（赛制/阵容/假设锁/方案快照、已生效官网数据与离线恢复后台静默缓存，不跨用户同步） |
| `localStorage` | `sp27_pitbox_local_v1_<eventId>` | `stores/pitBox.ts`, `stores/events.ts` | Pit Hub 纯本地 3D CAD 元数据、模型单位、DOF 关节绑定与动作预设（不进入 CRDT） |
| `localStorage` | `sp27_pitbox_bat_logs_v1_<eventId>` | `stores/pitBox.ts`, `stores/events.ts` | Pit Hub 本地电池带载/充电/赛后检测趋势日志（每块电池最多保留 24 条） |
| `localStorage` | `scoutingpro_rankings_custom_cols` | `useRankingsCustomColumns.ts` | 排行榜自定义显示列 |
| `localStorage` | `sp27_ai_dock_open` / `sp27_ai_dock_width` / `sp27_ai_dock_expanded` / `sp27_ai_my_team_by_event` / `sp27_ai_active_profile_id` / `sp27_ai_voice_prefs` / `sp27_ai_mode` / `sp27_ai_thinking_mode` | `stores/aiModules/{aiDockState,aiProfiles}.ts`, `voiceCatalog.ts` | AI 侧边栏布局、我方队号、激活档案 ID、语音偏好、Ask/Turbo 模式与按次思考深度 |
| `localStorage` | `sp27-cloud-pwa-url` / `sp27-custom-broker` / `sp27-disable-turn` | `MobileQrModal.vue`, `signaling.ts`, `clientSession.ts` | 云端 PWA 地址、自定义 MQTT/WS 信令、禁用 TURN 开关 |
| `localStorage` | `sp27_device_identity` / `scoutingpro_verified_sas_<inviteCode>_<pubHex>` / `scoutingpro_verified_sas_<inviteCode>_<userId>_<pubHex>` / `sp27_epoch_<INVITE_CODE>` | `crdtStore.ts`, `sasManager.ts`, `epochStore.ts` | 设备标识、已验证 SAS 与 Host Epoch 缓存 |
| `localStorage` | `sp27_dismissed_update_version` | `composables/useAppUpdater.ts` | 桌面端与 Android 端用户选择「跳过此版本」的 Release 版本号（出现更高版本时自动重新提示） |
| `localStorage` | `sp27_dev_log_lease` | `services/devLogClient.ts` | 仅开发期由开发机 Host 授权的移动 PWA 临时日志采集租约 `{ inviteCode, hostSessionId?, expiresAt, bootCount? }`（默认 15 分钟 TTL、按 `bootCount * 1_000_000` 递增 `seq` 防止跨刷新主键/去重冲突、重连非开发主机 8 秒自动失效清除，正式环境永不签发） |
| `sessionStorage` | `sp27_nav_pos_<eventId>` | `stores/navigation.ts` | 页面跳转滚动位置与 Tab 上下文 |
| `sessionStorage` | `sp27-active-broker` | `LoginView.vue`, `QrScannerModal.vue`, `webrtc/index.ts` | 当前会话激活的信令 Broker 地址 |
| `sessionStorage` | `sp27-pending-host-pin-<CODE>` | `QrScannerModal.vue`, `LoginView.vue`, `stores/events.ts`, `useScoutingSyncBindings.ts` | 二维码/URL 携带的 16 位 Host ECDSA 公钥指纹钉扎 (`&hp=`)，连接权威赛事后清理 |
| `sessionStorage` | `sp27_sw_reloaded_at` | `utils/pwaUpdater.ts` | PWA Service Worker 自动更新防循环重载冷却时间戳 |
| `IndexedDB` | `scoutingpro_security_v1` (`device_identity`, `trusted_peers`) | `utils/identityStore.ts` | ECDH/ECDSA P-256 设备密钥对与 TOFU 信任库（复用单例 IDB 连接，内存 `memTrustedPeers` 限 `200` 条 LRU） |
| `IndexedDB` | `sp27_crdt_<eventId>` | `services/crdt/crdtPersistence.ts` | TinyBase MergeableStore 本地持久化 |
| `IndexedDB` | `ScoutingPro_MobileMedia` | `services/mobilePhotoCache.ts` | 移动端 Pit 照片离线二进制缓存（复用单例 IDB 连接，内存缓存限 `24` 条 LRU，已同步照片按需读取） |
| `IndexedDB` | `sp27_cad_assets_v1` | `services/cadAssetStorage.ts`, `stores/pitBox.ts` | Pit Hub 离线 3D CAD 模型二进制（`.glb`/`.gltf`/`.fbx`/`.3mf`/`.stl`/`.obj`）与 SHA-256 去重缓存（复用单例 IDB 连接） |
| `IndexedDB` | `ScoutingPro_DevLogs` (`log_entries`) | `services/devLogClient.ts` | 仅开发期由开发机 Host 激活后缓存待上传移动 PWA 日志（上限 `1500` 条，默认休眠零写入，撤销或过期时全库清空） |

### `16.4 离线包导出格式 (frontend/src/utils/offlineSync.ts) 与共享前端工具 (frontend/src/utils/)`
- **离线包导出格式 (`offlineSync.ts` / `stores/playoff.ts`)**：
  - `.event` (`EventPackageFile`)：`{ format: 'SCOUTING_PRO_27_EVENT', version: 1, exportedAt, exportedBy: { userId, username, role }, event, schedule?, assignments? }`
  - `.info` (`SyncPackageFile`)：`{ format: 'SCOUTING_PRO_27_SYNC', version: 1, packetType: 'CLIENT_PUSH' | 'HOST_BROADCAST', eventId, eventName, sender, target: { recipientType, targetUserId?, targetUsername? }, syncRange: { recordCount, hasCrdtSnapshot? }, exportedAt, payload: { records, teamTags?, hostSessionId?, crdtSnapshot? } }`（客户端导出时仅保留 `scouting_records`, `member_identities`, `pit_records`, `pit_photo_keys`, `team_tags`, `pit_batteries`, `pit_ops_state` 七张表及本人记录）。
  - `.pitbox.json` (`PitBoxPackageFile`)：`{ format: 'SCOUTING_PRO_27_PITBOX', version: 1, exportedAt, eventMeta?: { eventId?, eventName?, teamNumber? }, robotDisplayName?, modelUnit: 'm'|'mm'|'cm'|'in', assetMeta, embeddedModelBase64?, joints, presets, cameraPresets? }`（导出复用 `triggerFileDownload`，导入严格校验 schema 后落盘 IndexedDB 与 `sp27_pitbox_local_v1_<eventId>`）。
  - `.playoff.json` (`PlayoffPackageFile`)：`{ format: 'SCOUTING_PRO_27_PLAYOFF', version: 1, exportedAt, eventMeta?: { eventId?, eventName?, ftcYear?, ftcEventCode? }, bracketSize: 4 | 6 | 8, allianceSize: 2 | 3, alliances: PlayoffAlliance[], overrides: Record<string, 'red' | 'blue'>, scenarios: PlayoffScenario[], lastOfficialSnapshot?: OfficialMatch[], lastOfficialAlliances?: OfficialAlliance[], lastOfficialTeamCount?: number | null, lastOfficialSyncAt?: string | null }`。
    - **严格 Schema 校验**：导入时校验 JSON 可解析性与顶层对象、`format === 'SCOUTING_PRO_27_PLAYOFF'`、`version === 1`、`bracketSize ∈ {4, 6, 8}`、`allianceSize ∈ {2, 3}`、`alliances` 数组元素合法性（联盟号与 2/3 机队号）、`overrides` 枚举 `'red' | 'blue'`、可选 `lastOfficialSnapshot`/`lastOfficialAlliances`/`lastOfficialTeamCount` 与 `scenarios` 结构；非法或损坏 JSON 拒绝导入并明确报错。
    - **双模式导入**：`'replace'` 模式以导入内容覆盖当前赛事推演状态并持久化（若包含 `lastOfficialSnapshot`/`lastOfficialAlliances` 则同步恢复官网快照与后台缓存）；`'as_scenario'` 模式保留当前推演不变，将导入包保存为一个新的命名 `PlayoffScenario` 快照。
    - **JCEF / PWA 下载兼容**：导出复用 `triggerFileDownload(filename, content, 'application/json')`（`offlineSync.ts`，通过 `Blob` + `<a download>` 触发浏览器/PWA 下载并兼容 JCEF `CefDownloadHandler.onBeforeDownload` 原生保存对话框）。
- **关键共享工具 (`frontend/src/utils/`)**：
  - `userId.ts`：RFC 4122 v3 MD5 确定性 `userId` 生成器，与后端 `UserUtil.generateDeterministicUserId` 字节级一致。
  - `identityStore.ts`：IndexedDB 设备 ECDH/ECDSA P-256 密钥与 TOFU 多设备信任评估（`TRUSTED_MATCH` / `TOFU_FIRST_SEEN` / `KEY_ROTATION_ALERT` / `MULTI_USER_DEVICE_SWITCH`）。
  - `tournament.ts`：`normalizeTournamentLevel`、`normalizeMatchSeries`、`getRecordTournamentLevel`、`getRecordMatchSeries`、`getMatchCompositeKey`、`formatMatchBadge`（`Q1`/`P2`/`P14-1`）、`getTournamentLevelOrder`、`sortRecordsChronologically`、`getMatchLevelPrefix`（`'Q' | 'P'`）、`isAssignmentCompleted`。
  - `bragIndex.ts`：`calculateBragIndex(claimed, actualMatches)`（BIOBUZZ 2026-2027 展位自述与赛场实测对账，排除 `isBroken` 场次）。
  - `errorHelper.ts`：`ApiError` 与 `formatUserFriendlyError()`（网络离线、超时、鉴权失败等统一中文化/i18n 转译）。
  - `csvExport.ts`：`downloadCSV(filename, headers, rows)`（触发浏览器/JCEF 下载回调）。
  - `pwaUpdater.ts`：`registerPwaServiceWorker()`（仅非桌面端 `isDesktopHost() === false` 时以 `updateViaCache: 'none'` 注册 `./sw.js`，监听 `visibilitychange`/`pageshow`/`online` 与周期探测 `registration.update()`，并在旧版控制器被新 SW 接管时经 `sp27_sw_reloaded_at` 5s 防循环冷却保护自动刷新页面）。
  - `analytics/playoffBracketTemplates.ts`：FTC 官方 4 / 6 / 8 联盟双败拓扑模板、败者组交叉防过早重赛连线与条件 Grand Finals Bracket Reset。
  - `analytics/playoffEngine.ts`：纯 TypeScript 无 DOM/Vue 计算内核（`inferPlayoffFormatFromOfficialData`、`inferProvisionalAlliancesFromMatches`、`buildTeamStrengthMap`、`evaluateAllianceStrength`、`matchOfficialPlayoffResults`、`matchOfficialPlayoffSchedules`、`calculateMatchupWinProb`、`resolveProjectedBracket`、`simulatePlayoffMonteCarlo`、`computeSwingMatches`；`resolveProjectedBracket` 对 `officialSchedule` 与 `simulatePlayoffMonteCarlo` 对 `officialResults` 均强制校验双方联盟阵容重叠，防止假设推演改写对阵后误锁旧官网结果）。
  - `analytics/playoffWorker.ts` & `analytics/playoffAsyncRunner.ts`：Vite ESM Web Worker 入口与异步调度器（`60ms` 防抖、单调 `seq` 竞态丢弃、低核移动端 3,000 / 桌面端 5,000 自适应采样及无 `Worker` 异步 Promise 降级；降级循环在候选关键场之间让出事件循环并检查 `isStale()`；`stores/playoff.ts` 在 `res && !res.error` 时更新结果、响应轻量输入签名重算、离线恢复且签名未变时保留手动假设锁，并随 `userStore.logout()` 重置内存状态）。
  - `cad/cadParseCore.ts`、`cad/cadThreeMfParser.ts`、`cad/cadParseWorker.ts`、`cad/cadWorkerRunner.ts`、`cad/cadModelLoader.ts`、`cad/cadKinematics.ts` & `cad/cadSceneOptimizer.ts`：生产级流式 Worker 3D 解析与加载流水线（`cadThreeMfParser.ts` 单次解压并过滤切片 G-code，以 4MB UTF-8 分块零 DOM 扫描 `.model` 与 Production `p:path` 多文件装配体，支持全部 6 种 3MF 单位、`<basematerials>`/`<m:colorgroup>`/`<m:pbmetallicdisplayproperties>` 智能分层索引复用与去冗余层级；`cadParseCore.ts` 支持流式分块 ASCII STL/OBJ、末尾填充与 RGB555 彩色二进制 STL、`o`/`g`/`usemtl` 多部件 OBJ 保留与顶点数颜色）；遵循依赖倒转原则由 `cadModelLoader.ts` 抽象注册表统一适配 `GLTFLoader`（`BASE_URL` Draco/Meshopt、外部 `.bin` 显式报错与法线补齐）、`FBXLoader`（`UnitScaleFactor` 识别、相机/灯光裁剪与 Phong/Lambert→PBR `MeshStandardMaterial` 升级）、Worker 3MF 分帧装配与共享材质/几何体池，支持 `CadLoadProgress` 阶段进度与 `AbortSignal` 取消加载；`cadAssetStorage.ts` 优先通过 IndexedDB `eventId` 索引按赛事查询与清理，真实 IDB 就绪时不再在内存常驻大体积二进制副本；`cadKinematics.ts` 保持纯场景图与运动学计算（确定性 `nodePath` 索引、Rest Pose 快照、Hinge/Slider 自由度变换、Cubic 预设插值与 Ghost/X-Ray Focus 材质隔离还原）。
    - **渲染优化、阻尼惯性与装配体树设计取舍（`cadSceneOptimizer.ts` / `RobotCadStage.vue` / `CadKinematicsPanel.vue`）**：
      - **单 RAF 防重入与静态场景冻结**：`renderTick` 使用 `isInRenderTick` 守卫拦截 `OrbitControls` `'change'` 事件的同步重入调度，彻底消除活跃帧内的 `requestAnimationFrame` 指数级倍增；`scene.matrixWorldAutoUpdate = false` 配合加载期一次性 `updateMatrixWorld(true)`，仅在 DOF 关节/爆炸/显隐/选中变更时执行定向脏更新，避免每帧对数千静态节点遍历计算矩阵。
      - **WebGL2 `BatchedMesh` 合批代理与 Ghost 回退**：`buildCadBatchProxy` 按 `(materialRef, attributeLayout)` 对同材质同属性布局的非透明静态网格合批为 `THREE.BatchedMesh`（关闭 `perObjectFrustumCulled` 与 `sortObjects`，跳过负行列式镜像节点与多材质/骨骼/透明网格），并通过 `batchId -> sourceMesh -> nodePath` 反向映射保留逐部件射线拾取、`setVisibleAt` 显隐与 `syncMatrices()` 运动学同步；开启 Ghost X-Ray Focus 时自动停用合批代理并回退原始场景树以保障半透明隔离渲染，避免修改原始材质与几何体拓扑（有意不做会破坏轮廓的运行时减面 Worker）。
      - **恒定角速度与帧率无关阻尼**：移除拖拽起止 `syncRendererSize()` 重建缓冲，改由 `computeStaticPixelRatio` 在加载期按面数/网格数静态分档（`>800k` 面或 `>1500` 网格锁定 `1`，`>300k` 面或 `>600` 网格上限 `1.5`）；`renderTick` 向 `controls.update(dt)` 传入夹紧至 `[0.001, 0.1]s` 的真实帧间隔，配合 `autoRotateSpeed = 2.5`（对应 `15°/s`）与基于 `1 - (1 - 0.055)^(dt*60)` 折算的阻尼系数实现跨刷新率一致的惯性手感。
      - **Assemblies 树形折叠与父级连选**：`CadKinematicsPanel.vue` 基于 `parentPath` 重建树索引，默认展开至顶层模块（单包裹根节点多展开一层），保留 `selectedNodePath` 单选模型并在选定大模块时通过子树前缀高亮（`.in-selected-subtree`）与 3D `Box3Helper` 包围盒联动呈现全部子部件，折叠按钮使用原生 `<button>` 与 `aria-expanded`（最小 24×24 CSS 像素）。
  - `pitbox/batteryEngine.ts`、`pitbox/schedulePredictor.ts` & `pitbox/nextMatchEngine.ts`：纯 TS 电池状态机/健康预警/智能选电推荐、双 `IN_ROBOT` 冲突检测、以及自动赛程延误探测与进度预测引擎（基于官方 `startTime` 与 `actualStartTime` 按赛段独立建模，采用 50% 崩溃点 **Median + MAD** 稳健离群检测自动剔除突发故障导致的两场异常大间隔个例与超过 25 分钟的计划中场休赛间隔，对正常内点施加 `0.85^age` 指数衰减近因加权估算运行效率 `efficiencyPct` 与 `paceRatio ∈ [0.65, 2.25]`，结合当前累计延后与 `CalibratedMonotonicClock` 实时底线逐场递推未来开赛时间；无 `actualStartTime` 时自动退化为实时超期延误检测，并在 `NextMatchCountdownCard.vue` 与 `ScheduleManager.vue` 双端展示）。

---

## 17. Android 原生壳、JS Bridge v1 与双 Flavor 架构（M0–M6）

> **阶段边界说明（M0–M6 全部实现）**：已完成工程骨架（M0）、安全上下文 WebView 桥接与前端适配（M1）、`connectedDevice` 前台保活 + `AlarmManager.setAlarmClock` 锁屏提醒（M2）、无网零路由近场信使（M3）、原生 NFC 电池读写与抗虚电触觉告警（M4）、可插拔 USB Serial 骨架与虚拟压降曲线（M5）、签名双风味 CI 自动发版与 App 内 SHA-256 + 证书连续性校验更新（M6）。L4 物理硬件（抗金属 NTAG215 实体贴标、真机充电器串口抓包、实体厂商 ROM Deep Doze）待现场实测验收。

### `17.1 固定安全源、资产加载与双 Flavor 隔离`
- **固定 WebView Origin**：`WebViewAssetLoader` 将 `android/app/src/main/assets/web/`（由 `npm run build:android` 产出 `frontend/dist-android` 后经 Gradle `syncWebAssets` 同步）托管于 **`https://appassets.androidplatform.net/`**。
  - `window.isSecureContext === true`，原生解锁 `crypto.subtle`（ECDH/ECDSA P-256）、Web Worker、WASM 与跨重启稳定的 `localStorage` / `IndexedDB`。
  - **路径穿越与 MIME 校验（`AssetLoaderFactory.kt`）**：拒绝 `..`、`\`、`%2e`、`%2f`、`%5c`、`%00` 与控制字符（含解码后复检）；显式映射 `.html`/`.js`/`.mjs`/`.css`/`.wasm`/`.json`/`.webmanifest`/`.svg`/`.woff2`/`.woff`/`.ttf`/`.png`/`.jpg`/`.jpeg`/`.webp`/`.ico`/`.glb`/`.gltf`/`.3mf`/`.stl`/`.obj` MIME。
  - **构建安全剥离**：`frontend/package.json` 的 `build:android` 强制注入 `VITE_DISABLE_HOST_DEV_LOG=true` 与 `VITE_ANDROID_SHELL=true`；`vite.config.ts` 在 `VITE_ANDROID_SHELL === 'true'` 时跳过 `VitePWA` 插件，避免打包无用的 `sw.js` / `workbox-*.js`。
- **双 Flavor 物理隔离（`android/app/build.gradle.kts`）**：
  - `full`（`HAS_GMS_NEARBY = true`, `DIST_FLAVOR = "full"`）：引入 `play-services-nearby:19.5.1` 与 `play-services-base:18.11.1`，运行期探测 GMS 可用性。
  - `foss`（`HAS_GMS_NEARBY = false`, `DIST_FLAVOR = "foss"`）：`src/foss/.../GmsNearbyProvider.kt` 为纯 Kotlin 桩，**DEX 字节码零 `com.google.android.gms` 引用**。
  - **AGP 9.2.1 + Kotlin 2.4.21 + KSP 2.3.16 工具链取舍**：AGP 9 内置 Kotlin 由 `org.jetbrains.kotlin.plugin.serialization:2.4.21` 对齐至 `2.4.21`（原生兼容 `play-services-nearby:19.5.1` 与 `kotlinx-serialization-json:1.13.0` 的 Kotlin `2.4.0` metadata），严禁应用 `org.jetbrains.kotlin.android` 与 `kapt`；`compileSdk = 36` 搭配 `core-ktx:1.18.0` 与 `okhttp:5.4.0`；Room 刻意锁定 `2.8.5`（不升 `androidx.room3` 3.0.x 以保持纯 Android 生态稳定性）。

### `17.2 Sp27AndroidBridge v1 协议与安全校验`
- **预注入（`WebViewCompat.addDocumentStartJavaScript`）**：仅限 `https://appassets.androidplatform.net`，在任何 Vite ESM 脚本执行前注入：
  - `window.__SP27_ANDROID_SHELL__ = true`、`window.__SP27_ANDROID_FLAVOR__ = "full" | "foss"`；
  - 窄作用域 `window.WebSocket` Shim：仅拦截 `ws(s)://appassets.androidplatform.net/ws/signal/*` 与 `ws://<RFC1918>/ws/signal/*`（转发给原生 OkHttp WebSocket），外部 `wss://` MQTT Broker / Gemini Live 等连接 100% 原样交回浏览器原生 `WebSocket`。
- **双向信道（`WebViewCompat.addWebMessageListener` `"sp27AndroidHost"`）**：
  - 严格校验 `isMainFrame && sourceOrigin == "https://appassets.androidplatform.net"`；非主框架或非白名单源直接丢弃。
  - JSON-RPC v1 信封：
    ```ts
    interface BridgeRequest  { id: string; method: string; params?: Record<string, unknown> }
    interface BridgeResponse { id: string; ok: boolean; result?: unknown; error?: { code: string; message: string } }
    interface BridgeEvent    { event: string; payload: unknown }
    ```
  - 二进制快车道：`TYPE_ARRAY_BUFFER` 帧头为 `[4B magic "SP2B"][4B big-endian jsonHeaderLen][UTF-8 json header][raw payload]`；不支持时自动回退 Base64 JSON。
- **桥接方法与推送事件表**：
  | 域 | 方法名 | 推送事件 | 职责与状态 |
  | :--- | :--- | :--- | :--- |
  | `system` | `getInfo`, `getInsets`, `haptic`, `bootReady`, `openAppSettings`, `getReadinessStatus`, `requestPermissions` | `system.insetsChanged`, `system.lifecycle`, `system.bootSplashFinished` | 设备/Flavor/GMS 状态、Edge-to-Edge CSS 安全区（`SystemBarStyle.dark` + 向上取整 + `onPageFinished` 复推）、原生 `VibrationEffect` 触觉反馈（`NativeHaptics`）、原生启动遮罩 0px 坐标回传交接（`system.bootReady` → `system.bootSplashFinished`）、权限/无线电/定位体检（`bluetoothEnabled`/`wifiEnabled`/`locationEnabled`/`locationServiceRequiredForNearby`；API ≤ 30 蓝牙扫描同样要求 `ACCESS_FINE_LOCATION`）、永久拒绝识别（`permanentlyDenied`）与安全降级设置跳转（`bluetooth`/`wifi`/`location`/`app_permissions`/`app_details` → 兜底 `ACTION_SETTINGS`，返回 `resolvedTarget`）（已交付） |
  | `net` | `setPairedLanHost`, `clearPairedLanHost`, `httpRequest`, `wsOpen`, `wsSend`, `wsClose` | `net.wsEvent` | OkHttp 5.4.0 局域网 HTTP/WS 中继与配对 Host 管理（已交付） |
  | `hostDb` | `request`, `getStats` | — | Android-as-Host 本地 Room SQLite WAL (`sp27_host.db`) 全业务路由与磁盘照片库（已交付） |
  | `file` | `saveOrShare` | — | SAF `ACTION_CREATE_DOCUMENT` 保存或 `FileProvider` 系统分享（已交付） |
  | `alarm` | `syncSchedule`, `cancelById`, `listActive`, `testFireAlert` | `alarm.actionTapped` | Room 持久化 + `AlarmManager.setAlarmClock` 精准唤醒与锁屏告警（已交付） |
  | `keepalive` | `start`, `stop`, `updateNotification`, `getState` | `keepalive.stateChanged` | `connectedDevice` FGS 启停、通知更新与超时降级通知（已交付） |
  | `nearby` | `setMode`, `start`, `stop`, `sendBytes`, `sendFile`, `acceptPeer`, `rejectPeer`, `startBleInbox`, `stopBleInbox`, `scanBleInboxes`, `stopBleScan`, `sendToBleInbox` | `nearby.peerFound`, `nearby.peerLost`, `nearby.connected`, `nearby.payloadReceived`, `nearby.transferProgress`, `nearby.error`, `nearby.bleInboxDeviceFound`, `nearby.bleInboxStatus` | Google Nearby 19.5.1 + AOSP BLE/Wi-Fi Direct + 免配对 BLE GATT Inbox 统一近场信使（已交付） |
  | `nfc` | `getStatus`, `setEnabled`, `armWrite`, `cancelWrite`, `unbindTagUid` | `nfc.tagRead`, `nfc.writeResult`, `nfc.error` | 前台 `enableReaderMode`（禁用 `FLAG_READER_SKIP_NDEF_CHECK`）、CRC-16/UID 防误覆写与写后回读（M4 已交付） |
  | `usb` | `listDevices`, `connect`, `disconnect`, `setParser`, `startRecording`, `stopRecording`, `exportRecording`, `injectVirtualProfile`（仅 Debug） | `usb.attached`, `usb.detached`, `usb.permission`, `usb.samples`, `usb.rawFrame`, `usb.error` | 可插拔串口传输（`usb-serial-for-android:3.12.0` + `setReadQueue(16)`）、5Hz 节流、断线草稿落盘与透明代理防刷新（M5 已交付） |
  | `update` | `check`, `downloadAndInstall`, `openReleasesPage`, `getInstallPermissionStatus`, `openInstallPermissionSettings` | `update.downloadProgress` | 零成本 GitHub Release 检测、SHA-256 与 API 26–36 证书指纹一致性校验（fail-closed）后拉起系统安装器（M6 已交付） |

### `17.3 LanRelayClient SSRF 防护与 Cleartext 设计取舍`
- **为什么 `network_security_config.xml` 不能对 RFC1918 写 XML `<domain>` 白名单**：Android `network_security_config` 仅支持域名/精确 IP，不支持 CIDR 网段；而 OkHttp 5 的 `Android10Platform` 会检查 `NetworkSecurityPolicy.isCleartextTrafficPermitted(hostname)`，若全局设 `false` 将拦截 `192.168.x.x`/`10.x.x.x` 局域网直连。
- **补偿安全边界（双层硬防护）**：
  1. `LanRelayClient.kt` 在应用层强制仅允许精确匹配的 `pairedLanHost` 且必须是严格十进制 RFC1918 IPv4（`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`，拒绝 `169.254.169.254`、`127.0.0.1`、公网 IP、八进制/十六进制变形、域名及 URL `@` 权威覆盖），HTTP 路径仅限 `/api/*`，WS 路径仅限 `/ws/signal/*`，并强制 `followRedirects(false)`、`followSslRedirects(false)`。
  2. `ShellWebClients.kt` 强制 `MIXED_CONTENT_NEVER_ALLOW`，拦截非 `appassets.androidplatform.net` 的页面跳转（`https://` 交系统外部浏览器，`http://`/`file:`/`javascript:` 直接拒绝）。
- **坑照片流代理与本地磁盘流式读取**：当已配对 LAN Host 时，`AssetLoaderFactory` 对 `GET /api/events/{eventId}/pit/photos/{key}` 透传 OkHttp 局域网请求以保障原生 `<img>` 标签无 Mixed Content；未配对时直接从应用私有目录 `filesDir/pit_photos/`（`AndroidHostPhotoStore`）同步流式返回（`Cache-Control: public, max-age=31536000, immutable`）。

### `17.4 后台保活、闹钟持久化与锁屏告警`
- **`PitKeepAliveService`（`LifecycleService`）**：固定使用 `FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE`（规避 Android 15 `dataSync` 6h 硬帽），同时重写 `onTimeout(startId)` 与 `onTimeout(startId, fgsType)`，触发时立即停止近场射频、发送降级通知、推送 `keepalive.stateChanged` 并 `stopSelf(startId)`。
- **双接收器安全隔离**：`PitAlarmFireReceiver`（`exported="false"`）仅接收内部 `ACTION_PIT_ALARM_FIRE` PendingIntent（禁止冷启 FGS，仅发 `CATEGORY_ALARM` 通知 + API 34+ 按 `canUseFullScreenIntent()` 附带全屏意图或降级 Heads-up）；`PitAlarmBootReceiver`（`exported="true"`）仅处理 `BOOT_COMPLETED` / `TIME_SET` / `TIMEZONE_CHANGED` / `MY_PACKAGE_REPLACED` 并从 Room 恢复未过期闹钟（过期 `> 2min` 自动剔除）。
- **`LockScreenAlertActivity`**：纯原生 View（零 WebView 瞬启），`setShowWhenLocked(true)` + `setTurnScreenOn(true)` + `FLAG_KEEP_SCREEN_ON`，`USAGE_ALARM` 响铃 60s 自动停止；点击「打开 Pit Hub」带 `EXTRA_DEEP_LINK_ROUTE` 拉起 `MainActivity` 并推送 `alarm.actionTapped`。
- **Room 2.8.5 `PitAlertDatabase`（v2，`MIGRATION_1_2`）**：`scheduled_alarms(id PK, eventId, kind, title, body, triggerEpochMs, deepLinkRoute, severity, matchBadge, batteryId, createdAtMs)`、`nfc_tag_bindings(tagUidHex PK, batteryId, eventId, boundAtMs)` 与 `usb_curve_drafts(id PK, batteryId, profileOrDevice, samplesJson, createdAtMs, updatedAtMs)`（保障 M0–M3 存量无损升级）。

### `17.5 无网近场信使（`NearFieldRouter`）`
- **二进制帧格式（`NearFieldFrameCodec`）**：`[6B magic "SP27NF"][1B version=1][1B payloadType][8B roomHashPrefix][16B packetId][4B payloadLen][payloadBytes]`（上限 `8 MiB`，`NearFieldDedupeCache` 1024 条 / 15min LRU+TTL）。
- **双引擎与无线电仲裁**：
  - `full` 默认 `AUTO`（探测 GMS 可用走 `GoogleNearbyEngine`：`Strategy.P2P_CLUSTER` + `ConnectionType.NON_DISRUPTIVE` / `BALANCED`（禁用已废弃 `setDisruptiveUpgrade`）+ `ConnectionInfo.authenticationDigits` 4 位校验码；无 GMS 自动降级 `AospWifiDirectBleEngine`）。
  - `AOSP_COMPAT` 强制使用 `AospWifiDirectBleEngine`（18B ≤ 24B BLE 广播 + `WifiP2pManager` + ECDH P-256 / HKDF-SHA256 / AES-256-GCM 加密 TCP + 4 位 SAS 指纹），实现国行无 GMS 机型跨品牌互通。
  - 在线保护：已连桌面 LAN Host 时切至 `NON_DISRUPTIVE` 防止抢占 Wi-Fi；无新连接 15 分钟自动停播停扫。
- **前端验签闭环（`services/scoutingSync/androidNearField.ts`）**：入站 `SYNC_PACKAGE` 经 `parseSyncPackage` + `validateSyncPackageSecurity` + 逐条 `verifyScoutingRecordSignature` 验签；入站 `CRDT_DELTA` 经 `sanitizeIncomingCrdtSyncBody` 净化后再合入 TinyBase。

### `17.6 前端最小适配边界`
- `useIsMobile.ts`：`isAndroidShell()` 时 `isMobileDevice()` 恒为 `true`（防平板横屏误判桌面）。
- `haptics.ts`：`isAndroidShell()` 时优先经 `androidBridge.system.haptic(style)` 调原生 `VibrationEffect`（绕过部分厂商 WebView 屏蔽 `navigator.vibrate()`），否则回退 W3C Vibration API 与 iOS Safari `<input switch>` 触发。
- `androidBridge.ts` & `MobileStatusPill.vue` / `EventView.css` / `InboxWidget.vue` / `TacticalWhiteboardView.vue` / `ToastProvider.vue`：初始化时主动调用 `system.getInsets()` 写入 `--sat`/`--sab`/`--sal`/`--sar`/`--ime-inset-bottom`，移动端顶部状态胶囊、内容区、底部悬浮组件统一读取 `var(--sat, env(safe-area-inset-top, 0px))` / `var(--sab, env(safe-area-inset-bottom, 0px))`，避免 Android WebView 中 `env()` 返回 `0px` 导致与状态栏/挖孔重叠；`utils/mobileToastAnchor.ts` 按优先级动态测量并写入 `--mobile-toast-top`（`MobileStatusPill` 优先级 `20` > `DashboardView` 折叠顶栏 `10`，间距 `10px`），确保移动端 `ToastProvider` 严格位于状态胶囊/顶栏下方且不遮挡交互控件；`App.vue` 通过 `toast-layer` View Transition 隔离与 `::view-transition, ::view-transition-group(*) { pointer-events: none; }` 防止路由转场期间吞掉快速点击。Android 自适应桌面图标、`monochrome` 主题图标与状态栏通知图标均直接由 `frontend/public/favicon.svg` 的 `SP>> 27` 矢量路径导出。
- `photoStorage.ts`：`isAndroidShell()` 时 `isDesktopHost()` 恒为 `false`（仅表示无桌面本地 Java/H2 后端）；新增 `canActAsHost()`（`isDesktopHost() || isAndroidShell()`）作为唯一 Host 权限门禁，严禁手机浏览器与云端 PWA 作 Host。活跃 Android Host 在 `hasAndroidLocalHostDb()` 为 `true` 时经 `uploadPitPhoto`（`hostDb.request`）写入原生 `filesDir/pit_photos/` + Room 索引（无桥接单测环境回退 `ScoutingPro_MobileMedia` IndexedDB）。
- `pwaUpdater.ts`：`isAndroidShell()` 时跳过 `./sw.js` 注册并主动注销历史残留 SW。
- `api.ts` & `adapters.ts`（`crdtApi`）：保持 `isStaticCloudHost()` 语义不变（未配对 LAN Host 的 Android Shell 仍为 `true`）；新增 `hasLocalHostStorage()` 与 `hasAndroidLocalHostDb()`，使未配对且已挂载 `window.sp27AndroidHost` 的 Android Shell 将 `/user/*`、`/events*`、`/records*` 与 CRDT 快照请求路由至 `androidBridge.hostDb.request`；已配对 LAN Host 时走 `androidBridge.net.httpRequest`；`system.lifecycle === 'paused'` 时在 Android Host 下主动调用 `flushAllCrdtToH2({ keepalive: false })`。`checkAppUpdate()` 经 `androidBridge.update.check(force)` 调用原生更新检测。
- `offlineSync.ts` & `csvExport.ts`：`triggerFileDownload` / `downloadCSV` 转调 `file.saveOrShare`。
- `AndroidNearFieldSheet.vue`、`BleDropoffSheet.vue`、`stores/nearby.ts`、`MobileStatusPill.vue`、`MobileBottomNav.vue`、`OfflineSyncModal.vue`、`EventView.vue` & `androidBridge.ts`：Android 原生壳入口（`isAndroidShell()`）打开锁存按需挂载的 `AndroidNearFieldSheet.vue`（含 BLE GATT Inbox 就绪徽标与扫描/投递卡片）；非 Android 壳下若浏览器支持 Web Bluetooth（HTTPS + Android Chrome/Edge PWA / 桌面 Chrome/Edge），在 `MobileStatusPill` HUD、`MobileBottomNav` 工具栏与 `OfflineSyncModal` 顶部展示免配对投递入口并打开 `BleDropoffSheet.vue`；iOS Safari/WebKit 明确降级为热点/离线 `.info` 文件引导（零无效按钮）。`dismissTopmostMobileOverlay()` 已纳入 `.near-field-sheet` 与 `.ble-dropoff-sheet` 支持 Android 返回键收起；入站 `sync_package` / `crdt_delta` 经 `androidNearField.ts`（含 `parseNearFieldEndpointDisplayName` 与动态 `handlers` 工厂）执行 ECDSA 验签与 Host 侧 CRDT 净化后合并至 Pinia/TinyBase/本地 Host 库。
- `QrScannerModal.vue`：扫到含 RFC1918 IPv4 的桌面局域网 URL 时自动 `setPairedLanHost`，扫到公网 Broker 时自动 `clearPairedLanHost`。
- `pitBox.ts`、`pitAlarmPlanner.ts`、`batteryNfcCodec.ts` & `pitBoxHardware.ts`：状态/电池/赛程变更时 500ms 防抖同步原生闹钟；NFC 合并强制 `cycleCount = max(crdt, tag)`；USB 采样经 `settleUsbCurveSamples` 结算 DCIR / 虚电诊断后写入 CRDT。
- `useAppUpdater.ts`、`AppUpdateModal.vue`、`AppUpdateReadyPill.vue`、`App.vue` & `DashboardView.vue`：在桌面 Host 或 Android Shell 下统一执行会话级一次的后台静默更新检查（`runSilentBackgroundUpdateCheck`，`App.vue` 2.5s / `DashboardView.vue` 1.5s 幂等触发）；**桌面端**发现含安装包的新版本时自动静默下载并校验 `SHA256SUMS.txt`，就绪后在 `AppUpdateReadyPill`（全局左下角浮层）、`DashboardView` 顶栏及 `AppUpdateModal` 展示一键「重启并升级」按钮（先 flush CRDT 再调 `/api/system/apply-update`）；**Android 端**静默检查后弹出 Toast + 顶栏红点提醒，弹窗内展示下载进度条、未知来源安装权限跳转按钮及 SHA-256/签名失败提示。
- `App.vue` + `utils/androidBootHandoff.ts` + `router/index.ts` + `ui/NativeSplashOverlay.kt` + `res/values-v31/themes.xml` + `frontend/index.html`：Android 冷启动改为**原生 `NativeSplashOverlay` + WebView 0px 坐标回传 Logo 飞跃**（推倒了原纯 Web `AndroidBootIntro` 与打字机方案，消除启动黑/白断层与人为等待）。**系统闪屏衔接**：`values-v31/themes.xml` 将 `windowSplashScreenBackground` 设为 `#0B0E10`、图标与品牌图设为 `1dp` 透明 `@drawable/splash_transparent_icon`，消除 Android 12+ 弹出系统圆框图标的断层。**零延迟原生渲染与真实进度**：`MainActivity.onCreate()` 在非深链冷启动时（`!SplashGeometry.isDeepLinkRoute(route)`；闹钟深链 `#/event/...` 直接跳过以免阻塞跳转）立刻在 `WebView` 顶层挂载静态 `NativeSplashOverlay`（SP27 logo `sp27_splash_logo`、Orbitron `ScoutingPro 27`、`developed by 27570 B.E.A.R.`、队徽 `sp27_splash_team_bear` 及底部进度条，资源均置于 `res/drawable-nodpi` / `res/font` 不增加 Web/PWA 包体积）；进度条直接绑定 `WebChromeClient.onProgressChanged`（`0.08→0.72`）、`onPageFinished`（`0.88`）与 `system.bootReady`（`1.0`）。**0px 无缝交接与自动登录分流**：`frontend/index.html` 在 `data-android-shell="true"` 下直接 `display: none` 隐藏旧版 `#web-boot-splash`；`App.vue` 同步加 `html.sp27-boot-morphing` 隐藏目标 logo（未登录为 `.login-brand-logo`，自动登录为 `.dashboard .brand-logo`）与 `html.sp27-boot-settled` 永久禁用登录卡片与 Dashboard 标题/操作栏入场位移（确保坐标立即静止，且交接移除 `sp27-boot-morphing` 时不会触发二次淡入闪烁）。`router/index.ts` 在 `sp27-boot-morphing` 覆盖期间跳过无意义的 `startViewTransition`（防自动登录 `/` → `/dashboard` 拖慢 620ms 并延迟目标测量）。`runAndroidBootHandoff` 在检测到有效缓存会话（`id && token`，与路由守卫同判据）时先等待自动登录跳转离开 `'login'`（上限 `1500ms`），并在 `--sat` 尚未写入时主动调 `system.getInsets()` 预同步安全区（`400ms` 超时兜底，防 Dashboard 顶栏少算状态栏高度），随后按路由测量 `.login-brand-logo` 或 `.dashboard .brand-logo` CSS 像素矩形与视口宽度并上报；若跳转至 `/event/...` 等非 landing 路由则上报 `hasTarget: false`。原生 `SplashGeometry.computeEffectiveScale` 优先采用 `webViewWidthPx / viewportWidthCss` 换算物理像素（规避非整数 DPI/字体缩放误差），执行 `200ms` 绿光扫字 → `220ms` 起错开重力掉落（`260ms`，55% 处透明度归零防叠压）→ `360ms` 起背景淡出（延迟 `80ms`、`320ms`）与零回弹 `PathInterpolator(0.22, 1, 0.36, 1)` `460ms` Logo 飞跃 → 结束时先移除 `sp27-boot-morphing` 并派发 `system.bootSplashFinished` 事件，经 `webView.postVisualStateCallback`（`160ms` 兜底）确认 WebView 光栅化真身后才撤掉原生层。无目标时 `260ms` 直接淡出；原生 `5000ms`、前端 `6000ms` 双重防卡死兜底。`prefers-reduced-motion: reduce` 或系统关闭动画缩放时跳过动效直接交接。
- **存储键新增**：`sessionStorage['sp27-paired-lan-host']`（保存配对桌面 RFC1918 Host 配置，支持冷启动/刷新恢复）。

### `17.7 NFC 二进制契约、USB Serial 骨架与零成本 CI 发版（M4–M6）`
- **NFC `application/vnd.sp27.bat`（大端序，上限 96B，Kotlin/TS 双端逐字节一致）**：`[0..1] "SP"`、`[2] schemaVer=1`、`[3..4] flagsBitmask`（13 位 `FalseChargeFlag` 位图，顺序对齐 `types/pitBox.ts`）、`[5] chemAndStatus`、`[6] verdictAndGrade`、`[7] falseChargeScore`、`[8..9] cycleCount`、`[10..11] voltageMv`、`[12..13] irTenthsMOhm`、`[14..15] baselineIrTenthsMOhm`（`0xFFFF` 为未测）、`[16..19] lastChargedEpochSec`、`[20..21] lastChargedMah`、`[22..23] lastChargeDurMin`、`[24..27] updatedAtSec`、`1B+N batteryId`（UTF-8 ≤ 16B）、`1B+M label`（UTF-8 ≤ 16B）、末尾 `2B CRC-16/CCITT-FALSE`。
  - **关键 API 陷阱规避**：`enableReaderMode` **严禁传入 `FLAG_READER_SKIP_NDEF_CHECK`**（否则 `Ndef.get(tag)` 稳定返回 `null`）；写入禁止 `makeReadOnly()`，遇 `TagLostException`/`IOException` 最多重试 3 次，写后必做回读校验并核对 Room `nfc_tag_bindings` 防串写。
- **USB Serial 可插拔骨架（M5）**：`UsbAttachProxyActivity` 透明分发 `USB_DEVICE_ATTACHED` 避免重建 `MainActivity`；权限 `PendingIntent` 强制 `setPackage` + `FLAG_MUTABLE`（API 31+）；内置 `RawStreamParser`（HEX/ASCII `.jsonl` 抓包录制）与仅 Debug 开放的 `VirtualCurveTransport`（健康 18A / 高内阻虚电 / `-ΔV` 假峰 3 条合成曲线），按 `200ms`（5Hz）批量推流，异常断线自动将采样草稿持久化至 Room v2 `usb_curve_drafts`。
- **签名发版与 `AndroidUpdateManager`（M6）**：
  - `.github/workflows/build-installer.yml` 并行构建 Windows MSI（`ScoutingPro27-windows-<ver>.msi`）与 Android 双风味 `build-android`（`ScoutingPro27-android-full-<ver>.apk`、`ScoutingPro27-android-foss-<ver>.apk`、`ScoutingPro27-android-full-<ver>.aab`；含 Gradle 缓存与 3 次退避重试规避 Maven Central 临时 `429`）；`versionCode = major*1_000_000 + minor*1_000 + patch*10 + (full=1|foss=0)`。`release` job 不再等待 macOS，先生成/合并统一 `SHA256SUMS.txt` 并立即发布 GitHub Release。
  - `.github/workflows/build-macos-installer.yml` 与 `.github/workflows/retry-macos-installer.yml`（**macOS 解耦补录与自动重试**）：因 GitHub 托管 `macos-latest` arm64 runner 经常容量不足排队超时，macOS DMG 拆为独立工作流（监听 `v*` tag 与 `workflow_dispatch`），构建完成后通过与主发布共享的 `concurrency: release-assets-<tag>` 并发组等待 Release 就绪、上传 `ScoutingPro27-mac-arm64-<ver>.dmg` 并原子合并 `SHA256SUMS.txt`；`retry-macos-installer.yml` 通过 `workflow_run`（首次快速重试）+ `schedule: */30 * * * *`（规避 `GITHUB_TOKEN` 递归抑制，48h 窗口内最多 8 次）仅对 `steps_count == 0` 或 runner 容量不足的临时失败执行自动重跑，绝不对真实编译/测试失败死循环。
  - CI 门禁校验 `apksigner verify`、`assets/web/index.html` 存在且零 `__sp27E2eBridge`/`devLogHost` 残留、`foss` DEX 零 `com/google/android/gms/` 引用；R8 `mapping.txt` 仅传私有 artifact；`release` job 汇总生成统一 `SHA256SUMS.txt` 并原子发布。
  - App 内安装强门禁（fail-closed）：校验 `canRequestPackageInstalls()`、GitHub HTTPS 及受控国内镜像前缀白名单（`gh-proxy.com` / `hk.gh-proxy.com` / `gh-proxy.org` / `v6.gh-proxy.com`）、`SHA256SUMS.txt` 逐字节匹配，以及 API 26–36 跨版本签名证书交集（API 28–32 `signingInfo == null` 回退 `GET_SIGNATURES`）；元数据发现支持三入口容灾（GitHub REST API → `scoutingpro27.pages.dev/api/latest-release` → `releases/latest` `302` 重定向 + `SHA256SUMS.txt`），APK 与校验和下载均支持多镜像自动故障转移。

### `17.8 Android 主机本地数据库（Room SQLite WAL `sp27_host.db`）与照片磁盘库`
- **为什么选择 AndroidX Room 2.8.5 + SQLite WAL（并严格禁用 PWA Host）**：
  - **独立于 `PitAlertDatabase`（`sp27_pit_alerts.db` v2）**：零新增 Gradle 依赖、兼容 `full` 与 `foss` 双风味及既有 R8 `-keep class com.bear27570.scoutingpro.storage.** { *; }` 规则，绝不触碰存量闹钟/NFC/USB 表结构。
  - **SQLite WAL 模式（`JournalMode.WRITE_AHEAD_LOGGING`）**：崩溃安全、读写并发无锁阻塞，且脱离 WebView 缓存生命周期（清理 WebView 缓存或系统 OOM 强杀不丢主机数据）；而浏览器/PWA 缺乏稳定原生数据库与后台保活能力，故在产品边界上严格禁止 PWA/手机浏览器作 Host。
- **13 张主机表 (`AndroidHostDatabase` v1)**：`host_users`（加盐 PBKDF2-HMAC-SHA256 密码哈希 + 不可变 `userId`，严禁明文）、`host_events`（RFC4122 UUID + `InviteCodeUtil` 7 位 Luhn mod 32 邀请码唯一索引）、`host_event_members`、`host_crdt_state`（支持 `409 stale_epoch` / `409 stale_revision` 及 `isDelta` TinyBase 快照合并）、`host_scouting_records`（`version > updatedAt` LWW 守卫）、`host_pit_records`、`host_official_teams`、`host_schedules`、`host_assignments`、`host_custom_fields`、`host_team_tags`（单队 15 标签上限与字符校验）、`host_banned_teams`、`host_pit_photos`。
- **事务级联删除**：`DELETE /api/events/{id}` 对 Host 执行 Room 事务级联清理全部子表，并同步删除应用私有目录 `filesDir/pit_photos/{eventId}/`。
- **应用私有照片磁盘库（`AndroidHostPhotoStore`）**：路径 `{filesDir}/pit_photos/{safeEventId}/{safeKey}.{ext}`，严格校验 `^[A-Za-z0-9._-]{1,128}$` 与 canonical path 包含关系（防路径穿越）、10 MB 解码上限、临时文件原子重命名落盘；通过 `AssetLoaderFactory` 在未配对 LAN Host 时直接同步流式响应 `GET /api/events/{eventId}/pit/photos/{key}`。
- **`AndroidHostDbService` 路由覆盖**：进程内处理 `/api/user/{check,verify-token,register,login,rename}`、`/api/events{,/check,/join,/external-sync,/{id},/{id}/ftc-config,/{id}/turn-config,/{id}/members*,/{id}/banned-teams*,/{id}/tags*,/{id}/schedule*,/{id}/assignments,/{id}/pit-records*,/{id}/official-teams*,/{id}/pit/photos*,/{id}/custom-fields*,/{id}/crdt-state}` 与 `/api/records{,/pending,/sync,/mark-synced,/migrate-scout}`，并通过 `hostDb.getStats` 返回表行数与照片磁盘占用。
- **架构取舍**：`EventScoutsPanel` 的 4s 成员轮询在 `!isDesktopHost()` 时关闭以节省手机电量；`devLogHost` 仍严格仅在桌面端开放。

### `17.9 免系统蓝牙配对统一协议：BLE GATT Inbox v1（四端互通与黄金向量）`
- **设计动机与安全边界**：传统经典蓝牙或 GATT `ENCRYPTED` 特征值会触发 Android / Windows 系统配对 PIN 弹窗并阻塞赛场快速摆渡。**BLE GATT Inbox v1** 刻意采用**纯未绑定 GATT**（仅 `PERMISSION_READ` / `PERMISSION_WRITE`，禁用 `*_ENCRYPTED`、`*_MITM`、bleno `secure` 与 `createBond()`），并在应用层叠加 **Ephemeral ECDH P-256 + HKDF-SHA256 + AES-256-GCM + 4 位 SAS** 及既有 **`SP27_REC_V1` ECDSA P-256 逐条验签**。
- **固定 128-bit UUID 与跨端黄金向量 (`shared/ble-gatt-inbox-vectors.json`)**：
  - Service：`27570001-2727-4e46-9b27-53503237424c`
  - `INFO` (`READ`)：`27570002-2727-4e46-9b27-53503237424c`（`{ v: 1, role, room, name, eventId?, maxBytes, pub }`；**严禁在明文 `INFO` 中写入 `inviteCode`**，仅暴露 SHA-256 截断前缀）
  - `HANDSHAKE` (`WRITE`)：`27570003-2727-4e46-9b27-53503237424c`（`{ v: 1, sid, room, pub, nonce, pktId, type, enc: "aes-256-gcm", comp: "none"|"gzip", totalLen, sha256 }`；Android Server 支持 GATT Long Write `preparedWrite=true` / `onExecuteWrite` 拼装约 325B 握手帧）
  - `TX_CHUNK` (`WRITE` / `WRITE_NO_RESPONSE`)：`27570004-2727-4e46-9b27-53503237424c`（`[4B sid BE][2B chunkIndex BE][2B flags BE (bit0=LAST)][chunkData]`，每 `8` 片回一次 `ack`，MTU=23 最小净载荷 `12B`；Android Client 串行等待 `onCharacteristicWrite` 避开 `mDeviceBusy` 丢片）
  - `STATUS` (`READ` + `NOTIFY`, CCCD `00002902-0000-1000-8000-00805f9b34fb`)：`27570005-2727-4e46-9b27-53503237424c`（`ready` / `ack` / `accepted` / `rejected`；Client 校验 `sid` 与 4 位 `sas` 一致性；Android Server 同步 `accepted` 的 `1 to 0` 仅表示 GATT 解密通过，WebView 侧仍执行异步 ECDSA 验签）
  - 房间前缀：`sha256Hex(inviteCode.trim().toUpperCase() + "-scoutingpro27").slice(0, 16)`；HKDF 盐值 `roomHashPrefix(8B) || nonce(16B)`，info `"sp27-ble-gatt-inbox-v1"`；AAD `"SP27BLE1|" + room + "|" + sidHex + "|" + pktId + "|" + type`；上限 `512 KiB`（GZIP 解压安全上限 `2 MiB` 防 zip bomb）；三端均在 **AES-GCM 解密校验通过后** 才执行 `pktId` 去重，防止未认证包探测或污染去重缓存。
- **四端角色矩阵**：
  1. **Android 原生壳 (`full` / `foss`，零 GMS 依赖)**：`BleGattInboxServer` 随 `NearFieldRouter.start()` 自动开启免配对接收盒（入站帧统一走 `nearby.payloadReceived` + ECDSA/CRDT 净化）；`BleGattInboxClient` 扫描并推送给桌面 BLE Helper 或其他安卓摆渡机。
  2. **Android Chrome / Edge PWA（Web Bluetooth）**：`webBluetoothInbox.ts` + `BleDropoffSheet.vue` 支持免配对单向加密投递并展示 4 位 SAS 与接收确认回执。
  3. **桌面 Host（Javalin + `desktop-ble-helper/`）**：轻量 Node.js ESM 外设经可选 `@stoprocent/bleno` 暴露未绑定 GATT 服务，将解密包直转回环 `POST /api/system/ble-inbox/ingest`（强制 ECDSA 验签与非 Host CRDT 净化）写入 H2。
  4. **iOS Safari / 不支持 Web Bluetooth 的浏览器**：有意不做底层破解或无效弹窗，在 `BleDropoffSheet.vue` 与 `OfflineSyncModal.vue` 中明确提示 WebKit 限制并提供热点直连与 `.info` 文件同步降级。
