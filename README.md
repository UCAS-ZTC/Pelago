<h1 align="center">
  <img src="resources/build/icon.png" alt="Pelago" width="64" valign="middle" />
  <br />
  Pelago
</h1>

<p align="center">
  <strong>层级多 Bot 协同 · 零 Token 事件驱动监管 · 团队共享大脑 · 实时交互卡片 · 中文指挥中心</strong>
</p>

<p align="center">
  <em>Hierarchical Multi-Bot Command Center with Zero-Token Event-Driven Supervision, Shared Brain &amp; Live SVG Cards</em>
</p>

<p align="center">
  <a href="https://github.com/UCAS-ZTC/Pelago/releases/latest"><img src="https://img.shields.io/badge/Pelago-v0.0.4-0ea5e9?style=flat-square" alt="Pelago v0.0.4" /></a>
  <a href="https://github.com/stablyai/orca/releases/tag/v1.4.290"><img src="https://img.shields.io/badge/Upstream%20Base-Orca%20v1.4.290-6366f1?style=flat-square" alt="Upstream Base: Orca v1.4.290" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-10b981?style=flat-square" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-475569?style=flat-square" alt="Supported platforms: Windows, macOS, and Linux" />
</p>

<p align="center">
  <a href="https://github.com/UCAS-ZTC/Pelago/releases/latest"><strong>下载最新版安装包</strong></a>
  &nbsp;·&nbsp;
  <a href="#核心能力全景">核心能力</a>
  &nbsp;·&nbsp;
  <a href="#版本体系说明">版本体系</a>
  &nbsp;·&nbsp;
  <a href="#快速开始">快速开始</a>
  &nbsp;·&nbsp;
  <a href="#常用-cli-速查">CLI 速查</a>
  &nbsp;·&nbsp;
  <a href="docs/PELAGO.md">设计总览</a>
</p>

---

## 为什么做 Pelago？

在多 Agent / 多 Bot 真实工程协作中，传统工作台往往存在四类难以回避的瓶颈：

| 常见痛点 | Pelago 的解决方案 |
| --- | --- |
| **下级静默停止、上级一无所知** — 下级 Bot 执行完毕或失败后安静退出，主人被迫反复催问，甚至额外写定时监察 Bot 持续空耗 Token | **零 Token 确定性事件驱动监管**：Runtime 自动收割忘汇报输出、毫秒级故障冒泡、`batch_all` 扇出/扇入汇总屏障、纯代码超时看门狗 |
| **多 Bot 平行无序、配置全靠手工点** — 每个 Bot 彼此平等且孤立，调整规则、记忆和协作关系必须在多个设置页来回切换 | **层级组织架构 + 幕僚长自然语言自治**：可视化 `Owner → 幕僚长 → 部门主管 → 执行专员` 组织树，可配置 **Mode A / B / C** 高危能力边界、审批队列与审计一键回滚 |
| **工具与记忆重复配置** — 每新建一个 Bot 都要重新配指令、记忆、技能、宿主 MCP 服务器与 Google 授权 | **团队共享大脑（Shared Bot Hub）**：宿主 MCP & Google 默认继承（按单 Bot 按需静音）、全局热更新 `SOUL.md` / `MEMORY.md` 与共享技能池 |
| **进度藏在日志流里、上手门槛高** — 左侧栏堆积、设置成迷宫、缺少可下钻态势视图，新手面对 40+ 设置项与 9 套冲突引导 | **4 域极简左导轨 + 渐进式三态模式 + 3 步新手向导**：总控 / 团队 / 工程 / 扩展四域收口、7 组零重复设置、简洁/专业/禅三态切换、3 胶囊精简状态栏与 7 套一键装配玩法 |

**Pelago** 完整保留了上游 [Orca](https://github.com/stablyai/orca) 的跨平台桌面端、多 Agent 会话、远端 SSH/配对主机、文件夹工作区与移动端能力，并在其之上构建了面向「真正能管起来的 Bot 团队」的完整协同与治理层。

---

## 核心能力全景

### 1. 层级多 Bot 协同、自主治理与零 Token 事件驱动监管

```mermaid
flowchart TD
    Owner["主人 Owner（最高治理权）"]
    Chief["幕僚长 Chief of Staff（统筹 / 自主配置 / 群聊首接）"]
    LeadA["部门主管 Lead（子树管理 / 权限衰减）"]
    Spec1["执行专员 Specialist A"]
    Spec2["执行专员 Specialist B"]
    Engine["零 Token 确定性监管引擎（SQLite CAS + Turn Hook + Watchdog）"]

    Owner -->|自然语言下达目标 & 模式 A/B/C 审批| Chief
    Chief -->|dispatch + batch_all / 限时 --grant| LeadA
    LeadA --> Spec1
    LeadA --> Spec2
    Spec1 -.->|回合结束忘汇报 / 异常失败 / 超时| Engine
    Spec2 -.->|全部完工一次性汇总 / 单点失败立即熔断| Engine
    Engine ==>|确定性唤醒（0 额外监察 Token）| LeadA
    Engine ==>|异常/超时向上升级 $manager / $chief| Chief
```

- **可视化组织树与图不变量**：支持一键设定幕僚长、指定汇报上级、编辑头衔/部门/权限覆盖；底层强制无环校验、最大层级深度约束，以及删除中间主管时的孤儿下级自动晋升。每个 Bot 会自动注入基于自身位置的组织视角 Prompt。
- **可配置高危能力边界（Mode A / B / C 随时切换）**：
  - **Mode A（平衡治理，默认）**：幕僚长可直接维护团队共享指令、共享默认设置、非 Shell 事件规则与下级配置，并记录前后快照支持**一键回滚**；涉及 Shell 命令规则（`run_command`）与直建下级 Bot 时自动进入主人审批队列。
  - **Mode B（全权信任）**：放行幕僚长全部管理能力，仍受 `actsForOwner` 来源溯源与 token/session 绑定保护（拦截外部非主人提示注入），并保留全量审计回滚。
  - **Mode C（审批先行）**：Bot 发起的全部全局配置与规则变更均先生成可视化待审批提案，由主人查看 Payload 后一键批准生效。
- **彻底终结「下级静默停止」的 4 道确定性机制**：
  1. **反静默自动收割**：下级会话回合结束时若忘记调用 `orca bot report` 且无活跃子工单/后台 Worker，系统自动提取最终回复提交并唤醒直属上级。
  2. **故障极速冒泡（Fail-Fast）**：下级回合报错、后台 Worker 失败、或下级被暂停/删除，毫秒级向上冒泡唤醒直属活跃上级（自动跳过已暂停节点）。
  3. **扇出/扇入汇总屏障（`--notify batch_all`）**：幕僚长一次并行派发 N 个下级任务时，中间完成 0 Token 静默暂存，全部完成后一次性打包汇总唤醒；任意失败立即熔断唤醒。
  4. **纯代码零 Token 超时看门狗**：纯 Node 定时器按委派超时阈值检测停滞任务（智能豁免正在等待活跃子任务的主管），不消耗任何 LLM 巡检 Token。
- **原生群聊统筹与动态升级路由**：包含幕僚长的群聊未显式 `@某 Bot` 时默认优先由幕僚长接单分流；事件规则目标支持 `` `$manager` `` / `` `$chief` `` 动态解析。

### 2. 团队共享大脑（Shared Bot Hub）

- **默认继承宿主 MCP & Google 能力（Opt-out）**：全部 Bot 自动继承宿主已启用的 MCP 服务器与 Google 服务（Gmail / 日历 / Drive），支持在单 Bot 设置页或通过 CLI 按 Server 精准静音，实时工具中继层同步生效。
- **全局共享指令与热更新记忆**：基于 `~/.orca/bots/_shared/`（`SOUL.md`、`MEMORY.md`、`memory/` 主题笔记），支持多 Bot 读写、来源追踪、历史撤销与活跃会话下一轮热更新。
- **共享技能池与新建预览**：`_shared/skills/` 自动链接至所有 Bot（跨平台兼容 macOS/Linux 软链与 Windows Junction）；新建 Bot 弹窗直观展示即将自动继承的能力清单。

### 3. Hark 风格实时交互卡片（Live Cards）

- **实时读写与流式追加**：专用 SQLite Worker 存储（`bot-cards.sqlite`），支持乐观锁并发更新与 `patchPoint` 增量数据点追加。
- **6 类纯 SVG 交互图表 + 点击下钻**：折线图、面积图、柱状图、堆叠柱状图、饼图、环形图，搭配 KPI 迷你趋势图与可排序数据表；点击任意数据点、指标块或表格行侧滑展开详细 Markdown 报告与一键动作。
- **开箱即用态势卡**：打开「指挥中心」即可看到本机活跃 Bot、共享能力、事件规则与近期事件分布，零配置见效。

### 4. 返回值驱动事件引擎与本地 Webhook（Event Engine）

- **三级结构化返回值抽取**：依次支持 `orca bot return <json>`、回答末尾 ```` ```orca-result ```` 代码块与任务元数据抽取。
- **安全路径条件路由 + 6 种动作**：基于 JSON 路径表达式（如 `result.score < 90`、`result.ok = false`）自动唤醒指定 Bot / `$manager` / `$chief`、**零 Token 直接更新卡片图表**、触发定时例程、安全执行本地命令或发出链式下游事件。
- **工程治理与免云本地 Webhook**：内置链深度限制、冷却防抖、环路检测与熔断保护；提供仅监听 `127.0.0.1` 的 Bearer Token HTTP Webhook，让训练脚本与本地 CI 一行 `curl` 实时刷新面板；内置完整因果链路追踪与一键 Replay。

### 5. 全新 4 域极简界面与渐进式披露（Pelago `v0.0.2` IA 重构）

- **4 域极简左导轨 + 场景专属侧栏**：将原 11 个顶层视图收口为 **总控（Home）/ 团队（Team）/ 工程（Code）/ 扩展（Hub）** + 底部 **设备与远端 / 设置**，彻底告别左侧栏堆积：
  - **总控台**：顶部自然语言总控栏（Ask Chief，支持 `Ctrl/Cmd+K` 全局快速跳转）+ 跨全站统一「待我处理（Needs You）」收件箱 + 单行系统状态条 + 可一键永久关闭的 **3 步实战上手条** + 首屏实时 SVG 卡片。
  - **团队工作域**：独占全高组织树侧栏（`幕僚长 → 主管 → 专员`、独立群聊分区、隐藏但保持运行的后台 Bot 折叠区）+ 就地单 Bot 配置抽屉（告别窄右侧栏套娃）。
  - **工程工作域**：默认 **「项目 → 会话」扁平简洁模式**，一键切换完整多 **Worktree 专业树**；内置「外部任务」与「产出物」子页。
  - **自动化与扩展中心（Hub）**：统一收口事件联动 & 本地 Webhook、定时例程、内联 MCP 服务器与外部服务集成、技能与插件。
- **7 组零重复设置 + 跨工作域搜索直达**：从 10 大类 40+ Tab 瘦身为 7 大核心分组，支持 `↑/↓/Enter` 统一键盘导航直达其他工作域，底层功能 100% 零删减。
- **简洁 / 专业 / 禅三态体验模式 + 3 胶囊默认状态栏**：开箱即享精简 3 胶囊状态栏（AI 用量 · 本机/远端主机 · 统一待处理）与 hover 渐显窗格操作栏；一键切换 `专业` 全量 16 项监控或 `禅模式`（带右下角防死锁退出胶囊与 `Ctrl/Cmd+B` 一键恢复）。
- **统一 3 步新手向导 + 7 套一键玩法 + 零冲突简/繁中文 Overlay**：自动检测已装编码 CLI、选择首要重心、30 秒一键生成幕僚长 Bot；独立维护 1,035+ 条 100% 键位与占位符对齐的简/繁中文翻译层。

### 6. 公司金字塔组织架构、部门/小组频道与效率态势（Pelago `v0.0.3`）

- **可视化公司金字塔架构图**：首屏以 **L0 创始人 → L1 总裁助理 → L2+ 多级部门/事业部/小组** 金字塔画布替代平铺表单；支持拖拽 Bot 编入部门/任命负责人、拖拽部门调整上下级、超过 4 个子部门自动纵排分支、CSS `zoom` 无裁切缩放（60%–140%）与双向平移、悬停高亮汇报链，以及右侧滑出 Bot / 部门属性 Inspector 抽屉（同步保留列表视图切换与「一键归入总裁助理」整理条）。
- **4 套大厂称谓预设 + 全字段自定义**：默认采用务实大厂风（`创始人 → 总裁助理 → Leader → 成员 · 部门 / 小组`），并内置现代企业风（CEO/COO）、阿里经典风、参谋幕僚风及任意字段重命名，实时同步 UI 与 Bot 指令提示词。
- **3 模式团队侧栏与防漏机制**：支持持久化切换 **`部门`（可折叠层级树与未读/待处理聚合） | `总助`（仅一号位聚焦 + 临时浮出「需你关注」防漏条，绝不漏掉审批与异常） | `全部`（按待办/超时/未读/层级排序）**，Bot 头像角标实时展示运行/超时/暂停状态。
- **「群聊」升级为「部门 / 小组频道」**：正式部门满 2 人自动激活并同步关联频道（支持 `主管首答分流`），跨部门「专项小组」支持自定义类型徽章、指定首答负责人与 **一键原子转为正式部门**。
- **部门级独立记忆、3 套一键 AI 公司蓝图与交付效率态势卡**：支持每个部门隔离维护 `~/.orca/bots/_departments/<deptId>/MEMORY.md`（共享中心与部门抽屉双入口）；「玩法与上手」内置 **一人自媒体公司 / 独立软件工作室 / 科研实验团队** 3 套幂等一键架构蓝图；总控台与架构页提供纯 SVG 部门交付效率与自动收割率实时汇总卡。

### 7. 模型无关员工：无损跨源切换、自主选模与 FinOps 成本治理（Pelago `v0.0.4`）

- **全 23 类 Agent 无损跨源模型切换**：任意员工 Bot 在 Gemini / OpenCode / Claude / Codex 等 23 种模型来源间就地切换时，完整保留 Home Chat 与部门/小组频道的对话历史；内置 LRU-4 `providerHandlePool` 原生会话句柄池、**Tier 1 增量续接（Delta Resume）**、改动文件与 `MEMORY.md` / `SOUL.md` 锚点守护，以及按来源记住专属参数的 `launchByAgent`。支持一键导入旧对话历史上下文（`bots.chat.mergeContext`）。
- **逐条消息模型归属与内联切换器**：每条 AI 回复持久化标注来源/模型/层级/路由原因（含交互式切换分割线 Popover 查看脱敏移交摘要与改动文件），输入框内联切换器支持 **仅下一轮 / 当前会话 / 设为默认** 三档作用域，同步适配桌面端与移动端。
- **用户可配模型分级与专长注册表**：共享中心新增 **「模型分级与路由」** 面板（默认内置 Layer 0 启发式 + 主人可编辑 Layer 1 覆盖规则），支持自定义 **便宜（economy）/ 均衡（balanced）/ 前沿（frontier）/ 排除（excluded）** 分级、8 类专长标签（`coding` / `debugging` / `reasoning` / `writing` / `long_context` / `vision` / `speed` / `tool_use`）、订阅配额权重 / API 单价 / 本地免费计费语义、防 ReDoS 通配符规则（如 `opencode::ollama/*`）与 JSON 导入导出；所有写操作严格强制 `ownerOnly` 防越权。
- **Bot 自主按任务选模（Model-as-a-Tool）**：新增 `orca bot model catalog / route / run / switch` CLI 与 `orca bot dispatch --tier/--specialty`；支持保留主对话 KV Prompt Cache 的 **并行隔离子任务**（`maxDepth=2`、单 Bot 并发上限 `3`、失败单步升级、外部消息 `externalMaxTier` 封顶、非主人跨源权限降级）。
- **Tier 3 滚动语义检查点、自动限流故障切换与纯 SVG FinOps 看板**：长对话跨源切换自动通过隔离无工具 CLI 生成带脱敏与 SQLite WAL 缓存的语义检查点（12s 超时无缝降级 Tier 2）；遭遇 HTTP 429 / 配额限流时自动跨源无损故障切换（15 分钟最多 2 次，历史失败源串联防乒乓）；`~/.orca/bots/_shared/pelago-model-ledger.sqlite` 严格区分 **实测（Measured）/ 估算（Estimated）/ 免费（Free）** 成本与订阅配额权重，在组织面板提供纯内联 `<svg>` 成本/层级/节省率看板，并支持部门与单 Bot 级软/硬预算护栏（触达硬上限自动 fail-closed 锁至便宜档）。

---

## 版本体系说明

Pelago 采用**双层版本标识**（类似基于 Android 演进的桌面/手机操作系统），同时明确 Pelago 自身的演进节奏与底层所基于的 Orca 稳定基线：

| 版本类型 | 当前版本 | 作用说明 |
| --- | --- | --- |
| **公开版本号（Public Version）** | **`v0.0.4`** | Pelago 对外发布与自动更新的语义化版本号（`vMAJOR.MINOR.PATCH`），用于 GitHub Releases、安装包与版本升级判断；每 10 个小版本进位升级一次次版本号（如 `v0.0.1` → `v0.0.2` → … → `v0.0.9` → `v0.1.0`） |
| **上游基线版本（Upstream Base）** | **`Orca v1.4.290`** | Pelago 当前构建所基于的 [`stablyai/orca`](https://github.com/stablyai/orca) 稳定基线，在「设置 → 通用 → Pelago 版本与更新」、系统「关于」弹窗及插件兼容层（自动对齐至 `1.4.290`）中完整呈现 |

---

## 快速开始

### 方式一：直接安装桌面端（Windows 推荐）

1. 前往 [**Pelago Releases**](https://github.com/UCAS-ZTC/Pelago/releases/latest) 下载最新 `orca-windows-setup.exe`。
2. 双击运行安装即可启动 **Pelago v0.0.4**（已有 `~/.orca` 本地数据与配置自动保留）。
3. 后续发布新版本（如 `v0.0.5` / `v0.1.0`）时，应用内「设置 → 通用 → Pelago 版本与更新」将自动检测并支持一键升级。

### 方式二：从源码运行开发态

> 环境要求：Node.js `24+`、`pnpm`（可通过 `corepack enable` 启用）。

```bash
git clone https://github.com/UCAS-ZTC/Pelago.git
cd Pelago
pnpm install
pnpm dev
```

---

## 常用 CLI 速查

Pelago 的核心治理、委派、共享中心、卡片与事件能力均可通过内置 CLI 直接调用（同样可供幕僚长或获授权的下级 Bot 在对话中自主调用；**Mode A / B / C** 高危能力边界可在「团队 → 组织架构与治理」页面直接切换）：

```bash
# 层级组织与治理
orca bot org tree                                          # 查看当前组织树与治理模式
orca bot org assign --bot <name|id> --role chief           # 指定幕僚长
orca bot org assign --bot <name|id> --manager <boss> --title "后端主管"
orca bot configure --bot <name|id> --inherit-memory true   # 配置下级 Bot 共享继承或暂停状态

# 零 Token 事件驱动委派闭环
orca bot dispatch --to <subordinate> --title "接口压测" --body "..." --notify batch_all --timeout-minutes 15
orca bot report --delegation <D-xxx> --summary "压测完成，P99=42ms"
orca bot delegation accept --id <D-xxx>                    # 验收通过
orca bot delegation reject --id <D-xxx> --feedback "请补充弱网数据"  # 打回原会话返工

# 团队共享中心与实时卡片 / 事件联动
orca bot shared-soul set --text "..."                      # 更新全局共享指令
orca bot shared-memory add --text "发布规范：..."           # 写入全局共享记忆
orca bot card upsert <card-id> --file ./card.json          # 创建/更新实时交互卡片
orca event rules list                                      # 查看返回值驱动事件规则
orca event webhook status                                  # 查看本地 127.0.0.1 Webhook 状态
```

---

## 开源隐私安全护栏

为避免开发机敏感配置误流入公开仓库，Pelago 内置了分层安全护栏：

- **推送与 CI 双重门禁**：`.husky/pre-push` 与 GitHub Actions（`Pelago Privacy & Secret Guard`）在推送与打包前强制执行 `pnpm ztc:check:privacy`，拦截 API Keys、私钥 PEM、URL 凭据、本机绝对路径、内网 IP 及 `.env` / 数据库 / 安装包等误提交文件。
- **本地双版本测试构建**：`pnpm ztc:build:local` 用于本地编译未脱敏测试安装包，归档至已 gitignore 的 `.ztc-local-builds/` 目录并自动仅保留最新 **2** 个版本。

---

## 致谢与开源协议

- **上游致谢**：Pelago 基于开源项目 [**Orca (`stablyai/orca`)**](https://github.com/stablyai/orca) 的 `v1.4.290` 版本构建，由衷感谢 Orca 团队打造了极其出色的开源多 Agent 基础设施。
- **文档与维护**：更多架构细节与版本发布流程请参阅 [docs/PELAGO.md](docs/PELAGO.md) 与 [ZTC-MAINTENANCE.md](ZTC-MAINTENANCE.md)。
- **开源协议**：本项目严格遵循 [MIT License](LICENSE)。
