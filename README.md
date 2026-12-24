<p align="center">
  <img src="docs/assets/readme/pelago-hero-banner.jpg" alt="Pelago — The AI Company OS & Focused Coding Workspace" width="100%" />
</p>

<div align="center">
  <h1>Pelago</h1>
  <p><strong>把你的 AI 团队，变成一家真正能运转的公司。</strong></p>
  <p><em>Your AI agents shouldn't feel like a pile of disconnected chat tabs. Run them like a real organization — and switch into a focused coding workspace whenever you write code.</em></p>

  <p>
    <a href="https://github.com/UCAS-ZTC/Pelago/stargazers">
      <img src="https://img.shields.io/github/stars/UCAS-ZTC/Pelago?style=for-the-badge&logo=github&logoColor=white&color=d97706&label=Stars" alt="GitHub Stars" />
    </a>
    <a href="https://github.com/UCAS-ZTC/Pelago/releases/latest">
      <img src="https://img.shields.io/github/v/release/UCAS-ZTC/Pelago?style=for-the-badge&color=0b766c&label=Release" alt="Latest Release" />
    </a>
    <img src="https://img.shields.io/badge/Local--First-BYOK_%26_Ollama-1e293b?style=for-the-badge" alt="Local-First BYOK and Ollama" />
    <img src="https://img.shields.io/badge/Windows_Installer_%7C_macOS_%26_Linux_Source-0f172a?style=for-the-badge" alt="Windows Installer, macOS and Linux from source" />
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-475569?style=for-the-badge" alt="MIT License" />
    </a>
  </p>

  <p>
    <a href="#当你只有-1-个-ai你需要聊天框当你有-10-个-ai你需要一家公司">为什么需要一家公司</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#核心理念与机制">核心理念与机制</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#界面一览">界面一览</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#快速开始">快速开始</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#路线图">路线图</a>
  </p>
</div>

<br />

## 当你只有 1 个 AI，你需要聊天框；当你有 10 个 AI，你需要一家公司。

当你只和 1 个 AI 对话，聊天框已经足够好用。但一旦你开始让多个 AI 同时分担写代码、做调研、盯数据、跑日常流程，平铺的聊天窗口很快会撞上四堵墙：

- **没有组织结构**：十几个 AI 挤在同一列，没有分工、没有汇报线、没有共同背景，你不得不亲自充当所有人的传话筒和保姆。
- **没有闭环监管**：派出去的任务停了、报错了、卡死了，甚至把关键数据编错了，不逐个点开窗口就无从察觉；专门养一个“监工 AI”定时轮询又慢又白白烧钱。
- **模型绑死身份**：换一个模型上下文就断掉，写一句日常汇报也在被迫消耗最贵的模型，想自由混用自己的 API 或本地模型更是处处受限。
- **管人与干活互相打架**：想静心写代码时被团队消息打断；切去统筹任务时，开着的代码和终端现场又被打散。

人类社会早就给出了规模化协作的答案——**组织架构、共享记忆、闭环问责、质量门控与专业分工**。

**Pelago** 是一套**本地优先、开源跨平台**的桌面工作台。它把真实公司的运转机制搬进你的电脑，同时内置了一间专注的工程编程室：你像创始人一样定目标、立规矩、在关键节点拍板；拆解、执行、质检、返工与汇报，交给公司自己运转。

| 平铺聊天窗口的困境         | Pelago 的组织机制                                                        |
| :------------------------- | :----------------------------------------------------------------------- |
| Bot 越雇越多，全靠人工盯梢 | **层级组织 + 共享大脑**：按部门与汇报线分工，新员工入职自动继承团队共识  |
| 干完活静默、出错无声无息   | **零 Token 确定性监管**：忘汇报自动收割、异常立刻冒泡、并行任务一次汇总  |
| 协作靠手动传话，幻觉难发现 | **SOP 产线 + 质量门控 + 原文溯源**：不达标自动打回返工，关键结论可查出处 |
| 换模型就失忆，成本不可控   | **人模解耦 + 预算护栏**：按任务轻重自由切模，先在沙箱实测再降本          |
| 写代码与管团队两头割裂     | **公司模式 ↔ 工程模式**：同一运行时下无缝切换，终端与后台任务互不中断    |

---

<br />

## 核心理念与机制

### 01 · 一体双面：公司模式与工程模式的分离与共生

> 统筹一家公司，与静心写好一段代码，需要两种截然不同的心智空间。

把所有功能堆进同一个界面会让人分心，拆成两个独立软件又会割裂工作流。Pelago 选择用**一套共享运行时支撑两种专属工作台**：

- **公司模式（组织统筹台）**：面向多线并行协作。你可以从简报一眼掌握全局脉搏，在组织架构图里排兵布阵，在共享大脑里维护团队规范与长期记忆，在自动化产线里把重复协作固化为标准流程。
- **工程模式（专注编码室）**：面向深度写代码。收起全部组织噪音，只保留文件浏览、代码编辑、常驻集成终端与贴身编程助手，让你沉浸在具体仓库中编码、调试与审查改动。
- **切换不断线**：写代码写到一半切去审批提案或派发调研，正在跑构建的终端、打开的代码（含 Monaco 撤销栈与折叠状态）以及未发送的工程助手草稿与模式选择全部原样保留；切回继续编码，后台的 AI 员工和产线依然持续推进。发现某条简报数据需要核对源码或办公文档时，也能从公司模式一键跳回工程模式精准定位。

---

### 02 · 像经营一家真实公司一样组织 AI

> 团队不是一串孤立的 Bot 列表，而是由汇报线、共享大脑与授权边界构成的有机结构。

- **金字塔汇报线与部门协作**：创始人不必直管每一位执行者。通过可视化组织画布设立总裁助理（幕僚长）与职能部门，并在侧栏随时组建跨部门专项小组，让指令逐层拆解、进度逐层汇总；称谓体系可按你的习惯自由命名，并支持通过团队蓝图快速初始化或导出脱敏组织与规则快照（`.pelago.json` v2）迁移组织架构、AI 员工花名册、部门、规则、产线与共享大脑（含专题知识，严格零密钥）。
- **入职即上手的「共享大脑」**：把公司准则（`SOUL`）、全局与部门记忆（`MEMORY`）、专题知识以及工具授权沉淀在组织层。新成员入职自动继承共同背景，任何共识更新实时惠及全员，告别反复粘贴提示词。
- **三种放权梯度，随时拿捏控制权**：

| 治理模式     | 适用节奏                                                           |
| :----------- | :----------------------------------------------------------------- |
| **审批先行** | 所有关键配置变更与敏感动作先入待办队列，经你确认后才执行           |
| **平衡自治** | 日常协同与记忆整理自主运转，全程留痕且支持一键回滚；高危动作需拍板 |
| **全权信任** | 充分放权高效推进，同时由预算硬上限与权限隔离守住安全底线           |

---

### 03 · 用确定性机制代替盲信：零 Token 监管、SOP 产线与原文溯源

> 大模型的强项是推理与创造，不该浪费在“盯着别人干活”和“肉眼核对数字”上。Pelago 将「思考」交给 AI，将「监管、流转与核验」交给确定性规则。

<p align="center">
  <img src="docs/assets/readme/pelago-supervision.jpg" alt="零 Token 确定性监管 — 自动收割、故障冒泡、批量汇总与超时看门狗" width="100%" />
</p>

- **派出去的活，绝不石沉大海（零 Token 监管）**：
  - **忘汇报自动收割**：下级干完活忘了提交正式汇报，回合结束自动提取成果通知直属上级；
  - **故障即时冒泡**：任务失败、异常中断或成员暂停，第一时间向上升级给最近活跃的主管；
  - **批量汇总屏障与熔断**：同时派发多项并行任务时静默暂存中间结果，全部完成后一次汇总汇报；启用 `fail_fast_cancel` 策略后，任一子任务失败、阻塞升级或超时停滞立即熔断取消同批其余活跃子任务并中断其运行回合，避免无效烧 Token；
  - **规则看门狗**：纯代码监控超时停滞并智能豁免正在等下级的主管，监管本身不消耗额外 Token。
- **把成熟协作固化为 SOP 产线**：将多员工协作编排为「顺序交接」「并行协作」「0-Token 条件分支」「可复用子产线」与「制作 → 检查 → 返工」循环，内置 7 套开箱蓝图（含一键可暴露的跨团队 A2A 只读技能），支持运行时入参弹窗（含本地文件选择）、失败/取消断点续跑、步骤级 Token 明细与 `.md`/`.json` 报告导出、输出动作（简报卡片 / 记忆 / IM 通知 / 工作区文件写入）以及零空闲 Cron 定时运转（支持可选 `catchUpWindowMinutes` 休眠唤醒与重启单次补跑并持久化防重）。每个交接节点都可以配置确定性的质量门控（原文核验、条件判断、本地检查或人工签核）——不合格的草稿会带着具体问题自动退回上一步重做，你只需验收通过门控的成品。
- **让每一条重要结论有据可查（原文溯源）**：面对文本、代码、文本型 PDF 研报、全套 Office 文档（纯 TypeScript 解析 `.docx` 段落/表格、`.xlsx` 多工作表及日期解码、`.pptx` 幻灯片，零外部依赖）以及 CSV / TSV 数据表，系统自动将 AI 提取的结论与原始文件建立确定性对应，拦截被篡改的数字、正负号或单位。在简报卡片、共享记忆、产线轨迹或内置工具卡片中点开核验标记，即可展开原文高亮与内置只读 Office 富视图逐条复核，并一键定位至原始文件对应行、PDF 页码、幻灯片或工作表行列坐标。

<p align="center">
  <img src="docs/assets/readme/pelago-ui-sop-pipeline.png" alt="Pelago SOP 产线与自动返工循环" width="100%" />
  <br />
  <sub><strong>SOP 产线与质量门控</strong>：未通过核验的草稿被确定性门控自动拦截并附带问题退回返工，修正通过后自动交付</sub>
</p>

<p align="center">
  <img src="docs/assets/readme/pelago-ui-evidence.png" alt="Pelago 原文溯源高亮抽屉" width="100%" />
  <br />
  <sub><strong>原文溯源与幻觉拦截</strong>：逐条对照原始文档高亮核验，篡改数字直接标红拦截，支持一键跳入编辑器定位</sub>
</p>

---

### 04 · 模型是员工的工具，而不是把对话切碎的墙

> 员工的身份、记忆与职责应当是持久的；底层大模型只是随时可换的趁手武器。

<p align="center">
  <img src="docs/assets/readme/pelago-model-employee.jpg" alt="人模解耦 — 持久员工身份、按任务分级选模与自动容灾切换" width="100%" />
</p>

- **人模解耦与按需选模**：同一个员工的记忆与上下文保持连续（内置 Pelago Direct 基于会话日志直接回放并支持 0-Token 自动压缩，跨引擎或切换供应商通过 3 级摘要交接衔接上下文），底层模型则按任务轻重随时切换——起草日常汇报用轻量档，攻克复杂难题切前沿档；配置路由组或多 Key 后遇到限流或 5xx 异常自动平滑切换备用来源，且对零工具调用的 Owner 回合可自动安全重试一次（带非折叠状态提示，绝不重复触发副作用），告别“换模型就失忆”。
- **开放接入与密钥自主**：不绑死任何单一厂商或重型外部外壳。内置零外部依赖的 **Pelago Direct** 引擎支持多模态图片附件、原生宿主机与 Bot 私有 MCP 工具（支持在设置中独立开关及对话内 `/mcp` 实时状态/重连托盘），在首次向导或设置中填入自有 API Key 或连接本地 Ollama 即可开箱工作，同时也兼容接入你已有的各类本地 Agent CLI 引擎。
- **先在沙箱实测，再一键降本**：按公司、部门子树与员工三层设立成本账本与聚合预算护栏（只紧不松，硬上限覆盖 Pelago Direct、SOP 产线及经由 模型路由中心网关路由的外部 CLI 请求）；打算把某条日常产线（`direct_http` / `verified_artifact` 步骤）换成更便宜或本地模型之前，可先在零副作用的隔离沙箱里用真实历史任务重放对比，确认真实 Token 省钱比例与质量稳定后再一键应用回原产线。

<p align="center">
  <img src="docs/assets/readme/pelago-ui-model-swap-eval.png" alt="Pelago 沙箱换模评估对比" width="100%" />
  <br />
  <sub><strong>沙箱换模评估</strong>：用真实历史任务验证候选模型的降本幅度与质量稳定性，不污染生产数据</sub>
</p>

---

### 05 · 本地优先，异步在场

> 数据与规则留在自己电脑里，指挥权随时装在口袋里。

- **本地优先与安全边界**：对话、共享记忆、成本账本与密钥全部留在你的本地设备，默认不依赖云端中转；敏感凭据由系统钥匙串加密保护，文件读写与命令执行严格约束在工作区与员工沙箱边界内。
- **官方协议远程指挥（飞书 / Telegram）**：无需公网服务器、域名或第三方中转，桌面运行期间通过飞书长连接或 Telegram 轮询直连本机；离开电脑时依然能在手机上按自定义时间接收每日 0-Token 运营晨报（或随时发 `/briefing` / 一键测试推送）、用 `/pipeline run <id> key=value` 远程带参启动 SOP 产线、向员工派活，并远程处理治理提案、SOP 门控与工具调用三类审批。
- **零信任跨团队互联（A2A v0.2.5）**：按需开启默认关闭的本地 A2A HTTP/SSE 服务端与防 SSRF 出站客户端（支持本机/局域网监听，跨公网互联时通过你自己的反向代理或 Tailscale 配置 `publicBaseUrl`），将只读 `direct_http` SOP 暴露为标准 Agent Card 并按技能白名单与额度签发最小权限 Bearer 令牌，调用外部团队 Agent 时可用本地 0-Token 原文溯源门控验收远程产出。

---

<br />

## 界面一览

> 支持浅色 / 暗色主题与简体中文、繁體中文、English 三语切换。

<table>
  <tr>
    <td width="50%">
      <img src="docs/assets/readme/pelago-ui-briefing.png" alt="Pelago 简报指挥台" width="100%" />
      <br />
      <sub><strong>简报指挥台</strong>：运营晨报、实时交互卡片、直连幕僚长与组织脉搏</sub>
    </td>
    <td width="50%">
      <img src="docs/assets/readme/pelago-ui-org.png" alt="Pelago 组织架构与成本侧栏" width="100%" />
      <br />
      <sub><strong>组织架构与成本治理</strong>：金字塔汇报线、部门编组与多模型成本视图</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/assets/readme/pelago-ui-shared-brain.png" alt="Pelago 共享大脑知识库" width="100%" />
      <br />
      <sub><strong>共享大脑</strong>：全局规范、团队记忆、继承覆盖率与分级路由策略</sub>
    </td>
    <td width="50%">
      <img src="docs/assets/readme/pelago-ui-dark-briefing.png" alt="Pelago 暗色主题" width="100%" />
      <br />
      <sub><strong>暗色主题</strong>：高对比度深岩灰界面与快捷筛选</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/assets/readme/pelago-architecture.jpg" alt="Pelago 整体概念架构" width="100%" />
  <br />
  <sub><strong>概念分层</strong>：上层是组织协作与工程编码双工作台，中层是人模解耦的员工运行时，底层由确定性监管、质量门控、原文溯源、共享大脑与成本账本协同支撑</sub>
</p>

---

<br />

## 快速开始

### Windows 安装包

1. 前往 [**GitHub Releases**](https://github.com/UCAS-ZTC/Pelago/releases/latest) 下载最新的 Windows 安装包并安装启动。
2. 后续可在应用内 **「设置 → 通用」** 检测并原位升级，本地配置、密钥与记忆自动保留。

### 从源码运行（Windows / macOS / Linux）

> 需要 **Node.js `24`**（`engines.node: "24"`）与 `pnpm`（可通过 `corepack enable` 启用）。因项目使用自定义补丁的 `node-pty` 及本机插件，首次源码编译需要本机 C++ 构建工具链（Windows 需 Visual Studio C++ Build Tools 与 Python 3；macOS 需 Xcode Command Line Tools；Linux 需 `build-essential` 与 Python 3）。

```bash
git clone https://github.com/UCAS-ZTC/Pelago.git
cd Pelago
pnpm install
pnpm run build:cli   # 可选：若需在开发态终端内运行 pelago CLI
pnpm dev
```

### 首次启动建议

1. **接入你的模型**：在设置中填入任意兼容 API Key 或连接本地 Ollama，零外部依赖即可启用内置智能体。
2. **选定起步方式**：在公司模式套用一套团队蓝图快速组建 AI 组织，或直接切入工程模式打开本地项目开始写代码。
3. **跑通第一条闭环**：在「自动化」部署一条带质量门控的 SOP 产线，或按需连接飞书 / Telegram 体验异步远程协同。

---

<br />

## 路线图

Pelago 目前处于早期开源与持续演进阶段，完整版本发布记录请查看 [**GitHub Releases**](https://github.com/UCAS-ZTC/Pelago/releases)。接下来的演进重点包括：

- [x] **跨团队标准互联**：内置默认关闭的 A2A v0.2.5 Agent Card、本地 HTTP/SSE 服务、防 SSRF 客户端与支持本地 0-Token 核验的远程协作步骤（`v0.1.8`）
- [x] **原生 MCP 与多格式 0-Token 溯源**：Pelago Direct 原生主机 MCP 桥接、本地 PDF / CSV / TSV 原文溯源对齐与 `.pelago-pipeline.json` 单蓝图安全分享（`v0.1.9`）
- [x] **全量 CI / 离线门禁与体验闭环**：默认免账号离线优先运行、Pelago Direct 多模态图片与 0-Token 压缩、三层聚合预算与模型路由中心网关硬拦截、SOP 运行入参/可视化 Sink 编排、PDF 页码定位与 IM 每日定时晨报（`v0.1.10` – `v0.1.11`）
- [x] **Office 原文溯源与无人值守可靠性升级**：零依赖纯 TypeScript `.docx` / `.xlsx` 0-Token 溯源、批次熔断取消（`fail_fast_cancel`）与派发面板、SOP Cron 休眠唤醒补跑、限流零工具安全自动重试、Pelago Direct MCP 设置开关 / `/mcp` 实时托盘 / Bot 私有工具及双模式草稿保留（`v0.1.12`）
- [x] **内置 Office 富视图、SOP 断点续跑与宣传 100% 闭环**：内置 `.xlsx`/`.csv`/`.tsv` 表格网格、`.docx` 阅读器与 `.pptx` 幻灯片只读视图、Excel 日期解码与纯 TS `.pptx` 0-Token 溯源；SOP 失败断点续跑、`write_file` 输出 Sink 与 `.md`/`.json` 导出；审批模式共享记忆提案队列、专题知识 CRUD、`.pelago.json` v2 无密钥完整迁移、IM `/pipeline run` 传参与晨报自定义、动态远程更新日志与工程编辑器跨模式 CSS 保活（`v0.1.13`）
- [x] **模型路由中心优先、外部 IDE 按需开启与品牌彻底净化**：10+ 外部 IDE/CLI 引擎默认隐藏并支持在「设置 → 智能体」按需逐项开启；对话选模弹窗默认置顶「我的模型与路由组」，左侧栏与设置页升格「模型与路由」一级入口；新增多密钥批量掩码导入、一键连通性延迟测活与全局默认模型/路由组绑定；全面净化全语种界面与 Windows 桌面快捷方式悬停提示，隔离工程模式右侧 AI 助手会话，补齐共享记忆无损一键回滚与 `.pelago.json` v2 员工 `SOUL.md` 导出（`v0.1.14`）
- [x] **部门内直建员工与智能章程、40 模板日常扩充与本机加密凭据档案库**：任意部门卡片/检查器/侧边栏支持一键原地「新建员工」并原子绑定汇报线与频道，留空章程自动填充三语原型默认规则并支持后台 AI 细化（不覆盖手写）；新增 20 个零外部 SaaS 依赖的日常与增长运营模板（私人秘书、小红书/X/多端运营、AI 福利猎手、去 AI 味文案、视觉提示词、论文精读、本机只读先行巡检等）且新建语言 100% 跟随当前 Pelago 界面；共享大脑新增最高安全标准的本机 OS 加密「凭据档案」（独立密文、严禁支付卡与助记词、对 AI 零明文仅按授权暴露元信息、15 秒限时查看与 30 秒防历史清空复制），并于 `v0.1.16` 紧急修复全界面中文词典静默失效与部门新建员工崩溃/错误边界卡死缺陷（`v0.1.15` – `v0.1.16`）
- [x] **全面独立化重构、全功能闭环打磨与系统级品牌净化**：彻底清除旧云端死入口（6 处产物页切换 Pelago 本地可信产物库、手机端聚焦飞书/Telegram 与局域网直连、隐藏失效云分享/连接器/遥测开关）；`Pelago Direct` 置顶默认引擎并解锁全部受控治理 CLI，修复群聊中文 `@提及` 与 12 家外部 IDE 严格零偷跑；全面闭环公司/工程双模式 P1 体验（蓝图初始员工、简报 5 路收件箱、`bot.create` 安全回滚、快照负责人与自治权限确认、工程模式 Checks/快捷键/快搜与新建代码文件、SOP 记忆选择器、本地 MCP 校验、474 套繁中模板与 38 条单测清零）；全链路净化提示词、OAuth、移动端与 Windows `Pelago` 身份/`pelago://` 双协议/原生 `pelago.exe` 并保持老用户无损升级（`v0.1.17`）
- [x] **核心能力真闭环、假/死入口清零与 UI 深度去 Orca 化**：`设置 → 命令行` 与 CLI 帮助切换为 `pelago`（内置加固 `bin/pelago.cmd`）并清理鲸鱼图标、幽灵搜索与残余 Orca 文案；`Pelago Direct` 全面打通共享/自有/项目技能只读白名单（防软链与 Windows 8.3 绕过）、基于会话归属校验的 PDF/Office/CSV/TXT 附件读取、常规对话模型层级硬管控、部门预算联算、主动巡检、本地零 Token `/help` 与 IM 附件友好提示；封堵 4 处 `Plugins` 漏网入口、补齐本地产物手工提取/核验、独立版手机页聚焦飞书/Telegram 实时状态、账户/统计/代理/会话历史全面对齐默认模式（统计直连真实 FinOps 账本），并修复 SOP 模板、PowerShell Webhook、Linear 空白页、技能页与工程 IDE 防误删体验（`v0.1.18`）
- [x] **真伪审计全量整改、安全加固与默认零 CLI 能力补齐**：完成 `v0.1.18` 多 Agent 真伪审计全部 34 项整改并清零 3 轮独立交叉审核的 P0/P1 问题——员工 CLI 改用隔离目录会话级令牌杜绝冒充 Owner、`bot.create` 治理与模型策略闭环、`bots.delete`/跨员工记忆越权封堵；SOP 并行分支输出与证据挂载、循环反馈重跑、`retryable`/`timeoutMs`、Webhook 触发产线权界与沙箱换模评估（语义评分、零生产副作用、原子子产线应用）真闭环；原文溯源拦截量级/币种/否定/会计负数篡改；`Pelago Direct` 恢复跨商 429 容灾与后台经济路由、支持 `HTTPS_PROXY`、文本 AI 与头像生成接入模型路由中心、会话启动注入共享专题知识；FinOps 配额单位/供应商定价/在途预扣与按模型统计真实生效；工程模式预览/批注/搜索/底栏修复、6 项外置代理后台服务与 AI Vault 严守按需开启、会话历史可检索 Direct 对话、`pelago://pair` 端到端可用，简繁中文 28,009 条词条全覆盖（`v0.1.19`）
- [x] **用户视角全链路深度修复、代理与溯源加固及工程模式全面打磨**：基于 7 路专项用户视角真伪审计与 2 路独立交叉审核，闭环修复全部非移动端缺陷——打通 `Pelago Direct` 本机工作区外 PDF/Office/CSV 安全只读附件、中文委派/汇报自动放行与 `.cmd` 注入封堵、429 跨商容灾、推理切模清 `effort` 与每轮共享大脑刷新；模型路由中心 / IM 桥 / A2A / `scrcpy` 全面接入系统代理，FinOps 补齐流式中断落账、Model Hub 覆盖与 `cacheReadTokens`；`bot-cli` 真正 fail-closed 并封堵跨 Bot 越权与群聊互 `@` 死循环，补齐无损回滚与 `.pelago.json` v2 迁移；修复 SOP 并行 `{{prev.*}}`、档位路由、断点续跑、事件规则 Shell 沙箱、打包版 PDF CMap 与双向单位/负货币/Excel 百分比溯源；工程模式补齐 Zen 连续性、`Ctrl+\`` 终端快捷键、Vault 侧栏唤出与零 CLI 堵漏；IM 桥持久化审批与晨报退避重试、A2A 读写限流分离与 SSE 优先、共享技能新建/编辑与全仓 25,576 条前端词条简繁中文 100% 覆盖（`v0.1.20`）
- [x] **三轮全实机黑盒深测与 100+ 项体验缺陷收尾闭环**：通过隔离态编译版 Electron 与实机 CLI 三轮深度黑盒测试，根除主进程打包态 `pelagoOrgHooks` TDZ 崩溃与本地定价网关绕过 SOP `maxTotalCostUsd` 成本上限熔断的 P0 故障，恢复换模对比真实 FinOps 降本与溯源提取实测 Token 落账；Monaco 编辑器原生解码 GB18030/GBK/UTF-16 告别乱码，轨迹/蓝图导出防竞态并保留中文文件名；一键公司蓝图补齐角色绑定与事业部子树同步频道，已升级/失败委派补全处置按钮且消除 21rem 侧栏裁切，作战室「产物」抽屉真实展示核验产物，外部 A2A 对端支持裸域名自动补全 `/.well-known/agent-card.json`；工程模式首轮后持续保留 `Agent/Plan/Ask` 切换、全局 Radix Dialog/Sheet 退出态强制不吞点击、修复 `960x700` 窄屏挤压与 Windows 路径重复标签页；打通本机主人 CLI 鉴权、`pelago bot tools host-mcp`、多格式 `ModelSpec` 互通与非零退出码契约（`v0.1.21`）
- [x] **五轮真实大模型全链路极限压测与 8 项实战缺陷加固**：在隔离态编译版 Electron 中连续完成五轮真实大模型全链路压测（零 Token 确定性监管全闭环、分支/子流/整机冷重启人工签核/断点续跑、真实二进制 DOCX/XLSX/PPTX 溯源、跨商 429 容灾、本地 Stdio MCP 实调、多模态视觉、A2A v0.2.5 前沿技能与 `.pelago.json` v2 零密钥跨沙箱迁移）；打通公司 AI 员工只读访问已注册项目/目录工作区并严守 `.env`/密钥与跨员工隔离、`pelago repo list` 完整展示目录工作区、`syncModels` 保留既有启用模型与首选顺位；统一 SOP `gate`/`branch`/`loop` 的 `json_path` 路径对称求值，修复公司级 `externalMaxTier = 'frontier'` 被默认底座静默压回 `balanced` 导致前沿 A2A 受阻的缺陷，消除预算前置拦截写入幽灵 FinOps 调用的账本污染；组织治理栏 0 提案折叠并将委派置顶于审计流之上，部门同步频道保留跨部门特邀协作成员并标注「特邀协作」徽章，全链路三语本地化监管与产线系统告警（`v0.1.22`）
- [x] **全桌面端自适应布局、Nebula 主题对比度、IME/快捷键、规模化与防丢稿加固**：基于 5 路自适应重构、5 路盲区调研与 3 路独立代码审查（365 个桌面文件、29 项审查缺陷清零），全面解除设置页 `784px` 窄栏锁死并迁移至 `@container`/`auto-fit` 网格，部门记忆内联展示 `MEMORY.md` 并修复异常 `..` 项目标签，悬浮胶囊实时避让侧栏折叠与设置页并统一三态；修复禅专注模式窗口按钮遮挡/拖动区、窄屏抽屉避让防误关与 `RightSidebar` 保留宽；抬升 Nebula Aura 浅/深色下沉弹窗并达标 AA 对比度与材质蒙层；补齐中文 IME、行内 `Esc` 作用域、快捷键隔离与无死锁流式划词；全量汉化 7 套 SOP 蓝图、清除硬编码 `Orca` 报错并修复丢失变量的中文事件预设；上线 500 模型/记忆分页与可搜索选择器、30+ 员工侧栏搜索与折叠、`SOUL.md`/SOP 防丢稿、实时跨视图同步及工作状态持久化（`v0.1.23`）
- [x] **桌面端 Executive Atelier 视觉重塑、侧栏一体状态卡与全画幅自适应工作台**：默认公司模式将模型路由、员工脉搏与模式切换整合入左侧栏底部一体状态卡，彻底消除 1920px 底部空条并为舞台净增 `+42px` 高度（侧栏折叠自动回退悬浮胶囊、经典 24px 底栏完整保留）；简报空态重塑为上下满幅启动工作台（96%×97% 填充），SOP 产线升级为对称 4×2 蓝图+自定义编排网格与全高轨迹栏，事件联动新增 4 个一键预填规则模板与全高实时事件流；共享大脑 6 子页去框中框统一右侧检查器、组织架构层级与深色分段标签对比度全面打磨（`v0.1.24`）
- [x] **Windows 安装界面与异常恢复**　手动安装显示帆船动画、实际阶段和耗时，静默更新保持安静。修复定时重复补跑、历史审批结果矛盾及部分 A2A 重复提交，保护全局记忆输入与公司宪章草稿。详见 [v0.1.25 发布说明](docs/releases/v0.1.25.md)。
- [x] **公司模式五大真协同闭环、内置 Nebula Aura 默认主题与快捷工作区中心**　打通部门共享交付区与跨员工可信证据核验、作战室自动收口与部门记忆在线编辑、隔离分支真实代码交付与工程模式员工绑定、原生协同工具直达简报与“问总助”一键直发、以及注入员工灵魂与工作区绑定的 SOP 产线与桌面 `/pipeline` 指令；内置 Nebula Aura Light/Violet 为默认浅/深主题并重塑本地/远端工作区入口，完成全阶段三路独立代码审核加固。详见 [v0.1.26 发布说明](docs/releases/v0.1.26.md)。
- [x] **公司模式第二阶段全部闭环：场景自动分层、真回滚治理、实战记忆沉淀与可信事件熔断**　上线一键蓝图即战力与每日/每周 AI 经营简报、按任务场景自动经济/均衡/前沿分层选模与四维透明账本、执行层 A/B/C 真治理档位与真实文件/隔离分支一键回滚、以及实战记忆自动沉淀队列、可信本地事件显式授信、跨重启持久化防重与异步产线连续失败自动熔断，并通过全阶段三路独立代码审核与真实大模型双主题验收。详见 [v0.1.27 发布说明](docs/releases/v0.1.27.md)。
- [x] **公司模式第三阶段全部闭环：受控联网调研、凭据零明文代理与 IM 双向办公指挥桥**　为内置员工标配零外挂受控联网检索、网页正文提取与网页快照证据溯源；将加密凭据档案库升级为本机零明文受控执行代理与本机托管 MCP 引用注入（六重编码回显脱敏、权限撤销即时生效与模式 C 审批）；补齐飞书 / Telegram 双向办公文档与图片附件收发、本地 SQLite 跨重启持久化、长任务进度播报、手机端多选/自由文本问答与流水线门禁附意见闭环及本地化 AI 晨报，并通过全阶段三路独立对抗式代码审核与真实大模型双主题验收。详见 [v0.1.28 发布说明](docs/releases/v0.1.28.md)。
- [x] **第一波架构补全全部闭环（R1-1 ～ R1-4）：可信内核与真正自主运转**　升级研究级多源联网搜索（Brave/Tavily/Exa/Serper/博查/SearXNG）、三通道网页读取与网页快照真实原文核验；补齐纯图扫描 PDF 视觉识图兜底与长文档目录索引；上线纯桌面原生定时经营简报、白日空闲自适应补跑实战记忆与公司蓝图一键启活；落地中英文分层路由与默认失败自动升档、单模型诚实省钱账本、文件回滚冲突先备份再强制恢复与终端文件变动清单、以及事件规则实时工具授信预警与一键修复，全四项里程碑均通过双轨独立审核与真实大模型双主题实机验收。详见 [v0.1.29 发布说明](docs/releases/v0.1.29.md)。
- [x] **第二波架构补全全部闭环（R2-1 ～ R2-3）：真实办公自动化与 IM 企业级闭环**　将加密凭据代理升级至 OAuth 2.0 轮换、双秘密、文件上传下载、白名单重定向、GraphQL 与一键测活；为内置员工打造独立隔离的“受控内置浏览器”（穿透 Shadow DOM、同源 iframe、富文本与新标签页跟随，支持对话内一键接管登录与模式 C 审批审计）；深度加固飞书/Telegram 协议并上线在线权限一键自检、压缩 Office/PDF/图片真解压跨标签密文查杀与审计留痕、以及手机私聊语音远程派单全闭环，并纳入 12 项前序深度加固，全程通过双轨独立审核与真实大模型双主题实机验收。详见 [v0.1.30 发布说明](docs/releases/v0.1.30.md)。
- [x] **第三波全量闭环（R3-1 ～ R3-4）与第四波首项（R4-1）Cursor 级本地/远程 IDE 重构**　打通原生代码派工、多级交付自动上浮首页简报与本地分支一键合并；升级作战室多轮澄清协作、平级自然接力与无损跨区汇总；重塑 7 套实战 SOP 蓝图（跨语言自动识测、非 Git 文件夹隔离快照与强制回滚、原生跨团队 A2A 分级授权与可检视审批）；落地本机 Ollama 原生扩窗、8K 人格记忆保护、精简工具按需持久展开与长上下文两阶段压缩自愈；并按深度调研蓝图重塑工程模式为真 Cursor 级纯净四区工作台（空态欢迎中枢、一步直开目录、非 Git 快照源码控制、远程 SSH/WSL 2 直连「模型路由中心」BYOK、居中活命令中心、分层面包屑、左右双分屏、内置网页预览、单层终端底栏、多线程 AI 编程助手与行内红绿 AI 改写），全程通过多轮独立代码审核与真实大模型 Nebula Aura 双主题对比验收。详见 [v0.1.31 发布说明](docs/releases/v0.1.31.md)。
- [ ] **全平台安装包**：后续按需补充 macOS 与 Linux 预构建安装包及自动更新体验
- [ ] **开放生态**：支持社区分享 SOP 产线蓝图、团队模板与桌面扩展

---

## Star History

<a href="https://www.star-history.com/#UCAS-ZTC/Pelago&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=UCAS-ZTC/Pelago&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=UCAS-ZTC/Pelago&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=UCAS-ZTC/Pelago&type=Date" width="100%" />
  </picture>
</a>

---

## 参与共建与开源协议

- 欢迎通过 [**GitHub Issues**](https://github.com/UCAS-ZTC/Pelago/issues) 反馈使用体验、提出想法或提交 Pull Request。
- 本项目基于开源项目 [**Orca**](https://github.com/stablyai/orca)（`v1.4.290`）构建与演进，遵循 [**MIT License**](LICENSE) 开源。
