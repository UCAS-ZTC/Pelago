<p align="center">
  <img src="docs/assets/readme/pelago-hero-banner.jpg" alt="Pelago — The AI Company OS" width="100%" />
</p>

<div align="center">
  <h1>Pelago</h1>
  <p><strong>把你的 AI 团队，变成一家真正能运转的公司。</strong></p>
  <p><em>Your AI agents shouldn't feel like a pile of disconnected chat tabs. Run them like a real organization.</em></p>

  <p>
    <a href="https://github.com/UCAS-ZTC/Pelago/releases/latest">
      <img src="https://img.shields.io/badge/Download-v0.1.5-0b766c?style=for-the-badge" alt="Download Pelago v0.1.5" />
    </a>
    <a href="https://github.com/stablyai/orca/releases/tag/v1.4.290">
      <img src="https://img.shields.io/badge/Built%20on-Orca%20v1.4.290-334155?style=for-the-badge" alt="Built on Orca v1.4.290" />
    </a>
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-475569?style=for-the-badge" alt="MIT License" />
    </a>
    <img src="https://img.shields.io/badge/Windows%20%7C%20macOS%20%7C%20Linux-0f172a?style=for-the-badge" alt="Cross-platform" />
  </p>

  <p>
    <a href="https://github.com/UCAS-ZTC/Pelago/releases/latest"><strong>立即下载 Windows 安装包</strong></a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#实机界面一览v009">实机界面</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#dual-mode-ide">双模式 IDE v0.1.5</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#slim-and-fast">极速瘦身 v0.1.4</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#im-remote-bridge">IM 远程指挥桥</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#pelago-direct">Pelago Direct</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#model-fabric-v2">Model Fabric v2</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#模型是员工的工具不是墙">模型无关员工</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#像经营公司一样管理-ai">公司组织架构</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#派出去的活绝不石沉大海">零 Token 监管</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#3-分钟上手">快速开始</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#路线图roadmap">路线图</a>
  </p>
</div>

<br />

## 当你只有 1 个 AI，你需要聊天框；当你有 10 个 AI，你需要一家公司。

大多数多 Agent 工具依然停留在「多开几个终端或聊天窗口」的阶段。一旦真正投入日常工作，你会立刻撞上四堵墙：

- **换个模型就失忆**：从 Gemini 切到 OpenCode 或 Claude，聊了半天的上下文直接归零；写一句周报也在被迫烧最贵的旗舰模型。
- **干完活悄无声息**：下级 Agent 停了、报错了、卡死了，你不去挨个点开窗口就完全不知道；专门养一个「监工 Bot」定时轮询又白白烧钱。
- **平铺杂乱、不像团队**：十几个 Bot 挤在同一列，没有部门、没有主管、没有分工，你一个人要当所有 AI 的保姆。
- **配置永远在做重复劳动**：每多雇一个新 Bot，工具授权、工作规范、团队记忆、技能插件全部要重新配一遍。

**Pelago** 是一套开源跨平台桌面端 **AI 公司操作系统**。你只需要像创始人一样，把目标交给你的「总裁助理」——部门与专项小组接力拆解，每位 AI 员工根据任务难易**自己挑选最合适的模型**，进度实时汇总在可视化看板上，异常秒级上报，你只在真正需要拍板时出手。

| 你的日常痛点                   | 在 Pelago 里如何发生                                                                                                                                 |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **一换模型就丢记录，成本失控** | **24 种模型来源原地无损切换** + **Pelago Direct（零 CLI 内置 HTTP 智能体）** + **Model Fabric v2**（自带 URL/Key、4×4 协议互转与 `Cheapest` 路由组） |
| **下级静默停止，反复催问**     | **零 Token 事件驱动监管**：忘汇报自动收割、出错秒级冒泡、批量任务做完一次汇总                                                                        |
| **Bot 太多管不过来**           | **可视化金字塔架构图 + 部门/小组频道**：一键套用 AI 公司蓝图，支持 3 模式防漏侧栏                                                                    |
| **重复配工具、配记忆**         | **团队共享大脑**：新建员工自动继承宿主 MCP、Google 服务、全局规范、团队记忆与技能池                                                                  |
| **进度藏在冗长日志里**         | **可下钻实时交互卡片 + FinOps 看板**：交付效率、模型花费与待办审批首屏一目了然                                                                       |
| **离开电脑就无法远程指挥审批** | **官方双向 IM 远程指挥桥**：飞书长连接 + Telegram 长轮询，零公网 IP 手机聊天、执行 0-Token 指令与实时双向审批                                        |

---

<br />

<a id="模型是员工的工具不是墙"></a>

## 01 · 模型是员工的工具，不是把对话切碎的墙

> **`v0.0.4` 核心特性** — 员工的身份与记忆是持久的，底层大模型只是随时可换的趁手工具。

<p align="center">
  <img src="docs/assets/readme/pelago-model-employee.jpg" alt="One Employee, Every Model — 24-provider lossless switching, autonomous tier routing, 3-tier handoff, and auto 429 failover" width="100%" />
</p>

- **跨 24 种来源原地无损切换**：内置零 CLI 的 **Pelago Direct** 并覆盖 Gemini、OpenCode、Claude、Codex 等 24 种引擎自由切换，**主聊天与部门频道历史完整保留**，并自动记住每个来源的专属参数。输入框内联支持 **仅下一轮 / 当前会话 / 设为默认** 三档作用域，桌面端与移动端同步标注每条回复的实际来源与模型。
- **像真人一样按任务自主选模**：同一个员工同时面对「向上汇报」和「重构核心代码」时，可用便宜档起草汇报，用前沿档攻克难题；还能拉起**不打断主对话缓存的并行隔离子任务**，并在遭遇 429 或配额耗尽时**自动跨源故障切换**。
- **你来定义「什么是贵模型、什么是便宜模型」**：内置默认分级与专长启发式，同时开放主人专属的 **模型分级与路由面板**——自定义 _便宜 / 均衡 / 前沿 / 排除_、8 类专长标签、订阅配额权重、API 单价与本地免费规则（如 `ollama/*`）。所有规则严格仅限主人修改，搭配**公司 → 部门 → 员工**三层软硬预算护栏，触达硬上限自动锁至便宜档。
- **旧对话一键找回**：早期因换源被拆开的旧聊天，右键即可将脱敏上下文无缝并入主聊天。

<a id="dual-mode-ide"></a>

### 双模式架构重塑（`v0.1.5`）：4 栏编码 IDE · 跨模式零中断 · 组织架构满高修复

> 写代码时像专注的 4 栏编码 IDE，管团队时像完整的 AI 公司指挥中心；两种模式自由切换，终端进程、打开的源码标签与后台公司任务 **100% 持续运行不中断**，零新增外部依赖。

- **4 栏编码 IDE 工程模式（零外侧 48px 竖条）**：`38px` 紧凑顶栏集成仓库 / Worktree / 文件夹切换器、三栏布局开关 `[◧ | ⬓ | ◨]` 与实时 **`公司模式 ↗`** 脉搏胶囊；左栏 `252px` 资源管理器（`[文件 | 搜索 | 源代码管理 | Worktree | ···]`）、中上独立多标签 Monaco 代码编辑器（斜体预览标签、双击固化、未保存关闭拦截、自动展开入口源码、全 8 条文件/Diff 路由隔离）、中下 `236px` 可最大化常驻集成终端、右栏 `376px` 原生 AI 编程 Agent（常驻变更文件审查条 + 输入法安全圆角输入器）。
- **跨模式往返零中断 & 窄屏无障碍抽屉**：底部终端工作台常驻同一 React 节点，往返切换模式保持同一 xterm DOM 实例与存活 PTY 进程；新增动态宽度预算（中区 `>= 320px`）与 `< 900px` 模态抽屉（支持 `Escape` 与焦点还原）。
- **公司模式组织架构满高齐平**：修复画布与右侧治理栏 `0px` 高度差对齐、窗口级拖拽平移、`0.35` 下限缩放，并将待分配人员池停靠于底部独立响应式网格托盘。详见 [v0.1.5 发布说明](docs/releases/v0.1.5.md)。

<a id="slim-and-fast"></a>

### 极速瘦身版（`v0.1.4`）：减重 `183 MB` · 零闲置运行时 · 统一公司工作台

> 零新增依赖、核心能力 100% 保留 —— 全面解决安装包臃肿、启动碎片化、闲置占内存、后台偷跑云端请求与双壳层冗余五大痛点。

- **包体直降 `183 MB` 未压缩 + 极限压缩安装包**：默认移出本地原生语音组件（`-55.5 MB`，`PELAGO_BUNDLE_SPEECH=1` 按需打入）与 `agent-browser` CLI（`-19.4 MB`，`PELAGO_BUNDLE_AGENT_BROWSER=1` 按需打入）；Chromium 语言包 `55 → 3`（`-47.1 MB`）、前端语种收敛至英/简/繁三语（`-12.0 MB`，保留语言包插件扩展）；移除跨平台冗余 `ripgrep`（`-23.5 MB`）、Shiki 精选 55 门主流语言（`-7.3 MB` / `-204` 分块）、剥离无用 Monaco `ts.worker`（`-6.6 MB`）及旧营销动图/测试桩（`-11.6 MB`），发布包默认启用 `compression: 'maximum'`。
- **启动分块直降 `95.5%` & 重型页懒分块**：精确 4 入口可达性图将主渲染入口从 `556` 块（`10,673.6 KB`）收敛至 **`25` 块（`8,833.1 KB`）** 且 0 静态循环；`Settings` 拆分为 9 组独立懒分块（`2,090 KB → 89.6 KB`，`-95.7%`），`TaskPage` 拆分为按需弹窗（`1,310 KB → 340.8 KB`，`-74.0%`）。
- **零闲置运行时 & 云端默认隔离**：SQLite 写线程闲置 `60s` 自动回收，本地 PTY 守护进程按首次终端/会话需求懒启动（开机 `0` 常驻守护进程），消灭开机 CLI 探测风暴与全部空转定时器；旧版云端中继/连接器/推送/插件市场/遥测全部收归 **「设置 → 高级 → 云端兼容模式」**（默认关闭、免重启热切换，启动与闲置外连云端主机数 = **`0`**）。
- **统一 Company Desk 与两档清晰模式**：退役重复的 Classic Rail 旧壳层与打扰弹窗，收口为 **公司模式（默认精简） / 工程模式（完整 Git 与 IDE 工具）** 两档切换 + 正交 **禅专注** 视口开关；移动端协同页默认并排呈现局域网 / Tailscale 直连与飞书 / Telegram 官方 IM 桥。详见 [v0.1.4 发布说明](docs/releases/v0.1.4.md)。

<a id="im-remote-bridge"></a>

### 官方双向 IM 远程指挥桥（`v0.1.3`）：飞书长连接 + Telegram 长轮询

> 纯 TypeScript、零新增外部依赖、仅采用官方合规出站协议 —— 无需公网 IP、域名、反向代理或第三方中转，打开飞书 / Telegram 私聊即可全权指挥你的 AI 公司。

- **双官方零公网协议栈**：内置纯 TypeScript 飞书 / Lark `pbbp2` Protobuf WebSocket 长连接（Card JSON 2.0 交互卡片 + `PATCH` 就地刷新，支持中国区/国际版）与 Telegram Bot API 长轮询（`deleteWebhook`、`setMyCommands`、`getUpdates`、HTML 卡片与内联按钮回调）；Telegram 原生支持 **复用桌面系统代理（Clash / v2rayN / Surge）** 与受 SSRF 保护的反代镜像地址，通道关闭时零后台网络与定时器开销。
- **6 位随机私聊配对与严格安全边界**：一次性 6 位 CSPRNG 配对码（`/pair <配对码>`，5 分钟有效、5 次失败全局作废、常量时间校验）仅绑定唯一 **1 对 1 所有者私聊**，群聊静默忽略；密钥存入 OS 系统钥匙串并在 Shell / 快照 / 日志中全面剥离，所有 `pelago.im.*` 管理 RPC 仅限桌面主人调用。
- **7 条零 Token 指挥指令 & 精确对话回执**：支持 `/status`、`/briefing [daily|weekly]`、`/approvals`、`/to <员工>`、`/stop [员工]`、`/model [员工] [模型]`、`/help` 全程零 LLM Token 消耗，普通文本自动路由至当前员工主聊天并按日志 opener ID 精确关联回执。
- **桌面 ↔ IM 实时双向双轨审批 & `notify_im` 事件动作**：统一打通 **公司治理提案** 与 **Agent 内联工具权限 / 单选提问** 双向同步审批（任一端决策后另一端与所有通道卡片实时刷新防重触）；内置 5 项分通道零 Token 主动推送开关及事件引擎第 7 类动作 **`notify_im`**，配置统一收纳于 **「自动化 → 工具与集成 → IM 通道」**。

<a id="pelago-direct"></a>

### Pelago Direct（`v0.1.2`）：零 CLI 内置 HTTP 智能体 & 5 层 `providerId` 路由

> 无需安装任何外部 CLI —— 填入 API Key 或连接本地 Ollama / Magpie 即可开箱对话、审阅 Diff 并安全修改代码。

- **进程内直连（0 端口占用）**：`pelago-direct` 作为第 24 类纯聊天（`chatOnly`）内置智能体，直接调用进程内 `streamIr()` / `completeIrText()` 共享 Model Fabric 4×4 IR、官方限流冷却、缓存亲和、Gemini 思考签名与 DNS 固定 SSRF 防护，不扫描 `PATH`、不启动 PTY、不绑定回环端口，并支持免 CLI 自动对话命名。
- **8 个受沙箱保护的 Tier-B 工具**：内置 `read_file`、`list_files`、`grep`、`write_file`、`edit_file`（自动生成统一 Diff 卡片）、`delete_file`、`run_shell`（进程树 `terminationBarrier` 回收 + 剥离全部供应商密钥、内部令牌与含已禁用项在内的密钥库明文）及 `ask_user_question`；严格限制 `launchDirectory` 边界（`O_NOFOLLOW`、逐段 `lstat`/`mkdir`、Windows 保留名/ADS 拦截）、双层密钥脱敏与 `maxIterations = 32`。
- **完整权限、三层预算与无句柄恢复**：支持 `ask / accept-edits / full-access / plan` 与 `look-around / reply-only` 只读模式、CAS 并发安全审批/问答注册表、每轮前合并 **公司 → 部门 → 员工** 软告警与 Fail-Closed 硬上限；重启直接回放会话日志（自动解压压缩输出、原子 `(tool_call, tool_result)` 裁剪）恢复上下文，零外部句柄文件。
- **5 层 `providerId` 路由 & HTTP 快通道**：支持 `providerId@model` 作用域覆盖、CLI `--provider`、同底座跨供应商 429 故障切换、策略槽位 BYOK/路由组徽章，以及无工具隔离子任务（`--no-tools`）与 Tier 3 语义检查点摘要的进程内 HTTP 快通道；同步加固 `.pelago.json` 私有网络默认关闭安全门、`next-turn` `modelFabric` 恢复、零循环导入、定向刷新事件、`X-Should-Retry: false` 与续聊弹窗接线。

<a id="model-fabric-v2"></a>

### Model Fabric v2（`v0.1.0` – `v0.1.1`）：自有密钥池、四协议全矩阵互转与智能路由

> 纯 TypeScript、零新增外部依赖、仅内置官方合规协议、零全局 dotfile 修改、零服务端外链抓取。

- **加密自有端点、14 套预设与只读本地 Magpie**：在 **「共享大脑 → 模型路由」** 直接填写任意合规 API URL 与多条密钥（系统钥匙串静态加密、崩溃安全备份恢复、DNS 固定直连 + FakeIP 感知 SSRF 防护），内置 14 套主流预设及 **只读本地 Magpie（`127.0.0.1:3425`）** 一键探测与 `/v1/models` 扫描（自动识别 `group/*` 路由组）。
- **按需回环网关 & 全 4×4 SSE 流式互转**：待机零端口占用，仅在托管会话启动时按需监听 `127.0.0.1:0`（4 道安全锁 + 按 `spawnToken` / `runtimeFence` 确定性吊销）；通过星型规范 IR 实现 **`Anthropic Messages ↔ OpenAI Chat ↔ OpenAI Responses ↔ Gemini`** 双向全矩阵互转，解锁 `Claude`、`Codex`、`Antigravity` 与四大官方协议的任意组合。
- **官方限流头解析 & SQLite `5m / 1h` 缓存亲和**：防 ReDoS 解析 `Retry-After`、Anthropic 配对 / `unified 5h/7d` 与 OpenAI Go 时长头；复用 `pelago-model-ledger.sqlite` 的 `pelago_cache_affinity` 表持久化绑定会话/前缀哈希（不存任何提示词明文），Anthropic `1h` 临时缓存精确按 `2×` 输入计费（`5m` 为 `1.25×`）。
- **多密钥调度与跨供应商路由组（`Cheapest`）**：支持 **`Order`（顺序） / `Rotate`（轮询） / `Smart`（限流余量 + EWMA TTFB + 并发 + 衰减错误率） / `Pace`（余量平滑 + 至多 1 次 `<= 5s` 可取消等待）**；支持无密钥跨供应商 **路由组（`pelago-group`）** 与 **`Cheapest`（最省成本）** 策略（本地计 `$0`、计入热缓存折扣、首字节前跨供应商自动故障转移），并完整纳入 `.pelago.json` 零密钥快照。
- **全场景内联切换器**：不仅支持新建员工 / 员工设置 / 组织检查器的模型优先双轴选择，更内置于 **普通工作区对话、员工主对话输入框切换弹窗与工作区 `+` 新建标签菜单** 的专属 **「Model Fabric / 自定义模型」** 分区；普通工作区会话不带 `botId`，绝不污染公司 FinOps 账本。`pi` / `opencode` / `opencode2` / `dsh` 当前诚实标注为 **仅原生**。

---

<br />

<a id="像经营公司一样管理-ai"></a>

## 02 · 像经营一家真实公司一样管理 AI

不再面对一长串毫无关系的 Bot 列表。Pelago 把真实企业的组织协作方式搬进桌面：

- **可视化金字塔组织画布**：以 **创始人 → 总裁助理 → 部门 / 事业部 / 专项小组 → 成员** 呈现完整汇报线。支持拖拽编入部门、任命负责人、调整隶属关系、无裁切缩放平移与悬停高亮汇报链。
- **说你习惯的公司语言**：内置 4 套称谓预设（**务实大厂风** / **现代企业风** / **阿里经典风** / **参谋幕僚风**），每个称谓都可自由重命名，并实时同步到界面与员工系统提示词。
- **3 模式防漏团队侧栏**：在 **`部门`**（层级折叠与未读聚合）、**`总助`**（只看一号位 + 审批/异常防漏浮条）、**`全部`**（按待办与超时置顶）之间一键切换，既够专注，又绝不漏掉关键决策。
- **部门频道 & 独立部门记忆**：正式部门满 2 人自动同步专属频道（支持主管首答分流）；临时跨部门「专项小组」支持一键转正为正式部门；每个部门拥有彼此隔离的 `MEMORY.md`。
- **3 套一键 AI 公司蓝图 & 脱敏公司快照**：**一人自媒体公司** · **独立软件工作室** · **科研实验团队** —— 30 秒搭出完整部门架构与汇报线，每套蓝图额外提供 **3 个可选起步员工岗位**（默认不勾选、支持勾选预览与幂等去重）。支持通过 **`.pelago.json` 脱敏快照**（`ownerOnly`、自动扫描脱敏密钥与本机路径、Dry-Run `merge / replace` 差异预览）备份与迁移整套公司配置。
- **放多少权，随时你说了算**：

| 治理模式             | 你想要的体验                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------ |
| **平衡治理（默认）** | 总裁助理可自主维护日常规范、记忆与下级配置（全程快照支持一键回滚）；涉及 Shell 命令或新建 Bot 时自动请你审批 |
| **全权信任**         | 放行总裁助理全部管理能力，同时守住主人身份溯源与模型预算边界，随时可回滚                                     |
| **审批先行**         | 所有由 Bot 发起的全局配置与规则变更，均先进入「待你拍板」队列，核对后一键放行                                |

---

<br />

<a id="派出去的活绝不石沉大海"></a>

## 03 · 派出去的活，绝不石沉大海

> 不写轮询脚本，不养「监工 Bot」，**零额外 Token** 实现确定性任务闭环。

<p align="center">
  <img src="docs/assets/readme/pelago-supervision.jpg" alt="Zero-Token Supervision — Auto-Harvest, Fail-Fast Bubble, batch_all Fan-In Barrier, and Code Watchdog" width="100%" />
</p>

1. **忘汇报自动收割**：下级干完活忘了正式提交报告？回合结束瞬间自动提取最终成果并唤醒直属上级。
2. **故障秒级冒泡**：下级报错、后台 Worker 崩溃或员工被暂停，毫秒级向上升级至最近的活跃主管。
3. **批量汇总屏障（`batch_all`）**：同时派发 N 个并行任务时，中间完工静默暂存，**全部完成只打包唤醒一次**；任一环节失败立即熔断。
4. **纯代码超时看门狗**：基于纯定时器监控停滞任务，智能豁免正在等待下级的主管，**0 巡检 Token 消耗**。

---

<br />

## 04 · 共享大脑、实时态势与极简指挥台

- **入职即上手的「共享大脑」**：宿主已配好的 MCP 服务器与 Google 服务（Gmail / 日历 / Drive）默认自动继承（单员工可按需静音）；全局规范 `SOUL.md`、团队记忆 `MEMORY.md`（首次初始化支持中/繁/英三语种子）与共享技能池一处更新，全员热生效；采用顶栏 5 标签与去框双栏知识库布局。
- **一眼看懂的实时交互卡片 & 零 Token 运营节律**：内置 6 类纯 SVG 交互图表（折线、面积、柱状、堆叠柱、饼图、环形图）、KPI 趋势卡与可排序数据表，支持 **已置顶 / 常规双分区** 与 **拖拽 / `Alt+↑/↓` 自定义排序**。新增 **零 Token 24h 晨报 / 7d 周报生成器** 与 **仅创始人 FinOps 降本 ROI 洞察**（严格区分实测 USD、估算 USD 与订阅配额权重，安全收紧档位封顶）。配合 **可视化规则流卡片（`触发器 → 条件 → 动作`）**、粘性实时事件时间线与 **本地 Webhook**，训练脚本或本地 CI 一行 `curl` 就能实时刷新看板。
- **Executive Atelier 极简壳层 & 完整三语本地化**：单层 `44px` 顶栏与浮岛圆角舞台、可折叠 `256px` 分组花名册 / `64px` 头像轨、几何 Monogram 徽章、**4 维度可配置 12 家模型额度 Dock**（圆角胶囊 / 悬浮磨砂 / 经典紧凑）、5 组零重复设置（支持可折叠高级选项），以及 **`2,744 条`** 100% 键位与占位符对齐的简/繁中文词条（与 **`1,416 条`** 英文品牌覆盖）。
- **原生继承强大底座**：完整保留多 Agent 会话、Git Worktree 工程模式、文件夹工作区、项目空态最近工作区快捷卡、远端 SSH 主机，以及通过 **LAN / Tailscale** 或可选中继连接的 E2EE v2 移动端远程掌控能力。

---

<br />

<a id="实机界面一览v009"></a>

## 实机界面一览（`v0.0.9`）

> 以下全部截取自隔离沙盒中的 **Pelago `v0.0.9` 真实运行界面**（已完成脱敏，零假数据）。

<p align="center">
  <img src="docs/assets/readme/pelago-ui-briefing.png" alt="Pelago v0.0.9 简报页 — 零 Token 24h 晨报与 7d 周报卡片、已置顶/常规双分区与组织脉搏" width="100%" />
  <br />
  <sub><strong>简报指挥台（Pelago 象牙白）</strong>：零 Token 每日运营晨报（已置顶）与每周运营复盘、直连总裁助理输入框与实时组织脉搏</sub>
</p>

<table>
  <tr>
    <td width="50%">
      <img src="docs/assets/readme/pelago-ui-org.png" alt="Pelago v0.0.9 组织架构画布与右侧 FinOps 治理侧栏" width="100%" />
      <br />
      <sub><strong>组织架构 &amp; FinOps 治理侧栏</strong>：金字塔汇报线、蓝图一键 5 部门 + 3 起步员工、实测/估算口径分离</sub>
    </td>
    <td width="50%">
      <img src="docs/assets/readme/pelago-ui-shared-brain.png" alt="Pelago v0.0.9 共享大脑双栏知识库与默认继承覆盖率" width="100%" />
      <br />
      <sub><strong>共享大脑双栏知识库</strong>：顶栏 5 标签、全局记忆检索、在岗员工继承覆盖率（3/3）与三级模型路由</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/assets/readme/pelago-ui-automations.png" alt="Pelago v0.0.9 自动化可视化规则流卡片与本地 Webhook" width="100%" />
      <br />
      <sub><strong>事件联动可视化规则流</strong>：触发器 → 条件 → 动作流程卡片、免云端 <code>127.0.0.1</code> Webhook 与实时事件流</sub>
    </td>
    <td width="50%">
      <img src="docs/assets/readme/pelago-ui-dark-briefing.png" alt="Pelago v0.0.9 深岩灰暗色主题与顶栏筛选浮层" width="100%" />
      <br />
      <sub><strong>深岩灰暗色主题</strong>：顶栏 <code>Ctrl/⌘+F</code> 筛选浮层抬升层次与高对比度输入框边框</sub>
    </td>
  </tr>
</table>

---

<br />

## 系统架构全景

<p align="center">
  <img src="docs/assets/readme/pelago-architecture.jpg" alt="Pelago 5-Layer Architecture — Founder, Chief of Staff, Departments, Model-Agnostic Employee Runtime, and 4 Foundation Pillars" width="100%" />
</p>

Pelago 采用清晰的五层解耦设计：上层是贴合人类直觉的 **公司治理与部门协作层**，中层是跨 24 种模型来源（含零 CLI 内置 **Pelago Direct**）的 **模型无关员工运行时**，底层由 **零 Token 监管引擎、共享大脑、实时 SVG 卡片与 FinOps 成本账本** 四个确定性子系统协同支撑。

---

<br />

<a id="3-分钟上手"></a>

## 3 分钟上手

### Windows 直接安装（推荐）

1. 前往 [**GitHub Releases**](https://github.com/UCAS-ZTC/Pelago/releases/latest) 下载最新 `Pelago-0.1.5-windows-setup.exe`。
2. 双击安装启动 **Pelago v0.1.5**（原位覆盖升级，既有本地数据、工作区、加密密钥库与 AI 员工记忆自动保留）。
3. 后续版本可在应用内 **「设置 → 通用 → Pelago 版本与更新」** 一键检测升级。

### 从源码运行（Windows / macOS / Linux）

> 需要 Node.js `24+` 与 `pnpm`（可通过 `corepack enable` 启用）。

```bash
git clone https://github.com/UCAS-ZTC/Pelago.git
cd Pelago
pnpm install
pnpm dev
```

---

<br />

<a id="路线图roadmap"></a>

## 路线图（Roadmap）

Pelago 采用双层版本体系（每 **10** 个小版本自动进位一次次版本号：`v0.0.1` → … → `v0.0.9` → `v0.1.0`）。在完成 `v0.0.x` 公司 OS 基础建设后，`v0.1.x` 系列聚焦 **自带密钥与多协议 Model Fabric、零 CLI 内置智能体与轻量化远程控制桥**：

- [x] **`v0.0.1` — 治理与监管底座**：层级组织（Mode A/B/C）、零 Token 确定性监管、共享大脑、Live SVG 卡片、事件引擎与本地 Webhook
- [x] **`v0.0.2` — 4 域极简重构**：总控 / 团队 / 工程 / 扩展收口、7 组设置、简洁 / 专业 / 禅三态、3 步向导与 7 套玩法
- [x] **`v0.0.3` — 公司金字塔架构**：可视化组织画布、4 套称谓预设、3 模式防漏侧栏、部门/小组频道、部门独立记忆与 3 套 AI 公司蓝图
- [x] **`v0.0.4` — 模型无关员工**：23 源原地无损切换、自主选模与并行子任务、可配模型分级注册表、自动限流故障切换与 FinOps 看板
- [x] **`v0.0.5` — 独立品牌视觉与自适应布局**：全新 **Fleet Sails（舰队三帆）** 徽标、Archipelago 暖纸白/深海岩板标志主题、内置 **Nebula Aura Theme** 4 套可选变体、三语品牌覆盖、自适应满幅 Bento 首页 / Auto-Fit 金字塔画布 / 三列 Ops Dock 与统一 4 步公司创建向导
- [x] **[`v0.0.6`](docs/releases/v0.0.6.md) — Company Desk 壳层与零假数据**：统一 `240px` 公司花名册与单层 `44px` 顶栏、可选 3 档 12 家模型额度状态条、L0 创始人名原地编辑、全量去假数据与 `Pelago Setup` 带版本号安装器
- [x] **[`v0.0.7`](docs/releases/v0.0.7.md) — Executive Atelier 浮岛工位与额度 Dock**：浮岛圆角舞台与单标签栏隐藏、`256px / 64px` 折叠花名册与几何 Monogram 徽章、员工工位与三标签档案抽屉、部门作战室频道（War Room）与 4 维度可配置底部模型额度 Dock
- [x] **[`v0.0.8`](docs/releases/v0.0.8.md) — 内部子页全面换骨**：简报顶栏筛选浮层、组织架构单顶栏与右侧三标签治理栏、共享大脑顶栏 5 标签与双栏知识库、自动化可视化规则流卡片与粘性时间线、5 语义分组设置与可折叠高级选项、手机端协同浮岛美化及本地脱敏 GitHub Issue 崩溃上报
- [x] **[`v0.0.9`](docs/releases/v0.0.9.md) — 公司运营节律、脱敏快照与批次 C 收口**：零 Token 24h 晨报 / 7d 周报生成器、简报卡片置顶分区与自定义排序、仅创始人 FinOps 降本 ROI 洞察、蓝图可选起步员工岗位与三语共享种子、`.pelago.json` 脱敏公司快照导出/导入、批次 C 弹窗/暗色对比/最近工作区快捷卡与 [`v0.1.0` 账号与云服务解耦技术审计](docs/pelago-v0.1.0-account-audit.md)
- [x] **[`v0.1.0`](docs/releases/v0.1.0.md) — Model Fabric v1**：纯 TypeScript 加密 BYOK 端点与多密钥池、14 套预设、一等公民只读本地 Magpie 互联、按需 `127.0.0.1:0` 四锁回环网关、Anthropic ↔ OpenAI Chat 双向 IR、模型优先双轴员工选择器、实测 Token 账本 + CNY→USD 换算器与零密钥供应商快照
- [x] **[`v0.1.1`](docs/releases/v0.1.1.md) — Model Fabric v2**：四协议全 4×4 星型规范 IR 与 SSE 流式互转（解锁 `Claude / Codex / Antigravity` 任意组合）、官方限流头解析、SQLite WAL `5m / 1h` 缓存亲和与 `2×` Anthropic 1h 计费、`Order / Rotate / Smart / Pace` 调度、跨供应商 **路由组（含 `Cheapest`）**、以及普通工作区与员工主对话内联切换器及新建标签菜单
- [x] **[`v0.1.2`](docs/releases/v0.1.2.md) — Pelago Direct 零 CLI 内置智能体**：纯 TypeScript 进程内 `pelago-direct`（`0` 端口占用、8 个 Tier-B 沙箱工具、日志回放恢复、CAS 审批、三层预算护栏、免 CLI 命名）、5 层 `providerId` 路由与 `--no-tools` HTTP 快通道，以及 6 项 Model Fabric v2 安全与稳定性加固
- [x] **[`v0.1.3`](docs/releases/v0.1.3.md) — 官方双向 IM 远程指挥桥**：纯 TypeScript 零新增依赖飞书长连接（`wss` + Card JSON 2.0）+ Telegram 长轮询（系统代理 + 反代镜像）、6 位随机私聊配对与钥匙串隔离加密、7 条零 Token 指令、自然语言精确回执、桌面 ↔ IM 治理与工具双向审批同步、5 项内置推送开关及事件引擎第 7 类动作 `notify_im`
- [x] **[`v0.1.4`](docs/releases/v0.1.4.md) — 极速瘦身版（Slim & Fast）**：零新增依赖削减 `183 MB` 未压缩包体、启动分块 `556 → 25`（`-95.5%`）、零闲置运行时（开机 0 常驻守护进程 / 60s SQLite 回收 / 默认零云端外连）与统一 Company Desk 壳层
- [x] **[`v0.1.5`](docs/releases/v0.1.5.md) — 双模式架构重塑与 4 栏编码 IDE（当前）**：彻底区分公司模式（多 Bot 协作 OS）与工程模式（4 栏编码 IDE，无外侧 48px 竖条、独立 Monaco 编辑器、常驻底部终端与右栏 AI 编程 Agent）、跨模式零中断后台续跑及组织架构满高/未编组托盘修复
- [ ] **`v0.1.6 → v0.2.0` — 融合推进路线**：统一任务与字符级原文溯源验证产物（Phase 1）、纯 TS 多阶段智能体编排与并行复核管线（Phase 2）、跨团队标准化 Agent Card / 任务互联协议与可选免账号独立模式（Phase 3）

---

<br />

## 开发者与进阶参考

<details>
<summary><strong>📌 常用 CLI 速查（人类与获授权 Bot 均可直接调用）</strong></summary>

<br />

所有命令均支持 `--json` 输出：

```bash
# 模型工具箱（Model-as-a-Tool）
orca bot model catalog [--bot <name|id>] [--all]
orca bot model run --prompt "总结本周进展" --tier economy --no-tools --reason "周报起草"
orca bot model run --prompt-file ./spec.md --tier frontier --specialty coding --context summary --escalate --reason "核心重构"
orca bot model switch --tier frontier --specialty debugging --scope next-turn --reason "排查并发竞态"

# 部门与层级组织
orca bot org tree
orca bot org assign --bot <name|id> --role chief
orca bot dept list
orca bot dept create --name "基础架构部" --kind department --head <bot> --members <b1,b2>
orca bot dept assign --dept "基础架构部" --bots <b3>
orca bot dept memory-get --dept "基础架构部"
orca bot dept memory-set --dept "基础架构部" --append "发布规范：..."
orca bot configure --bot <name|id> --inherit-memory true

# 零 Token 委派闭环
orca bot dispatch --to <subordinate> --title "接口压测" --body "..." --tier balanced --specialty debugging --notify batch_all --timeout-minutes 15
orca bot delegation list --active
orca bot delegation accept --id <D-xxx>
orca bot delegation reject --id <D-xxx> --feedback "补充弱网数据"

# 共享大脑、实时卡片与事件引擎
orca bot shared-soul get
orca bot shared-memory list
orca bot card list --shared
orca bot return --data '{"ok":true,"score":96}'
orca event rules list
orca event webhook status
```

</details>

<details>
<summary><strong>⚙️ 三级无损上下文交接 & FinOps 技术细节</strong></summary>

<br />

| 交接层级                         | 触发条件                                                              | 机制                                                                             |
| -------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **Tier 1 · Delta Resume**        | 切回最近 4 个原生会话之一（LRU-4 句柄池命中且目录/账号/清理边界一致） | 恢复原生会话句柄，仅补发增量消息，最低 Token 成本                                |
| **Tier 2 · Smart Excerpt**       | 首次切换至新来源、句柄过期或中短对话                                  | 拼接脱敏对话摘录与最近改动文件（优先守护 `MEMORY.md` / `SOUL.md` 锚点）          |
| **Tier 3 · Semantic Checkpoint** | 长对话触发摘录截断或消息阈值                                          | 隔离无工具 CLI 生成脱敏结构化摘要并写入 SQLite WAL 缓存；12s 超时无缝降级 Tier 2 |

- FinOps 账本落盘于 `~/.orca/bots/_shared/pelago-model-ledger.sqlite`，严格区分 **Measured（实测）/ Estimated（估算）/ Free（免费本地）** 成本与订阅配额权重。
- 模型覆盖规则保存在 `~/.orca/bots/_shared/model-catalog-overrides.json`，使用非回溯迭代通配符（零 ReDoS 风险），支持 JSON `merge / replace` 导入导出。

</details>

<details>
<summary><strong>🔒 安全边界与开源隐私护栏</strong></summary>

<br />

- **严格 `ownerOnly` 权限隔离**：模型分级覆盖、路由策略写入、以及跨受 `modelPolicy` 管控部门的人员调动/删改仅限主人执行，Bot 无法通过自我重分类或迁移部门绕过预算与档位封顶。
- **会话级双因子鉴权**：敏感 Bot 模型动作强制校验 `botToken` 与 `ORCA_AGENT_SESSION_ID` 会话证据，结合 `actsForOwner` 防范外部提示注入越权。
- **Fail-Closed 持久化保护**：策略文件或单 Bot 策略损坏时自动锁至 `fixed` + `economy`；合并导入与自动推荐应用前严格校验。
- **仓库隐私门禁**：`.husky/pre-push` 与 GitHub Actions 自动运行 `pnpm ztc:check:privacy`，拦截 API Keys、私钥 PEM、URL 凭据、本机绝对路径与敏感产物；本地未脱敏构建归档于已忽略的 `.ztc-local-builds/` 并仅保留最新 2 份。

</details>

---

## 致谢与协议

- **上游致谢**：Pelago 基于开源项目 [**Orca (`stablyai/orca`)**](https://github.com/stablyai/orca) `v1.4.290` 构建，由衷感谢 Orca 团队打造了出色的多 Agent 基础设施。
- **更多文档**：[v0.1.5 发布说明（docs/releases/v0.1.5.md）](docs/releases/v0.1.5.md) · [v0.1.4 发布说明（docs/releases/v0.1.4.md）](docs/releases/v0.1.4.md) · [v0.1.3 发布说明（docs/releases/v0.1.3.md）](docs/releases/v0.1.3.md) · [v0.1.2 发布说明（docs/releases/v0.1.2.md）](docs/releases/v0.1.2.md) · [v0.1.1 发布说明（docs/releases/v0.1.1.md）](docs/releases/v0.1.1.md) · [v0.1.0 发布说明（docs/releases/v0.1.0.md）](docs/releases/v0.1.0.md) · [v0.0.9 发布说明（docs/releases/v0.0.9.md）](docs/releases/v0.0.9.md) · [架构与设计总览（docs/PELAGO.md）](docs/PELAGO.md) · [维护与发版指南（ZTC-MAINTENANCE.md）](ZTC-MAINTENANCE.md)
- **开源协议**：本项目遵循 [MIT License](LICENSE)。
