<p align="center">
  <img src="docs/assets/readme/pelago-hero-banner.jpg" alt="Pelago — The AI Company OS & 4-Pane Coding IDE" width="100%" />
</p>

<div align="center">
  <h1>Pelago</h1>
  <p><strong>一个人，活成一支 AI 梦之队。</strong></p>
  <p><strong>写代码时是专注的 4 栏 AI 编程 IDE · 管业务时是一条会自我纠错的 AI 生产线</strong></p>
  <p><em>Stop babysitting 12 disconnected AI chat tabs. Wire your AI employees into self-correcting SOP pipelines where every hallucinated number is caught by a 0-token gate and bounced back before it ever reaches you — then switch into a 4-pane Coding IDE without dropping a single running terminal.</em></p>

  <p>
    <a href="https://github.com/UCAS-ZTC/Pelago/releases/latest">
      <img src="https://img.shields.io/badge/Download-v0.1.7-0b766c?style=for-the-badge" alt="Download Pelago v0.1.7" />
    </a>
    <img src="https://img.shields.io/badge/SOP_Pipelines-0--Token_Quality_Gates-b45309?style=for-the-badge" alt="SOP Pipelines with 0-Token Quality Gates" />
    <img src="https://img.shields.io/badge/0_Cloud_Lock--in-BYOK_24_Engines-1e293b?style=for-the-badge" alt="BYOK 24 Engines" />
    <img src="https://img.shields.io/badge/Anti--Hallucination-UTF--16_Source_Grounding-7c3aed?style=for-the-badge" alt="Anti-Hallucination Source Grounding" />
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-475569?style=for-the-badge" alt="MIT License" />
    </a>
    <img src="https://img.shields.io/badge/Windows%20%7C%20macOS%20%7C%20Linux-0f172a?style=for-the-badge" alt="Cross-platform" />
  </p>

  <p>
    <a href="https://github.com/UCAS-ZTC/Pelago/releases/latest"><strong>立即下载 Windows 安装包 (v0.1.7)</strong></a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#sop-pipelines">SOP 产线 v0.1.7</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#source-grounding">反幻觉溯源</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#dual-mode-ide">双模式 4 栏 IDE</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#im-remote-bridge">飞书/TG 远程指挥</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#model-fabric-v2">自带密钥 &amp; 4×4 互转</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#实机界面一览">实机界面</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#3-分钟上手">3 分钟上手</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#路线图roadmap">路线图</a>
  </p>
</div>

<br />

## 为什么大家都在告别「多开聊天框」，转向 Pelago？

当你只有 **1 个 AI**，聊天框够用；当你有 **10 个 AI 同时写代码、盯数据、做运营、跑研究**，传统工具会瞬间崩盘：

- **AI 经常一本正经胡说八道**：把财报里的 `18.5%` 幻觉成 `81.5%`、把亏损 `-18.5 亿` 写成盈利 `18.5 亿`，你根本不知道哪句话有出处、哪句话是编的。
- **写代码与管团队两头割裂**：想专心改代码被满屏 Bot 头像打断；切去管运营又把跑了一半的终端构建和源码标签全切丢了。
- **被厂商锁死，换模型就失忆**：写个周报也在被迫烧最贵的旗舰模型，换个 API 就上下文归零；想填自己的中转 URL 和 Key 还得套一堆重型外壳。
- **干完活悄无声息，人肉当保姆**：下级 Agent 停了、报错了、卡死了，你不逐个翻窗口就完全不知道；离开电脑更是彻底失联。
- **多人协作全靠手动传话**：研究员写完要你复制给审查员，审查不过又要你手动打回；一条「调研 → 核验 → 发布」流程你要盯完全程。

**Pelago** 用一套**纯本地、零云端绑定、开源跨平台**桌面操作系统一次性把这些问题全部终结：

| 对比维度              | 普通多开 AI 聊天框 | 常见 AI 编程 IDE | **Pelago（AI 公司 OS + 4 栏工程 IDE）**                                                                                                 |
| :-------------------- | :----------------: | :--------------: | :-------------------------------------------------------------------------------------------------------------------------------------- |
| **写代码专属体验**    |  ❌ 无编辑器/终端  |  ✅ 单项目编码   | **✅ 专属 4 栏编码 IDE**（文件树 + 多标签 Monaco + 常驻终端 + 右栏 AI Agent），切回公司模式**终端与任务 100% 不中断**                   |
| **多员工 SOP 产线**    |   ❌ 全靠手动传话   | ❌ 单 Agent 单任务 | **✅ 声明式 SOP 产线 (`v0.1.7`)**：顺序 / 并行 / Maker-Checker 返工循环 + **0-Token 质量门控自动打回幻觉** + 一键换模沙箱省钱评估 |
| **防幻觉原文溯源**    | ❌ 盲信大模型输出  | ❌ 仅代码行引用  | **✅ 纯 TS 字符级溯源引擎 (`v0.1.6`)**：UTF-16 偏移 + 数值完整性守门（拒收篡改数字/正负号/单位）+ **一键跳进编辑器高亮原行**            |
| **多 Agent 协作治理** |    ❌ 平铺堆叠     | ❌ 缺少组织层级  | **✅ 可视化金字塔公司架构** + 总裁助理 + 部门频道 + 共享大脑 + **零 Token 自动收割/故障冒泡/批量汇总**                                  |
| **模型与密钥自由**    |    ⚠️ 绑死单家     |   ⚠️ 订阅受限    | **✅ 24 种引擎原地无损切换** + 零 CLI 内置 **Pelago Direct** + **Model Fabric v2**（自带 URL/Key、4×4 协议互转、`Cheapest` 最省路由组） |
| **手机远程掌控**      |  ❌ 离开电脑失联   |  ❌ 无移动审批   | **✅ 零公网 IP 飞书 / Telegram 官方双向指挥桥**：手机私聊派活、收 0-Token 晨报、实时审批工具权限与公司提案                              |
| **轻量与隐私边界**    |    ⚠️ 依赖云端     | ⚠️ 常驻重型后台  | **✅ 减重 183 MB · 开机 0 常驻守护进程 · 默认 0 云端外连** · 系统钥匙串静态加密 · 全数据留在本地                                        |

---

<br />

<a id="sop-pipelines"></a>

## 🏭 00 · 让 AI 员工自己把关质量：SOP 产线 + 0-Token 质量门控（`v0.1.7` 全新上线）

> **幻觉数字在 60ms 内被拦下、自动打回、一轮返工即修正 —— 你只看最终结果。门控本身不烧一分钱 Token。**

<p align="center">
  <img src="docs/assets/readme/pelago-ui-sop-pipeline.png" alt="Pelago SOP 产线 — Maker-Checker 返工循环、第 1 轮 0-Token 门控拦截数字幻觉、第 2 轮 4/4 原文核验通过" width="100%" />
  <br />
  <sub><strong>实时运行轨迹</strong>：第 1 轮研究员把 <code>18.5%</code> 写成 <code>81.5%</code> → 0-Token 原文溯源门控 60ms 拦截并自动注入返工反馈 → 第 2 轮 4/4 精确核验放行 → 自动发布带溯源徽章的简报卡片</sub>
</p>

- **像搭乐高一样编排多员工流水线**：`顺序交接`、`并行扇出`（多名员工同时开工，0-Token 汇合）与 `Maker-Checker 返工循环`（做完→检查→不过就重做，最多 N 轮）自由组合；内置 **4 套一键蓝图**（深度调研与可信简报 / 编码并行评审与自动修复 / 多源并行汇整写共享大脑 / 可信数据巡检与异常告警），自动匹配你公司里的员工角色，点一下就能跑。
- **4 类 0-Token 质量门控，不养监工 Bot**：
  - **原文溯源门**——溯源率不达标？把**具体哪句话没出处**自动喂回给员工重做；
  - **JSON 条件门**——`score >= 90` 才放行；
  - **本地 Shell 门**——测试不过不交付（参数环境变量绑定、目录严格限定在工作区）；
  - **人工签核门**——关键节点挂起等你拍板，**飞书 / Telegram 手机上一键批准**。
- **换便宜模型之前，先用真实任务跑一遍**：勾选 1–5 条历史运行，一键切到便宜档或本地 `ollama@qwen2.5:14b`，在**零副作用干跑沙箱**里重放（不写卡片、不动记忆、不发消息），直接给出 **省钱比例 / 溯源率变化 / 轨迹匹配度**。

<p align="center">
  <img src="docs/assets/readme/pelago-ui-model-swap-eval.png" alt="Pelago 一键换模轨迹评估 — FinOps 省钱 -88.6%、溯源率 +0.0%、轨迹匹配 96%" width="100%" />
  <br />
  <sub><strong>一键换模沙箱评估</strong>：同一条产线换成本地模型后 <strong>成本直降 88.6%</strong>，溯源率零损失、轨迹匹配 96%——换不换，数据说了算</sub>
</p>

- **全生态打通**：事件引擎 `run_pipeline` 动作（卡片按钮 / Webhook / 任意事件触发产线）、`bot pipeline` CLI、飞书/TG `/pipeline` 指令与完工推送、移动端只读、`.pelago.json` 整司快照迁移；状态落盘离主线程 SQLite，**宕机重启可断点续跑**，闲置时 0 后台进程。

详见 [v0.1.7 发布说明](docs/releases/v0.1.7.md)。

---

<br />

<a id="source-grounding"></a>

## 🔥 01 · 终结 AI 幻觉：字符级原文溯源引擎（`v0.1.6`）

> **让 AI 说的每一句话都有据可查，让编造的数字当场现形 —— 0 新增依赖、0 Python 运行时、全 24 种引擎通用。**

- **4 级瀑布式 `WordAligner` + 数值完整性守门（Numeric Integrity Gate）**：
  纯 TypeScript 原生面向中英文混排打造，精确保留原始 UTF-16 偏移与 Windows CRLF 行列号。当 AI 把 `18.5%` 幻觉成 `81.5%`、把 `-18.5 亿` 翻成 `+18.5 亿`、把 `亿元` 写成 `万元` 或篡改中文数字（`百分之十八 → 百分之八十`）时，**即使文字相似度高达 95%，数值守门也会当场拦下并标红为 `ungrounded`**。
- **双通路支持所有 24 种引擎（含 0-Token 确定性核验）**：
  既支持通过 Model Fabric 自动动态分块抽取长达 `512 KiB` 的文档，也内置 **0-Token 确定性核验（`bot artifact verify`）** —— 不额外烧一分钱 Token，即可给任何员工产出的结论盖上可信戳。
- **一张图点透原文，一键跳进工程 IDE 高亮原行**：
  - **简报实时卡片**：自动挂载可点击核验徽章（`已核验` / `部分核验` / `未落地`），右侧滑出原文高亮抽屉，支持 **片段视图 / 展开原文**、多处高亮步进（`< 1/3 >`）与源文件变更/缺失提醒。
  - **共享大脑 `MEMORY.md`**：新增 `全部 / 已溯源 / 未溯源` 筛选胶囊，每一条团队沉淀下来的黄金规则都能一键反查原始文档出处，并在编辑、遗忘、撤销时全生命周期自动同步。
  - **跨模式一键定位**：点击抽屉里的 **「在编辑器中定位」**，瞬间从公司模式切入工程模式 4 栏 IDE，在 Monaco 源码中直接高亮滚动到对应的精确行号！
  - **`Pelago Direct` 第 9 个内置工具 `extract_grounded`**：员工对话中直接调用沙箱化原文抽取工具，在聊天流里渲染结构化可信卡片；委派汇报支持 `bot report --artifacts` 自动聚合验证率。

详见 [v0.1.6 发布说明](docs/releases/v0.1.6.md)。

---

<br />

<a id="dual-mode-ide"></a>

## ⚡ 02 · 一体双魂：公司模式 ↔ 4 栏编码 IDE，切换零中断（`v0.1.5`）

> 写代码时给你极度克制专注的 4 栏 IDE；管业务时给你运筹帷幄的 AI 公司指挥台。**往返切换毫秒完成，跑着的构建终端、打开的代码标签、后台打工的 AI 员工 100% 不中断。**

- **4 栏编码 IDE 工程模式（零外侧 48px 竖条干扰）**：
  - `38px` 极简顶栏集成仓库 / Worktree / 文件夹一键切换、三栏布局开关 `[◧ | ⬓ | ◨]` 与实时 **`公司模式 ↗`** 脉搏胶囊。
  - 左 `252px` 资源管理器（`文件 | 搜索 | 源代码管理 | Worktree`）、中上独立多标签 Monaco 编辑器（预览标签、未保存关闭拦截、8 条文件/Diff 隔离路由）、中下 `236px` 常驻可最大化集成终端、右 `376px` 原生 AI 编程 Agent（常驻变更文件审查条 + 输入法安全圆角输入器）。
- **真·零中断后台连续性**：底部终端锚定恒定 React 槽位，往返切换保持**同一个 xterm DOM 实例与存活 PTY 进程**；`< 900px` 窄屏自动切换为无障碍模态抽屉。
- **满高齐平金字塔组织画布**：公司模式组织架构画布与右侧治理栏 `0px` 齐平，支持窗口级顺滑拖拽、0.35 大全景缩放与底部未编组响应式托盘。详见 [v0.1.5 发布说明](docs/releases/v0.1.5.md)。

---

<br />

<a id="模型是员工的工具不是墙"></a>

## 🧠 03 · 模型是员工的工具，不是把对话切碎的墙

> 员工的身份、记忆与人设是持久的；底层大模型只是随时可换的趁手武器。

<p align="center">
  <img src="docs/assets/readme/pelago-model-employee.jpg" alt="One Employee, Every Model — 24-provider lossless switching, autonomous tier routing, 3-tier handoff, and auto 429 failover" width="100%" />
</p>

<a id="pelago-direct"></a>
<a id="model-fabric-v2"></a>

- **零 CLI 开箱即用 · `Pelago Direct`（`v0.1.2`）**：无需安装任何外部 CLI，填入 API Key 或连上本地 Ollama / Magpie 即可对话、改代码、审 Diff、跑受沙箱保护的 9 大内置工具（含最新 `extract_grounded`），0 端口占用，崩溃后直接从日志无损恢复。
- **自带 URL/Key · `Model Fabric v2`（`v0.1.0` – `v0.1.1`）**：
  - 系统钥匙串静态加密多密钥池 + 14 套主流预设 + 本地只读 Magpie 一键探测；
  - 纯 TypeScript **4×4 全协议流式互转**（`Anthropic Messages ↔ OpenAI Chat ↔ OpenAI Responses ↔ Gemini`），任意 CLI 底座都能自由混搭四大官方协议；
  - 官方限流头解析、SQLite `5m / 1h` 提示词缓存亲和、`Order / Rotate / Smart / Pace` 多密钥调度，以及跨供应商 **`Cheapest` 最省成本路由组**（本地算 `$0`、计入热缓存折扣、首字节前自动故障转移）。
- **跨 24 种来源原地无损切换 + 自主分级选模**：起草周报自动用便宜档，啃硬核重构自动拉前沿档；支持并行隔离子任务、429 跨源故障转移，以及 **公司 → 部门 → 员工** 三层预算硬锁护栏。

---

<br />

<a id="像经营公司一样管理-ai"></a>
<a id="派出去的活绝不石沉大海"></a>

## 🏢 04 · 像经营一家真实公司一样管 AI，且派出去的活绝不石沉大海

<p align="center">
  <img src="docs/assets/readme/pelago-supervision.jpg" alt="Zero-Token Supervision — Auto-Harvest, Fail-Fast Bubble, batch_all Fan-In Barrier, and Code Watchdog" width="100%" />
</p>

- **30 秒搭出完整 AI 公司**：可视化金字塔组织画布（创始人 → 总裁助理 → 部门/专项小组 → 成员）、4 套可自定义企业称谓（务实大厂 / 现代企业 / 阿里经典 / 参谋幕僚）、3 套一键公司蓝图（一人自媒体 / 独立软件工作室 / 科研实验团队）及脱敏 `.pelago.json` 整司快照迁移。
- **零 Token 确定性监管引擎（不养监工 Bot）**：
  1. **忘汇报自动收割**：下级干完活忘了交报告？回合结束自动提取成果唤醒直属上级。
  2. **故障秒级冒泡**：下级报错、Worker 崩溃或被暂停，毫秒级上报最近活跃主管。
  3. **批量汇总屏障（`batch_all`）**：并行派发 N 个任务，中间完工零 Token 静默暂存，全齐后一次打包汇报；任一失败立即熔断。
  4. **纯代码超时看门狗**：智能豁免等待下级的主管，0 巡检 Token 消耗。
- **三种放权档位随时切换**：**平衡治理（默认，支持一键回滚审计）** / **全权信任** / **审批先行**。

---

<br />

<a id="im-remote-bridge"></a>
<a id="slim-and-fast"></a>

## 📱 05 · 手机躺床指挥 & 极速瘦身 183 MB

- **官方双向 IM 远程指挥桥（`v0.1.3`）**：纯 TypeScript 内置 **飞书 / Lark 官方长连接** 与 **Telegram 官方长轮询**（原生复用 Clash / v2rayN / Surge 系统代理），**零公网 IP、零域名、零第三方中转**。6 位随机一次性私聊配对，支持 7 条零 Token 指令（`/status /briefing /approvals /to /stop /model /help`）、自然语言派活与 **桌面 ↔ 手机实时双向审批**，配合事件引擎 `notify_im` 秒级推送告警。
- **极速瘦身 & 零闲置运行时（`v0.1.4`）**：包体直降 **`183 MB`**，主启动分块从 `556` 压缩至 **`25` 块（`-95.5%`）**；SQLite 写线程闲置 `60s` 自动回收，开机 **`0` 个常驻 PTY 守护进程**，默认 **`0` 云端外连请求**（云端兼容模式按需热切换）。
- **共享大脑 + 实时交互卡片 + 零 Token 晨报/周报**：宿主 MCP 与 Google 服务默认自动继承；6 类纯 SVG 可下钻交互图表、本地 `127.0.0.1` Webhook、零 Token 24h 晨报 / 7d 周报生成器、FinOps 降本 ROI 看板与中/繁/英三语完整界面。

---

<br />

<a id="实机界面一览"></a>

## 实机界面一览

> 以下截取自隔离沙盒中的 **Pelago 真实运行界面**（零假数据）。

<p align="center">
  <img src="docs/assets/readme/pelago-ui-briefing.png" alt="Pelago 简报页 — 零 Token 24h 晨报与 7d 周报卡片、已置顶/常规双分区与组织脉搏" width="100%" />
  <br />
  <sub><strong>简报指挥台（Pelago 象牙白）</strong>：零 Token 每日运营晨报与实时交互卡片、直连总裁助理输入框与实时组织脉搏</sub>
</p>

<table>
  <tr>
    <td width="50%">
      <img src="docs/assets/readme/pelago-ui-org.png" alt="Pelago 组织架构画布与右侧 FinOps 治理侧栏" width="100%" />
      <br />
      <sub><strong>组织架构 &amp; FinOps 治理侧栏</strong>：金字塔汇报线、蓝图一键 5 部门 + 起步员工、实测/估算成本分离</sub>
    </td>
    <td width="50%">
      <img src="docs/assets/readme/pelago-ui-shared-brain.png" alt="Pelago 共享大脑双栏知识库与默认继承覆盖率" width="100%" />
      <br />
      <sub><strong>共享大脑双栏知识库</strong>：顶栏 5 标签、全局记忆检索与原文溯源筛选、在岗员工继承覆盖率与三级模型路由</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/assets/readme/pelago-ui-automations.png" alt="Pelago 自动化可视化规则流卡片与本地 Webhook" width="100%" />
      <br />
      <sub><strong>事件联动可视化规则流</strong>：触发器 → 条件 → 动作流程卡片、免云端 <code>127.0.0.1</code> Webhook 与实时事件流</sub>
    </td>
    <td width="50%">
      <img src="docs/assets/readme/pelago-ui-dark-briefing.png" alt="Pelago 深岩灰暗色主题与顶栏筛选浮层" width="100%" />
      <br />
      <sub><strong>深岩灰暗色主题</strong>：顶栏 <code>Ctrl/⌘+F</code> 筛选浮层抬升层次与高对比度视觉层次</sub>
    </td>
  </tr>
</table>

---

<br />

## 系统架构全景

<p align="center">
  <img src="docs/assets/readme/pelago-architecture.jpg" alt="Pelago 5-Layer Architecture — Founder, Chief of Staff, Departments, Model-Agnostic Employee Runtime, and Foundation Pillars" width="100%" />
</p>

Pelago 采用清晰的五层解耦架构：上层是贴合人类直觉的 **公司治理与部门协作层**（及可一键切换的 **4 栏工程 IDE**），中层是跨 24 种模型来源（含零 CLI 内置 **Pelago Direct**）的 **模型无关员工运行时**，底层由 **字符级原文溯源引擎、零 Token 监管引擎、共享大脑、实时 SVG 卡片与 FinOps 成本账本** 五大确定性子系统协同支撑。

---

<br />

<a id="3-分钟上手"></a>

## 3 分钟上手

### Windows 直接安装（推荐）

1. 前往 [**GitHub Releases**](https://github.com/UCAS-ZTC/Pelago/releases/latest) 下载最新 `Pelago-0.1.7-windows-setup.exe`。
2. 双击安装启动 **Pelago v0.1.7**（原位覆盖升级，既有本地数据、工作区、加密密钥库与 AI 员工记忆自动保留）。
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

Pelago 采用双层版本体系（每 **10** 个小版本进位一次次版本号）。在完成公司 OS 底座（`v0.0.x`）与自有模型/IM 桥/极速瘦身/双模式 IDE（`v0.1.0` – `v0.1.5`）后，当前正沿 **Verified Agent Pipeline 融合路线** 向 `v0.2.0` 稳步演进：

- [x] **`v0.0.1` – `v0.0.9` — AI 公司 OS 底座**：层级组织与治理（Mode A/B/C）、零 Token 监管、金字塔画布、24 源模型无关员工、独立品牌视觉、Company Desk 浮岛工位、可视化规则流、晨报/周报与 `.pelago.json` 脱敏快照
- [x] **[`v0.1.0`](docs/releases/v0.1.0.md) – [`v0.1.1`](docs/releases/v0.1.1.md) — Model Fabric v1 & v2**：加密 BYOK 密钥池、只读 Magpie 探测、四协议 4×4 流式互转、SQLite 缓存亲和、限流调度与跨供应商 `Cheapest` 路由组
- [x] **[`v0.1.2`](docs/releases/v0.1.2.md) — Pelago Direct 零 CLI 内置智能体**：进程内 HTTP 智能体、沙箱工具集、日志回放恢复与 5 层 `providerId` 路由
- [x] **[`v0.1.3`](docs/releases/v0.1.3.md) — 官方双向 IM 远程指挥桥**：飞书长连接 + Telegram 长轮询、6 位私聊配对、7 条零 Token 指令与桌面 ↔ 手机双向实时审批
- [x] **[`v0.1.4`](docs/releases/v0.1.4.md) — 极速瘦身版（Slim & Fast）**：减重 `183 MB`、启动分块 `556 → 25`（`-95.5%`）、零闲置运行时与默认零云端外连
- [x] **[`v0.1.5`](docs/releases/v0.1.5.md) — 双模式架构重塑与 4 栏编码 IDE**：公司模式 ↔ 4 栏编码 IDE 零中断无缝切换、常驻终端 PTY 连续性与组织架构满高修复
- [x] **[`v0.1.6`](docs/releases/v0.1.6.md) — 可信产物与字符级原文溯源引擎（Phase 1）**：统一 `Task + VerifiedArtifact` 契约、纯 TS CJK+NFKC 溯源引擎与数值完整性守门、离主线程产物库、`Pelago Direct` `extract_grounded` 工具、卡片/共享大脑/委派溯源联动与一键跳入工程 IDE 定位原行
- [x] **[`v0.1.7`](docs/releases/v0.1.7.md) — 声明式 SOP 产线与 0-Token 质量门控（当前 · Phase 2）**：`顺序 / 并行 / Maker-Checker 返工循环` 编排、原文溯源 / JSON / Shell / 人工签核 4 类门控、智能双轨执行、实时轨迹检视、一键换模干跑沙箱评估与 4 套一键蓝图
- [ ] **`v0.1.8 → v0.2.0` — 跨团队标准互联与独立模式（Phase 3）**：标准化 Agent Card / 任务互联协议、跨组织可信产物交换与可选免账号独立运行模式

---

<br />

## 开发者与进阶参考

<details>
<summary><strong>📌 常用 CLI 速查（人类与获授权 Bot 均可直接调用）</strong></summary>

<br />

所有命令均支持 `--json` 输出：

```bash
# SOP 产线与 0-Token 质量门控（v0.1.7）
bot pipeline list
bot pipeline run <pipeline-id> --input '{"topic":"Q3 经营复盘"}' --wait
bot pipeline status <run-id> --trajectory
bot pipeline resume <run-id> --note "补充引用原文后继续"
bot pipeline compare <pipeline-id> --runs <run-1,run-2> --model ollama@qwen2.5:14b

# 原文溯源与可信产物（v0.1.6）
bot artifact extract --file ./docs/report.md --instructions "提取全部核心财务与性能指标" --classes metric,telemetry
bot artifact verify --title "Q3 核验" --file ./docs/report.md --claims-file ./claims.json
bot artifact list --verdict verified --limit 20
bot artifact show <artifact-id> --freshness
bot artifact rm <artifact-id>

# 绑定可信产物到共享记忆与委派汇报
bot shared-memory add --text "Q3 路由降本 68%" --artifact <artifact-id> --spans sp_1
bot report --summary "Q3 复核完成" --artifacts <artifact-id>

# 模型工具箱（Model-as-a-Tool）
bot model catalog [--bot <name|id>] [--all]
bot model run --prompt "总结本周进展" --tier economy --no-tools --reason "周报起草"
bot model switch --tier frontier --specialty debugging --scope next-turn --reason "排查并发竞态"

# 部门、层级组织与零 Token 委派闭环
bot org tree
bot dept create --name "基础架构部" --kind department --head <bot> --members <b1,b2>
bot dispatch --to <subordinate> --title "接口压测" --body "..." --tier balanced --notify batch_all --timeout-minutes 15
bot delegation list --active

# 实时卡片与事件引擎
bot card list --shared
bot return --data '{"ok":true,"score":96}'
event rules list
event webhook status
```

</details>

<details>
<summary><strong>⚙️ 三级无损上下文交接 &amp; FinOps 技术细节</strong></summary>

<br />

| 交接层级                         | 触发条件                                                              | 机制                                                                             |
| -------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **Tier 1 · Delta Resume**        | 切回最近 4 个原生会话之一（LRU-4 句柄池命中且目录/账号/清理边界一致） | 恢复原生会话句柄，仅补发增量消息，最低 Token 成本                                |
| **Tier 2 · Smart Excerpt**       | 首次切换至新来源、句柄过期或中短对话                                  | 拼接脱敏对话摘录与最近改动文件（优先守护 `MEMORY.md` / `SOUL.md` 锚点）          |
| **Tier 3 · Semantic Checkpoint** | 长对话触发摘录截断或消息阈值                                          | 隔离无工具 CLI 生成脱敏结构化摘要并写入 SQLite WAL 缓存；12s 超时无缝降级 Tier 2 |

- FinOps 账本严格区分 **Measured（实测）/ Estimated（估算）/ Free（免费本地）** 成本与订阅配额权重，搭配公司 → 部门 → 员工三层预算硬锁。
- 可信产物与记忆溯源落盘于离主线程 SQLite Worker，提供 90 天保留清理与全链路密钥脱敏。

</details>

<details>
<summary><strong>🔒 安全边界与开源隐私护栏</strong></summary>

<br />

- **严格 `ownerOnly` 权限隔离**：模型分级覆盖、路由策略写入与高危治理动作仅限主人执行，Bot 无法通过自我重分类或跨部门移动绕过预算与档位封顶。
- **沙箱文件隔离与防 TOCTOU**：源文件读取严格限制在工作区 / 员工目录 / 共享大脑边界内，拦截 UNC/SMB、Windows 保留名与 ADS、跨员工私有目录越权，并使用 `O_NOFOLLOW | O_NONBLOCK` 句柄限流读。
- **Fail-Closed 持久化保护 & 隐私门禁**：策略异常时自动降级锁定；推送前自动运行隐私守卫，全面拦截 API Keys、私钥 PEM、URL 凭据与本机绝对路径。

</details>

---

## 致谢与协议

- **更多文档**：[v0.1.7 发布说明](docs/releases/v0.1.7.md) · [v0.1.6 发布说明](docs/releases/v0.1.6.md) · [v0.1.5 发布说明](docs/releases/v0.1.5.md) · [v0.1.4 发布说明](docs/releases/v0.1.4.md) · [v0.1.3 发布说明](docs/releases/v0.1.3.md) · [v0.1.2 发布说明](docs/releases/v0.1.2.md) · [v0.1.1 发布说明](docs/releases/v0.1.1.md) · [v0.1.0 发布说明](docs/releases/v0.1.0.md) · [v0.0.9 发布说明](docs/releases/v0.0.9.md) · [架构与设计总览](docs/PELAGO.md) · [维护与发版指南](ZTC-MAINTENANCE.md)
- **开源协议**：本项目遵循 [MIT License](LICENSE)。
