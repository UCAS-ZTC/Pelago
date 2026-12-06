<div align="center">
  <img src="resources/build/icon.png" alt="Pelago" width="76" />
  <h1>Pelago</h1>
  <p>
    <strong>把多个 AI Agent 真正当成一家公司来管</strong>
  </p>
  <p>
    模型无关员工 · 金字塔组织架构 · 零 Token 确定性监管 · 团队共享大脑 · 实时 SVG 卡片 · FinOps 成本治理
  </p>
  <p>
    <em>Model-Agnostic AI Company Command Center — Lossless 23-Provider Switching, Pyramid Org Chart, Zero-Token Supervision &amp; FinOps</em>
  </p>

  <p>
    <a href="https://github.com/UCAS-ZTC/Pelago/releases/latest">
      <img src="https://img.shields.io/badge/Pelago-v0.0.4-0ea5e9?style=flat-square" alt="Pelago v0.0.4" />
    </a>
    <a href="https://github.com/stablyai/orca/releases/tag/v1.4.290">
      <img src="https://img.shields.io/badge/Upstream%20Base-Orca%20v1.4.290-6366f1?style=flat-square" alt="Upstream Base: Orca v1.4.290" />
    </a>
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-10b981?style=flat-square" alt="MIT License" />
    </a>
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-475569?style=flat-square" alt="Windows | macOS | Linux" />
    <img src="https://img.shields.io/badge/i18n-1537%2B%20zh%2Fzh--Hant%20keys-f59e0b?style=flat-square" alt="1537+ zh/zh-Hant overlay keys" />
  </p>

  <p>
    <a href="https://github.com/UCAS-ZTC/Pelago/releases/latest"><strong>下载 Windows 安装包</strong></a>
    &nbsp;·&nbsp;
    <a href="#whats-new-in-v004">v0.0.4 亮点</a>
    &nbsp;·&nbsp;
    <a href="#系统架构">系统架构</a>
    &nbsp;·&nbsp;
    <a href="#核心能力">核心能力</a>
    &nbsp;·&nbsp;
    <a href="#快速开始">快速开始</a>
    &nbsp;·&nbsp;
    <a href="#cli-速查">CLI 速查</a>
    &nbsp;·&nbsp;
    <a href="docs/PELAGO.md">设计总览</a>
  </p>
</div>

---

> [!IMPORTANT]
> <a id="whats-new-in-v004"></a>
> **What's New in `v0.0.4` — 模型无关员工（Model-Agnostic Employee）**
>
> 模型只是员工手里的工具，而不是把对话切成孤岛的墙。在 `v0.0.4` 中，每个 Bot 都可以像真实员工一样：
> - **23 种模型来源原地无损切换**（Gemini / OpenCode / Claude / Codex 等），完整保留主聊天与频道历史，内置 LRU-4 原生句柄池与三级交接（Delta Resume / Excerpt / Tier 3 语义检查点）。
> - **按任务自主选模（Model-as-a-Tool）**：写汇报用便宜档、改核心代码调前沿档，支持不破坏主会话 KV Cache 的并行隔离子任务（`orca bot model run`）与单步失败升级。
> - **主人可配模型分级与专长注册表**：自定义 `economy / balanced / frontier / excluded`、8 类专长标签、订阅配额权重 / API 单价 / 本地免费计费语义与防 ReDoS 通配符规则（严格 `ownerOnly`）。
> - **限流自动跨源故障切换 + SQLite FinOps 看板**：遇到 429 / 配额耗尽自动切至健康备源，严格区分 **实测（Measured）/ 估算（Estimated）/ 免费（Free）** 成本，并支持部门/单 Bot 软硬预算护栏。

---

## 为什么选择 Pelago？

**Pelago** 完整保留了上游 [Orca (`stablyai/orca`)](https://github.com/stablyai/orca) 的跨平台桌面端、多 Agent 会话、SSH/配对远端主机、文件夹工作区与移动端能力，并在此之上构建了面向真实团队协作的 **AI 公司运营层**：

| 传统多 Agent 工作台痛点 | Pelago 的解决方式 |
| --- | --- |
| **模型锁定，一换源就丢上下文** — 从 Gemini 切到 OpenCode 或 Claude 会新建空对话，且员工无法按任务成本自行选模 | **23 源原地无损切换 + Model-as-a-Tool**：LRU-4 句柄池 + 三级交接保留完整记录，支持 `仅下一轮 / 当前会话 / 设为默认` 切换与历史上下文一键找回（`bots.chat.mergeContext`） |
| **下级静默停止、巡检空耗 Token** — 下级完工忘汇报或报错安静退出，主人反复催问或养定时监察 Bot 烧钱 | **零 Token 确定性监管引擎**：反静默自动收割、毫秒级故障冒泡、`batch_all` 扇出/扇入屏障与纯 Node 超时看门狗 |
| **多 Bot 扁平无序、不像真实团队** — 所有 Bot 平级堆叠，缺少部门、主管汇报线与分工边界 | **公司金字塔架构图 + 部门/小组频道**：可视化 `创始人 → 总裁助理 → 部门/小组 → 成员` 画布，4 套大厂称谓预设、部门独立 `MEMORY.md` 与 Mode A/B/C 自治边界 |
| **工具、指令与记忆重复配置** — 每建一个 Bot 都要重配 MCP、Google 授权、规范与技能 | **团队共享大脑（Shared Bot Hub）**：默认继承宿主 MCP & Google 服务（单 Bot 按需静音）、全局热更新 `SOUL.md` / `MEMORY.md` 与跨平台共享技能池 |
| **界面臃肿、上手门槛高** — 11 个顶层视图与 40+ 设置页难以聚焦，英文界面与冲突引导劝退新手 | **4 域极简左导轨 + 渐进式三态模式**：总控 / 团队 / 工程 / 扩展四域收口、简洁/专业/禅三态、3 步向导与 **1,537+** 条零冲突简/繁中文覆盖层 |

---

## 系统架构

```mermaid
flowchart TD
    L0["L0 创始人 Owner（最高决策权 · ownerOnly 模型/策略边界）"]
    L1["L1 总裁助理 Chief（自然语言统筹 · 部门/小组首答分流）"]
    Dept["L2+ 部门 / 事业部 / 专项小组（自动同步频道 · 独立 MEMORY.md）"]
    Bot["模型无关员工 Bot（23 种 Provider · LRU-4 句柄池 · launchByAgent）"]
    Router["3 层模型路由器（Company → Department → Bot · 软/硬预算护栏）"]
    Handoff["三级上下文交接（Tier 1 Delta · Tier 2 Excerpt · Tier 3 语义检查点）"]
    Ledger["FinOps 账本（SQLite WAL · Measured / Estimated / Free）"]
    Sup["零 Token 确定性监管引擎（自动收割 · Fail-Fast · batch_all · 看门狗）"]
    Hub["团队共享大脑 & 实时态势（MCP/Google 继承 · Live SVG Cards · Webhook）"]

    L0 -->|目标下达 / Mode A·B·C 审批| L1
    L1 -->|dispatch --tier/--specialty| Dept
    Dept --> Bot
    Bot <--> Router
    Bot <--> Handoff
    Router --> Ledger
    Bot -.->|忘汇报 / 异常 / 429 / 超时| Sup
    Sup ==>|0 额外监察 Token 唤醒 & 升级| L1
    Bot <--> Hub
```

---

## 核心能力

### 1. 模型无关员工与 FinOps 成本治理（`v0.0.4`）

- **全 23 类 Provider 无损原地切换**：切换来源时保留同一条会话记录与每来源专属启动参数（`launchByAgent`）；支持 `next-turn`（仅下一轮并自动在回合结束后恢复）/ `session`（当前会话）/ `default`（设为默认）三档作用域，同步适配桌面端与移动端。
- **三级上下文交接策略**：

| 交接层级 | 触发条件 | 机制与优势 |
| --- | --- | --- |
| **Tier 1 · Delta Resume（增量续接）** | 切回最近使用过的 4 个原生会话之一（LRU-4 `providerHandlePool` 命中，且目录/账号/清理边界一致） | 直接恢复原生句柄，仅补发切换期间新增的增量消息，保留上下文且极低 Token 开销 |
| **Tier 2 · Structured Excerpt（结构化摘录）** | 首次切换至新来源、句柄过期或短/中长度对话 | 自动拼接脱敏对话摘录、最近改动文件清单（优先保留 `MEMORY.md` / `SOUL.md` 锚点） |
| **Tier 3 · Rolling Semantic Checkpoint（语义检查点）** | 长对话触发摘录截断或消息量阈值 | 通过隔离无工具 CLI 生成结构化脱敏摘要并写入 SQLite WAL 缓存；12s 超时无缝回退 Tier 2 |

- **逐条消息模型归属 & 历史救援**：每条 AI 回复持久化记录 `provider / model / tier / routingSource / routingReason`；点击切换分割线 Popover 可查看脱敏交接预览与改动文件；旧版本拆分出的历史聊天可通过右键菜单一键合并入主聊天（`bots.chat.mergeContext`）。
- **主人可配模型分级与专长注册表**：位于 **共享中心 → 模型分级与路由**，内置 Layer 0 默认启发式表 + Layer 1 用户覆盖规则（`~/.orca/bots/_shared/model-catalog-overrides.json`）：
  - **4 档分级**：`economy`（便宜）/ `balanced`（均衡）/ `frontier`（前沿）/ `excluded`（排除）。
  - **8 类专长**：`coding` / `debugging` / `reasoning` / `writing` / `long_context` / `vision` / `speed` / `tool_use`。
  - **3 种计费语义**：订阅配额权重（`quotaWeight`）、API 百万 Token 单价、本地免费（`local`，如 `ollama/*`）。
  - **安全通配符与导入导出**：非回溯迭代 Glob（零 ReDoS 风险，如 `opencode::ollama/*`）、一键推荐主/备链、JSON `merge / replace` 导入导出。
- **并行隔离子任务（Model-as-a-Tool）**：Bot 可通过 `orca bot model run` 在独立临时会话中调用其他模型执行子任务（不污染主会话 KV Prompt Cache），强制 `maxDepth = 2`、单 Bot 最大并发 `3`、可选单步 `--escalate`（需策略放行且未触发硬预算锁）、外部消息受 `externalMaxTier` 封顶。
- **自动限流故障切换 & 纯 SVG FinOps 看板**：遭遇 HTTP 429 或配额耗尽自动跨源无损切换（15 分钟最多 2 次，串联历史失败源防乒乓）；`~/.orca/bots/_shared/pelago-model-ledger.sqlite` 驱动组织面板纯内联 `<svg>` 成本/层级分布/节省率卡片，支持公司 / 部门 / 单 Bot 三层软硬预算护栏（触达硬上限自动 fail-closed 锁至 `economy`）。

### 2. 公司金字塔组织架构与部门/小组频道（`v0.0.3`）

- **金字塔画布**：以 **L0 创始人 → L1 总裁助理 → L2+ 部门/事业部/小组** 呈现真实公司层级；支持拖拽 Bot 编入部门或任命负责人、拖拽调整部门隶属、超 4 个子部门自动纵排分支、`60%–140%` 缩放与双向平移、悬停高亮汇报链，以及右侧滑出属性 Inspector（保留列表视图切换）。
- **4 套称谓预设 + 全字段自定义**：默认务实大厂风（`创始人 / 总裁助理 / Leader / 成员 · 部门 / 小组`），内置现代企业风、阿里经典风、参谋幕僚风，支持任意重命名并同步注入 Bot 系统提示词。
- **3 模式团队侧栏 + 防漏机制**：持久化切换 **`部门`**（层级折叠 + 未读/待处理聚合）| **`总助`**（聚焦一号位 + 临时浮出「需你关注」防漏条，不漏审批与异常）| **`全部`**（按待办/超时/未读/层级排序）。
- **部门 / 小组频道与独立记忆**：正式部门满 2 人自动激活并同步关联频道（支持主管首答分流）；跨部门专项小组支持自定义徽章与一键原子转正为部门；每个部门独立维护 `~/.orca/bots/_departments/<deptId>/MEMORY.md`。
- **3 套一键 AI 公司蓝图**：内置 **一人自媒体公司 / 独立软件工作室 / 科研实验团队** 幂等模板，搭配纯 SVG 部门交付效率与自动收割率态势卡。

### 3. 层级治理与零 Token 确定性监管

| 治理模式 | 适用场景 | 自主权限与审批边界 |
| --- | --- | --- |
| **Mode A · 平衡治理（默认）** | 日常自主运转 + 关键操作把关 | 总裁助理可直接维护共享指令、默认设置、非 Shell 事件规则与下级配置（全量快照支持一键回滚）；涉及 `run_command` 规则或新建 Bot 自动进入主人审批队列 |
| **Mode B · 全权信任** | 高度信任的自动化团队 | 放行总裁助理全部管理操作，仍受 `actsForOwner` 来源溯源、token/session 绑定与 `ownerOnly` 模型策略边界保护，保留审计回滚 |
| **Mode C · 审批先行** | 严格变更审查环境 | Bot 发起的全部全局配置与规则变更均生成待审批提案，由主人检视 Payload 后一键批准生效 |

**4 道零 Token 确定性监管机制**：
1. **反静默自动收割**：下级回合结束忘调 `orca bot report` 且无活跃子工单时，自动提取最终回复提交并唤醒直属上级。
2. **故障极速冒泡（Fail-Fast）**：下级报错、后台 Worker 失败或被暂停/删除，毫秒级向上冒泡唤醒活跃上级。
3. **扇出/扇入屏障（`--notify batch_all`）**：并行派发 N 个子任务时中间 0 Token 静默暂存，全部完工一次打包汇总；任一失败立即熔断。
4. **纯代码超时看门狗**：纯 Node 定时器检测停滞委派（自动豁免等待活跃子任务的主管），零 LLM 巡检消耗。

### 4. 团队共享大脑、实时 SVG 卡片与事件引擎

- **Shared Bot Hub**：宿主 MCP 服务器与 Google 服务（Gmail / 日历 / Drive）默认继承并支持单 Bot 静音；`~/.orca/bots/_shared/` 管理全局热更新 `SOUL.md` / `MEMORY.md` / `memory/` 主题笔记与跨平台共享技能池（macOS/Linux 软链、Windows Junction）。
- **Hark 风格实时交互卡片**：基于独立 SQLite Worker（`bot-cards.sqlite`）支持乐观锁与 `patchPoint` 增量追加；内置 6 类纯 SVG 图表（折线/面积/柱状/堆叠柱/饼/环形）+ KPI 趋势图 + 可排序数据表，点击任意数据点侧滑下钻完整 Markdown 报告。
- **返回值驱动事件引擎 & 本地 Webhook**：依次从 `orca bot return`、`` ```orca-result `` 代码块与任务元数据抽取结构化结果；支持 JSON 路径条件路由、链深度/冷却/环路/熔断保护、完整因果链路追踪 Replay，以及仅监听 `127.0.0.1` 的 Bearer Token HTTP Webhook。

### 5. 4 域极简界面与完整中文化

- **4 域左导轨**：将原有 11 个顶层视图收口为 **总控（Home）/ 团队（Team）/ 工程（Code）/ 扩展（Hub）** + 底部设备与设置；总控台集成自然语言总控栏（`Ctrl/Cmd+K`）、统一「待我处理」收件箱与实时卡片。
- **7 组零重复设置 + 三态模式**：设置页精简为 7 大分组且支持跨工作域键盘搜索直达；内置 **简洁 / 专业 / 禅** 三态体验与默认 3 胶囊精简状态栏（`Ctrl/Cmd+B` 快速恢复）。
- **零冲突中文化**：桌面端维护 **1,537+** 条 100% 键位与 `{{placeholder}}` 对齐的简/繁中文 Overlay（`pelago-zh.json` / `pelago-zh-Hant.json`），移动端直接内建对应词条以保持轻量包体。

---

## 版本演进与双层版本体系

Pelago 采用**双层版本标识**，同时标明自身公开版本与底层基于的 Orca 稳定基线；**每 10 个小版本自动进位一次次版本号**（`v0.0.1` → … → `v0.0.9` → `v0.1.0`）。

| Pelago 版本 | 上游基线 | 核心主题 |
| --- | --- | --- |
| **`v0.0.4`**（当前） | `Orca v1.4.290` | **模型无关员工**：23 源无损切换、LRU-4 句柄池、三级交接、自主选模 CLI & 并行子任务、可配模型分级注册表、自动限流故障切换、SQLite FinOps 看板 |
| `v0.0.3` | `Orca v1.4.290` | **公司金字塔架构**：可视化组织画布、4 套称谓预设、3 模式防漏侧栏、部门/小组频道、部门独立记忆、3 套 AI 公司蓝图 |
| `v0.0.2` | `Orca v1.4.290` | **4 域极简 IA 重构**：总控/团队/工程/扩展收口、7 组设置、简洁/专业/禅三态、3 步向导、7 套玩法 |
| `v0.0.1` | `Orca v1.4.290` | **首发基线**：层级治理（Mode A/B/C）、零 Token 确定性监管引擎、共享大脑、Hark 实时 SVG 卡片、事件引擎与本地 Webhook |

---

## 快速开始

### 方式一：直接安装桌面端（Windows 推荐）

1. 前往 [**Pelago Releases**](https://github.com/UCAS-ZTC/Pelago/releases/latest) 下载 `orca-windows-setup.exe`。
2. 双击安装即可启动 **Pelago v0.0.4**（既有 `~/.orca` 本地数据与配置自动保留）。
3. 后续新版本可在「设置 → 通用 → Pelago 版本与更新」中一键检测升级。

### 方式二：从源码运行

> 环境要求：Node.js `24+`、`pnpm`（可通过 `corepack enable` 启用）。

```bash
git clone https://github.com/UCAS-ZTC/Pelago.git
cd Pelago
pnpm install
pnpm dev
```

---

## CLI 速查

所有核心能力均可通过内置 `orca` CLI 调用（供人类或获授权 Bot 在对话中自主调用；所有命令均支持 `--json`）：

```bash
# 模型工具箱（v0.0.4 Model-as-a-Tool）
orca bot model catalog [--bot <name|id>] [--all]           # 查看可用模型、分级、专长、计费权重与健康状态
orca bot model run --prompt "总结本周进展" --tier economy --no-tools --reason "周报起草"
orca bot model run --prompt-file ./spec.md --tier frontier --specialty coding --context summary --escalate --reason "核心重构"
orca bot model switch --tier frontier --specialty debugging --scope next-turn --reason "排查并发竞态"

# 公司部门与层级组织
orca bot org tree                                          # 查看组织树与治理模式
orca bot org assign --bot <name|id> --role chief           # 指定总裁助理 / 一号位
orca bot dept list                                         # 列出全部部门与小组
orca bot dept create --name "基础架构部" --kind department --head <bot> --members <b1,b2>
orca bot dept assign --dept "基础架构部" --bots <b3>        # 调动成员（跨策略部门强制 ownerOnly）
orca bot dept memory-get --dept "基础架构部"                # 读取部门独立 MEMORY.md
orca bot dept memory-set --dept "基础架构部" --append "发布规范：..."
orca bot configure --bot <name|id> --inherit-memory true   # 配置继承或暂停状态

# 零 Token 事件驱动委派闭环
orca bot dispatch --to <subordinate> --title "接口压测" --body "..." --tier balanced --specialty debugging --notify batch_all --timeout-minutes 15
orca bot delegation list --active                          # 查看活跃委派
orca bot delegation accept --id <D-xxx>                    # 验收通过
orca bot delegation reject --id <D-xxx> --feedback "补充弱网数据"

# 共享大脑、实时 SVG 卡片与事件联动
orca bot shared-soul get                                   # 查看全局共享指令
orca bot shared-memory list                                # 查看全局共享记忆
orca bot card list --shared                                # 查看共享态势卡
orca bot return --data '{"ok":true,"score":96}'            # 上报结构化返回值
orca event rules list                                      # 查看事件联动规则
orca event webhook status                                  # 查看本地 127.0.0.1 Webhook 状态
```

---

## 安全与隐私护栏

- **严格 `ownerOnly` 策略边界**：模型分级覆盖、公司/部门/单 Bot 路由策略写入、以及跨受 `modelPolicy` 管控部门的人员调动/删改均仅限主人执行，Bot 无法通过自我重分类或迁移部门绕过成本与层级上限。
- **双因子调用鉴权**：`pelago.models.botRun` / `pelago.models.botSwitch` 等高敏感 Bot 动作强制校验 `botToken` 与 `ORCA_AGENT_SESSION_ID` 会话证据，并结合 `actsForOwner` 防范外部提示注入越权。
- **Fail-Closed 持久化校验**：`model-policy.json` 或单 Bot `modelPolicy` 损坏时自动降级锁定至 `routingMode: 'fixed'` + `economy`；合并导入与自动推荐应用前严格解析校验，拒绝静默覆盖。
- **脱敏与仓库隐私门禁**：交接摘录、Tier 3 检查点与历史救援上下文在入模前自动脱敏凭据；`.husky/pre-push` 与 GitHub Actions（`Pelago Privacy & Secret Guard`）强制执行 `pnpm ztc:check:privacy`，拦截 API Keys、私钥 PEM、URL 凭据、本机绝对路径与敏感产物。本地未脱敏测试构建（`pnpm ztc:build:local`）统一归档至已忽略的 `.ztc-local-builds/` 并自动保留最新 **2** 份。

---

## 致谢与开源协议

- **上游致谢**：Pelago 基于开源项目 [**Orca (`stablyai/orca`)**](https://github.com/stablyai/orca) `v1.4.290` 构建，衷心感谢 Orca 团队打造了出色的多 Agent 基础设施。
- **更多文档**：[docs/PELAGO.md](docs/PELAGO.md)（架构与设计总览）· [ZTC-MAINTENANCE.md](ZTC-MAINTENANCE.md)（同步、打包与发版指南）。
- **开源协议**：本项目遵循 [MIT License](LICENSE)。
