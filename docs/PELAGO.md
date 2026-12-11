# Pelago

> **层级多 Bot 协同 · 零 Token 事件驱动监管 · 团队共享大脑 · Hark 风格实时交互卡片 · 零门槛中文指挥中心**  
> **公开版本：`v0.1.7`** · **上游基线：`Orca v1.4.290`**（Built openly on top of [`stablyai/orca`](https://github.com/stablyai/orca), MIT License）

---

## 为什么做 Pelago？

上游 [Orca](https://github.com/stablyai/orca) 是一个极其强大的桌面多智能体工作台，但在高频日常与多 Bot 协作中存在三类核心痛点：

1. **配置割裂**：每个新建 Bot 都需要重复配置指令、记忆、技能、宿主 MCP 服务器与 Google 工具授权，无法像团队一样共享上下文。
2. **缺少可交互的实时态势视图**：工作进展散落在对话流与日志里，无法由 Bot 随时刷新可点击下钻的折线图、指标卡与排序表格。
3. **重定时、轻事件**：绝大多数自动化依赖 cron 定时触发，缺少「某任务结束后按结构化 JSON 返回值自动路由给特定 Bot 或零成本更新图表」的事件驱动闭环；同时新手面对众多入口难以快速跑通第一个工作流。

**Pelago** 在完整保留 Orca 全部专业能力（跨平台桌面端、远端主机、文件夹工作区、移动端）的前提下，通过极薄、可随时无痛 rebase 上游的扩展架构，把以上三大能力整合进了统一、全中文的 **指挥中心（Command Center）**。

---

## 核心特性

### 1. 团队共享大脑与工具继承（Shared Bot Hub）

- **默认放行宿主 MCP & Google 授权（Opt-out）**：所有 Bot 默认继承宿主已启用的全部 MCP 服务器与 Google 服务（Gmail / 日历 / Drive），支持在单个 Bot 设置页或通过 `orca bot tools host-mcp` 按 Server 精准静音，实时中继层同步拦截。
- **全局共享指令与热更新记忆**：基于 `~/.orca/bots/_shared/`（`SOUL.md`、`MEMORY.md`、`memory/` 主题笔记），支持多 Bot 读写、来源标注、历史版本一键撤销，以及活跃会话中下一轮自动热更新。
- **共享技能池与新建 Bot 默认模板**：`_shared/skills/` 自动链接至所有 Bot（兼容 macOS/Linux 软链与 Windows Junction）；新建 Bot 弹窗直观展示即将自动继承的能力清单。

### 2. Hark 风格实时交互卡片面板（Live Cards）

- **Bot 可随时创建与增量刷新**：通过专用 SQLite Worker 存储（`bot-cards.sqlite`）与 `orca bot card upsert / patch` CLI，支持乐观锁并发控制与增量点位流式追加。
- **6 类纯 SVG 交互图表 + 点击下钻**：支持折线图、面积图、柱状图、堆叠柱状图、饼图与环形图，以及 KPI 迷你趋势图与可排序数据表。点击任意数据点、KPI 磁贴或表格行，即可侧滑展开详细 Markdown 报告并一键触发关联动作。
- **零配置内置态势卡**：打开「指挥中心」无需任何配置即可看到本机活跃 Bot、共享 MCP、事件规则与近期事件分布图。

### 3. 返回值驱动事件引擎（Result-Driven Event Engine）

- **三级结构化返回值抽取**：支持 `orca bot return <json>`、回答末尾 ` ```orca-result ` 代码块与任务元数据自动抽取。
- **安全 JSON 路径条件路由 + 7 种联动动作**：支持根据 `result.score < 90`、`result.ok = false` 等任意返回值条件，自动唤醒指定 Bot、**零 Token 直接更新图表卡片**、触发定时例程、安全执行本地命令、发出下游链式事件，或通过 `notify_im` 向已配对的所有者 IM 私聊发送零 Token 告警卡片。
- **工程级治理与免云本地 Webhook**：内置链式最大深度、冷却防抖、环路检测与熔断保护；提供仅绑定 `127.0.0.1` 的 Bearer Token 本地 HTTP Webhook，方便 Python 训练脚本与本地 CI 一行 `curl` 实时推送指标；事件流面板支持完整因果链路追踪与一键 Replay。

### 4. 层级多 Bot 协同、Bot 自主治理与零 Token 事件驱动监管（V1.2）

- **可视化组织树（Owner → 幕僚长 → 部门主管 → 执行专员）**：支持一键设定幕僚长、指定汇报上级、无环图与最大层级深度校验，以及删除中间层主管时的孤儿下级自动晋升。每个 Bot 自动获得个性化视角的组织关系与指挥 Prompt。
- **自然语言驱动幕僚长自主配置**：开放共享指令（`orca bot shared-soul set`）、共享默认设置（`orca bot shared-defaults set`）、事件联动规则（`orca event rules upsert/toggle/remove`）与下级配置（`orca bot configure`）CLI/RPC，支持幕僚长直接配或带有限时授权（`--grant`，遵循权限衰减铁律）委派下级配置。
- **可配置高危能力边界（模式 A / B / C 随时切换）与一键回滚审计**：
  - **模式 A（平衡治理，默认）**：常规共享中心、非 Shell 事件规则与下级配置即刻生效并记录前后快照支持一键回滚；Shell 命令规则（`run_command`）与直建下级 Bot 进入待主人审批队列。
  - **模式 B（全权信任）**：幕僚长默认放行全部能力，仍受 `actsForOwner` 来源溯源拦截外部非主人注入并全量审计。
  - **模式 C（审批先行）**：Bot 发起的全部全局配置修改均进入待审批队列，主人一键批准后生效。
- **零 Token 确定性事件驱动监管（彻底消灭下级静默停止与定时监察 Bot）**：
  - **反静默自动收割**：下级任务回合结束若忘记调用 `orca bot report` 且无活跃子工单/后台 Worker，Runtime 自动捕获其最终输出并唤醒上级。
  - **故障极速冒泡（Fail-Fast）**：下级报错、后台 Worker 崩溃、或被暂停/删除，毫秒级冒泡唤醒直属活跃上级（自动跳过暂停主管）。
  - **扇出/扇入汇总屏障（`--notify batch_all`）**：并行派发多个下级任务时，中间完成 0 Token 静默暂存，全部完工一次性打包汇报给幕僚长；任意失败仍立即熔断唤醒。
  - **纯代码零 Token 超时看门狗**：纯 Node 定时器检测超时无进展委派单，单次提醒上级不烧 LLM Token。
  - **事件引擎原生层级路由 + 群聊幕僚长统筹**：事件规则支持 `` `$manager` `` / `` `$chief` `` 动态目标与 `payload.actor.*` 上下文；包含幕僚长的群聊中未显式 `@某 Bot` 时默认优先由幕僚长接单统筹。

### 5. 零门槛易用性与全中文体验

- **可信产物与字符级原文溯源引擎（`v0.1.6`）**：以纯 TypeScript、零新增依赖、零 Python 运行时构建统一 `Task + VerifiedArtifact` 契约与 CJK+NFKC 字符级溯源引擎，内置 4 级瀑布对齐与数值完整性守门（拦截数字换位、正负号翻转、中文数字与单位篡改）；支持 Model Fabric 自动抽取与全 24 引擎通用的 0-Token 确定性核验，在离主线程 SQLite Worker 落盘 `bot-artifacts.sqlite`；全面贯通 `Pelago Direct` 第 9 工具 `extract_grounded`、简报实时卡片、共享大脑 `MEMORY.md` 溯源筛选与全生命周期同步、委派汇报 `bot report --artifacts`、完整 `bot artifact` CLI 及交互式原文高亮抽屉，支持一键从公司模式跳入工程模式 4 栏 IDE Monaco 精准定位核验行号。详见 [v0.1.6 发布说明](releases/v0.1.6.md)。
- **声明式 SOP 产线与 0-Token 质量门控（`v0.1.7`）**：原生 TypeScript 状态机编排顺序、并行扇出与有界 Maker-Checker 返工循环，状态落盘离主线程 `bot-pipelines.sqlite` 并支持暂停/恢复/签核/断点续跑；提供原文溯源、JSON 条件、沙箱 Shell 与人工签核 4 类 0-Token 门控，不合格草稿自动携带未落地断言打回；智能双轨执行（Model Fabric 直连 / 后台员工会话 / 原生溯源抽取）、实时轨迹检视、一键换模干跑沙箱评估与 4 套一键蓝图，并贯通事件引擎 `run_pipeline`、`bot pipeline` CLI、飞书/Telegram `/pipeline`、移动端只读与 `.pelago.json` 快照。详见 [v0.1.7 发布说明](releases/v0.1.7.md)。
- **双模式架构重塑与 4 栏编码 IDE（`v0.1.5`）**：将工程模式重构为无外侧 `48px` 竖条的专属 **4 栏编码 IDE**（`38px` 顶栏含仓库/分支切换器与三栏开关 + 左 `252px` 文件/搜索/Git/Worktree 资源管理器 + 中上独立多标签 Monaco 编辑器与 8 条文件/Diff 隔离路由 + 中下 `236px` 常驻集成终端 + 右 `376px` 原生 AI 编程 Agent 与实时 Diff 审查条）；通过常量 React 槽位实现 **公司模式 ↔ 工程模式 往返零中断**（同一 xterm DOM 实例、存活 PTY 进程与已打开源码标签 100% 保留），补齐 `< 900px` 无障碍模态抽屉与动态宽度预算，并修复公司模式组织架构 `0px` 齐平与底部未编组响应式网格托盘。详见 [v0.1.5 发布说明](releases/v0.1.5.md)。
- **极速瘦身与零闲置运行时（`v0.1.4`）**：零新增外部依赖削减 `183 MB` 未压缩桌面包体积（本地语音 `-55.5 MB` 与 `agent-browser` `-19.4 MB` 转为按需打包，Chromium 语言 `.pak` `55 → 3` 省 `47.1 MB`，前端三语收敛省 `12.0 MB`，跨平台 `ripgrep` 裁剪省 `23.5 MB`，Shiki 精选 55 门主流语言省 `7.3 MB`，剥离 Monaco `ts.worker` 省 `6.6 MB`，移除旧营销功能墙与测试桩省 `11.6 MB`，发布构建开启 `compression: 'maximum'`）；主入口启动图从 `556` 块收敛至 `25` 块（`-95.5%`）、`Settings` 入口 `-95.7%`、`TaskPage` 入口 `-74.0%`；桌面 SQLite 写线程 60s 闲置自动回收、本地 PTY 守护进程按需懒启动（开机 0 常驻守护进程）、默认零云端外连（云端兼容模式按需热切换）；退役 Classic Rail 旧壳层与打扰弹窗，统一收口为 Company Desk + **公司模式 / 工程模式**两档切换 + 正交禅专注与精简局域网/IM 双栏移动协同页。详见 [v0.1.4 发布说明](releases/v0.1.4.md)。
- **官方双向 IM 远程指挥桥：飞书长连接、Telegram 长轮询与实时双向审批（`v0.1.3`）**：以纯 TypeScript、零新增外部依赖内置飞书/Lark 官方 `pbbp2` WebSocket 长连接（Card JSON 2.0 + `PATCH` 就地刷新）与 Telegram 官方 Bot API 长轮询（`deleteWebhook`、`setMyCommands`、`getUpdates`、桌面系统代理复用与受 SSRF 保护的反代镜像），零公网 IP 即可在 1 对 1 私聊中完成 6 位随机配对、执行 7 条零 Token 指令（`/status` `/briefing` `/approvals` `/to` `/stop` `/model` `/help`）、自然语言派活与精确回执、以及桌面 ↔ IM 实时双向治理提案与 Agent 工具权限/单选审批；提供 5 项分通道零 Token 主动推送、第 7 类事件引擎动作 `notify_im` 及「自动化 → 工具与集成 → IM 通道」一体化配置界面。详见 [v0.1.3 发布说明](releases/v0.1.3.md)。
- **Pelago Direct 零 CLI 内置 HTTP 智能体与 5 层 `providerId` 路由（`v0.1.2`）**：新增第 24 类纯聊天内置执行底座 `pelago-direct`，通过进程内 `streamIr()` / `completeIrText()` 直连 Model Fabric（零回环端口占用、不扫描 `PATH`、不启动 PTY、支持 `generateText` 自动对话命名）；内置 8 个受 `launchDirectory` 沙箱保护的 Tier-B 工具（`read_file`、`list_files`、`grep`、`write_file`、`edit_file` 统一 Diff、`delete_file`、`run_shell` `terminationBarrier` 隔离环境与双层密钥脱敏、`ask_user_question`）、CAS 审批/问答注册表、公司→部门→员工三层合并预算护栏与基于会话日志回放的无句柄崩溃恢复；同步打通 5 层 `providerId` 路由（`providerId@model` 覆盖、CLI `--provider`、同底座跨供应商 429 故障切换、策略槽位徽章）、零 CLI `--no-tools` HTTP 子任务与摘要快通道，以及 `.pelago.json` 私有网络默认关闭安全门等 6 项 Model Fabric v2 加固。详见 [v0.1.2 发布说明](releases/v0.1.2.md)。
- **Model Fabric v2：四协议全矩阵互转、智能限流路由与全场景内联切换（`v0.1.1`）**：以纯 TypeScript、零新增依赖构建 `Anthropic Messages ↔ OpenAI Chat ↔ OpenAI Responses ↔ Gemini` 4×4 星型规范 IR 与流式 SSE 桥（解锁 `Claude` / `Codex` / `Antigravity` 全协议组合）；内置防 ReDoS 官方限流响应头解析、SQLite WAL `pelago_cache_affinity` 表持久化 `5m / 1h` 提示词缓存亲和（`prefix` 仅存 24 位 SHA-256 哈希，Anthropic `1h` 临时缓存按 `2×` 计费）、`Order / Rotate / Smart / Pace`（至多 1 次 `<= 5s` 可取消等待）多密钥调度与跨供应商无密钥 **路由组（`pelago-group`，含 `Cheapest` 最省成本）**；通过 `AgentSessionRecord.modelFabric` 三态字段与 `agent-session.model-fabric.v1` 能力位，在普通工作区对话、员工主对话输入框切换弹窗与工作区 `+` 新建标签菜单中提供专属 **「Model Fabric / 自定义模型」** 折叠分区（工作区会话不带 `botId`，零 FinOps 账本污染）。详见 [v0.1.1 发布说明](releases/v0.1.1.md)。
- **Model Fabric v1：加密 BYOK 密钥池、按需回环网关与只读 Magpie（`v0.1.0`）**：在「共享大脑 → 模型路由」内置 14 套主流预设与崩溃安全加密多密钥库（FakeIP 感知 SSRF 防护 + DNS 固定直连）、一等公民本地只读 Magpie 探测（`127.0.0.1:3425` `/v1/models` 扫描与 `group/*` 徽章）、待机零端口占用的四锁 `127.0.0.1:0` 回环网关、模型优先双轴员工选择器、实测未缓存 Token 与 `cache_creation_tokens` 账本 + CNY→USD 换算器，以及 `.pelago.json` 零密钥供应商元数据快照。详见 [v0.1.0 发布说明](releases/v0.1.0.md)。
- **Company Desk 壳层、Executive Atelier 与运营节律（`v0.0.6` – `v0.0.9`）**：单层 `44px` 顶栏与浮岛圆角舞台、`256px / 64px` 可折叠花名册与几何 Monogram 徽章、4 维度 12 家模型额度 Dock、部门作战室频道（War Room）、可视化规则流卡片、5 语义分组设置、零 Token 24h 晨报 / 7d 周报、简报置顶分区与自定义排序、仅创始人 FinOps 降本 ROI 建议、蓝图可选起步岗位与三语共享种子、以及脱敏 `.pelago.json` 公司快照导入导出。详见 [v0.0.9 发布说明](releases/v0.0.9.md)。
- **独立品牌视觉、Nebula Aura 主题包与自适应布局（`v0.0.5`）**：全新 **Fleet Sails（舰队三帆）** 全套桌面/托盘图标与 Hero 横幅；**Archipelago** 暖纸白 / 深海岩板 + 深青标志主题（`--ztc-chart-1..5` 动态继承插件主题）；内置 MIT 协议 **Nebula Aura Theme**（`v0.0.9`，`Light` / `Dark` / `Violet` / `Midnight` 全 4 套应用 + TextMate 语法 + ANSI 终端配色，全项 WCAG AA/AAA）；简/繁/英三语品牌覆盖（`1,618` 简繁对齐键 + `96` 条英文覆盖）；12 列 `@container` 自适应满幅 Bento 首页（8+4 首屏、实时 KPI 瓷砖、伴生组织脉搏与 7 日 FinOps 卡片、无留白智能跨列卡片网格）；定高 `ResizeObserver` `Auto-Fit` 金字塔画布与 `@container/team-pane` 三列底部 Ops Dock；统一 **4 步 AI 公司初始化向导**（主题 / 模型 / 蓝图与称谓 / 启动），彻底消除双引导弹窗冲突并自动和解升级用户旧引导状态。
- **模型无关员工与 FinOps 成本治理（`v0.0.4`）**：全 23 类 Agent 无损跨源就地切换（`providerHandlePool` LRU-4、Tier 1 Delta Resume、Tier 3 脱敏滚动语义检查点与 12s 超时降级、`launchByAgent` 与旧历史上下文抢救）、逐条消息模型归属徽章与可展开切换详情 Popover、三档作用域内联切换器、共享中心「模型分级与路由」主人专属注册表（便宜/均衡/前沿/排除、8 类专长、订阅权重/API/本地免费、防 ReDoS 通配符）、`orca bot model` 自主按任务选模与并行隔离子任务、429/配额自动跨源故障切换、独立 SQLite WAL 账本与纯 SVG FinOps / 预算硬锁看板。
- **公司金字塔组织架构与部门/小组协作（`v0.0.3`）**：一级 `Department` / `GroupMeta` 实体、可视化金字塔架构图（拖拽编组、缩放平移、纵排分支、右侧属性 Inspector）、4 套内置称谓体系（默认务实大厂风 `创始人 → 总裁助理 → Leader → 成员` + 全字段自定义）、3 模式团队侧栏（`部门 | 总助 | 全部` + 防漏「需你关注」条）、部门满 2 人自动同步频道与专项小组一键转正、部门级 `MEMORY.md` 快捷中心、3 套一键 AI 公司蓝图及纯 SVG 部门交付效率态势卡。
- **4 域极简左导轨与 7 组精简设置（`v0.0.2`）**：总控 / 团队 / 工程 / 扩展四域收口，内置统一「待我处理」收件箱、3 步快速上手向导、简洁/专业/禅三态切换与 7 大一键装配玩法模板。
- **积木式事件编辑器**：自然语言触发标签、常用条件一键胶囊、已有卡片/图表序列/例程实时下拉选择器、`$manager` / `$chief` 动态上级选择、模板变量快捷插入。
- **Bot 对话快捷能力胶囊**：在任意 Bot 对话框下方提供一键插入「生成实时卡片 / 写入共享记忆 / 输出结构化结果 / 呼叫队友协作」提示词胶囊。
- **零冲突中文 Overlay**：独立维护 `src/shared/i18n/pelago-zh.json` 与 `pelago-zh-Hant.json`，运行时与上游词库深度合并，不修改上游 3 万行翻译文件。

### 6. 开源安全护栏与本地双版本测试构建

- **本地开发与线上开源分离**：
  - `pnpm ztc:build:local`：构建未脱敏本地测试安装包，归档至 gitignored 目录 `.ztc-local-builds/` 并自动只保留最近 **2** 个版本。
  - `.husky/pre-push` + GitHub Actions CI（`pnpm ztc:check:privacy`）：推送到线上仓库前强制扫描 API Keys、私钥、本机绝对路径、内网 IP 与误提交的 `.env` / 数据库 / 二进制文件，同时保留公开作者署名。

---

## 致谢与协议

Pelago 基于 [`stablyai/orca`](https://github.com/stablyai/orca) 构建，严格遵循上游 **MIT License**。详细补丁栈、发布与上游 Rebase 指南请参见 [ZTC-MAINTENANCE.md](../ZTC-MAINTENANCE.md)。
