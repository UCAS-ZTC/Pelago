<div align="center">

<img src="resources/icon.png" alt="Pelago 图标" width="96" />

# Pelago

简体中文 | [English](README.en.md)

</div>

同时让几个 AI 干活时，你得在聊天窗口之间传话、盯着谁卡住了、自己检查每份结果；Pelago 在你的电脑上把它们组织成一家公司：你交代任务，AI 员工分工、执行、检查，再把结果交给你。

- **一句话分配任务**：告诉幕僚长（负责统筹的 AI 员工，软件里默认叫“总裁助理”，称呼可以改）要做什么，它分给合适的员工，检查后向你汇报。
- **少被打断**：默认只有对外发布、花钱、删改别人的东西等五种事需要你同意。
- **重复的工作自动做**：存成工作流程或定时任务，检查不合格就退回重做。
- **直接处理文件**：员工可以读写 Word、Excel、PowerPoint，也可以改代码、跑测试。
- **用你自己的模型**：接入各家服务的密钥或本机的 Ollama，成本和预算都能看到。
- **数据存在本机**：聊天、记忆和密钥保存在你的电脑上。

<p align="center">
  <img src="docs/assets/readme/pelago-ui-briefing.png" alt="Pelago 首页“简报”" width="100%" />
  <br />
  首页“简报”：待我处理、近期成果、成本与异常，底部的输入条用来给幕僚长分配任务（示例公司）。
</p>

<div align="center">

<p>
  <a href="https://github.com/UCAS-ZTC/Pelago"><img src="https://img.shields.io/github/stars/UCAS-ZTC/Pelago?style=flat-square&color=d97706&label=Stars" alt="GitHub Stars" /></a>
  <a href="https://github.com/UCAS-ZTC/Pelago/releases/latest"><img src="https://img.shields.io/github/v/release/UCAS-ZTC/Pelago?style=flat-square&color=0b766c&label=Release" alt="最新版本" /></a>
  <a href="https://github.com/UCAS-ZTC/Pelago/releases/latest"><img src="https://img.shields.io/badge/Installer-Windows_x64-0f172a?style=flat-square" alt="Windows x64 安装包" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-475569?style=flat-square" alt="MIT 许可证" /></a>
</p>

[安装](#安装) · [主要功能](#主要功能) · [界面](#界面) · [目前的限制](#目前的限制) · [从源码运行](#从源码运行) · [版本记录](#版本记录)

</div>

## 安装

**Windows（64 位）**

1. 从 [GitHub Releases](https://github.com/UCAS-ZTC/Pelago/releases/latest) 下载 `Pelago-<版本号>-windows-setup.exe`，双击安装。
2. 安装包没有代码签名，Windows 可能弹出“Windows 已保护你的电脑”。确认文件来自上面的页面后，点“更多信息”，再点“仍要运行”。同一页面的 `SHA256SUMS.txt` 可用来核对文件。
3. 以后在“设置 → 通用”里检查更新，原有数据会保留。

macOS 和 Linux 没有安装包，只能[从源码运行](#从源码运行)。

**第一次使用**

1. **接入 AI 模型**：粘贴一个 AI 服务的密钥，或使用这台电脑上的 Ollama。
2. **聘用员工**：选一个现成的岗位、自己描述一个，或直接用现成的团队。
3. **分配任务**：在首页底部的输入条里写一句话，发给幕僚长；也可以直接和某位员工聊天。

## 主要功能

### 组织与协作

- **组织架构**：设部门、主管和汇报关系。任务逐级分派，结果逐级汇报。
- **制度与知识**：公司制度、共享记忆和部门记忆写一次，员工都会遵守和记得，新员工也一样。
- **任务有人跟进**：员工做完、失败或长时间无进展时，Pelago 会通知分配任务的人。这种检查由程序完成，不消耗模型额度。
- **同事的回复**：员工之间互相提问，回复引用在提问的那条消息里。

### 审批

默认只有五种事会问你：

1. 对外发布或发送；
2. 花钱；
3. 删改别人的东西，或删掉找不回来的内容；
4. 改服务器、装软件或改系统设置；
5. 使用没有分配给员工的工具、文件夹或权限。

发布、发送、删除和服务器改动，你在聊天或亲手派的任务里写明了对象的，就算同意。审批方式在「制度与知识 → 审批规则」里选：默认“重要事项先问”，也可以改成更严格的“每次都问”，或更宽松的“自行决定”。授权记录也在那里，可以随时撤回。

### 工作流程与自动化

- **工作流程**：把常做的工作存成固定步骤，可以并行、按条件分支、请人确认；检查不合格就退回重做。用一句话告诉员工，也能建好流程。
- **定时任务和事件规则**：可先试跑，可设时长和费用上限。每次运行都说明结果，也可以一键停下全部自动运行。

### 文件与来源核对

- **办公文件**：员工可以读写 Word、Excel 和 PowerPoint，也能读 PDF 和 CSV。改了你电脑上的文件，可以让员工撤销。
- **来源核对**：把结论和原文逐条对照，找不到出处或数字不符的会标出来，点开可以看到原文位置。

### 模型与成本

- **模型路由中心**（在「模型与工具 → 模型」）：可接入 DeepSeek、OpenAI、Anthropic、Google Gemini、OpenRouter、硅基流动、通义千问、智谱 GLM、Kimi、MiniMax、火山方舟、Ollama，以及自定义地址。
- **员工固定用你选的模型**：只有它不能用时（例如已停用或额度用完）才会改用其他模型，并在聊天里说明。你可以随时换模型，聊天记录会保留。
- **员工用什么运行**：默认是自带的 Pelago Direct，不需要另装软件；也可以用本机已安装的 Antigravity 或 Codex。
- **成本和额度**：可按公司、部门和员工设预算。首页显示本周成本，左侧栏底部的额度卡显示剩余额度。

### 工具与远程使用

- **公司工具**：服务器、接口和 MCP 工具登记一次，员工都能用。工具连不上时会说明原因，需要登录的会给出登录按钮。
- **网页**：员工可以搜索、阅读网页，也可以操作内置浏览器。
- **聊天软件**：在飞书 / Lark 或 Telegram 里分配任务、看简报、处理审批；也支持钉钉。电脑上的 Pelago 需要开着。
- **与其他团队互联**：支持 A2A 协议，默认关闭。

### 工程模式

包含文件浏览、代码编辑、终端、Git 和 AI 编程助手，可以打开本机文件夹，也可以连接 SSH 或 WSL。切换模式时，终端和后台任务继续运行。

## 界面

图中是一家示例公司，数据都是编的。界面有浅色和深色主题，支持简体中文、繁體中文和 English。

<p align="center">
  <img src="docs/assets/readme/pelago-ui-chat.png" alt="和幕僚长的聊天" width="100%" />
  <br />
  <strong>聊天</strong>：幕僚长问了同事，回复引用在提问的那条消息里，最后交出 Word 文件
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/readme/pelago-ui-org.png" alt="Pelago 组织架构" width="100%" />
      <br />
      <strong>组织架构</strong>：部门、员工和汇报关系
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/readme/pelago-ui-shared-brain.png" alt="Pelago 制度与知识" width="100%" />
      <br />
      <strong>制度与知识</strong>：所有员工都要遵守和记住的内容
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/readme/pelago-ui-sop-pipeline.png" alt="Pelago 工作流程" width="100%" />
      <br />
      <strong>工作流程</strong>：右侧是一次运行，第一轮没通过检查，退回重做后通过
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/readme/pelago-ui-evidence.png" alt="Pelago 来源核对" width="100%" />
      <br />
      <strong>来源核对</strong>：原文是 18.5%，写成 81.5% 的一条被标红
    </td>
  </tr>
</table>

## 目前的限制

- 只提供 Windows 安装包。macOS 版和手机 App 目前没有继续开发。
- 员工可以用 Claude 运行，但 0.2.0 以来的版本没有测试过。
- 用自己的账号登录的程序（如 Antigravity）不提供费用数据，只能设时长上限，不能设费用上限。
- 个人微信接入是实验功能，登录可能随时过期。
- 项目仍在早期，更新频繁。遇到问题请提交 [Issue](https://github.com/UCAS-ZTC/Pelago/issues)。

## 数据与安全

- 聊天、记忆、任务和成本记录保存在你的电脑上。
- 调用模型时，相关内容会发给你选择的模型服务；使用本机模型时不会。
- 密码和密钥用操作系统的加密功能保存，由你决定哪些员工能用。
- 使用统计上报在代码中已关闭。
- 发到聊天软件的消息和附件会先检查是否含有密钥。

## 从源码运行

适用于 Windows、macOS 和 Linux。需要：

- Node.js 24 和 pnpm（可用 `corepack enable` 启用）
- C++ 编译工具：Windows 需要 Visual Studio C++ Build Tools 和 Python 3；macOS 需要 Xcode Command Line Tools；Linux 需要 `build-essential` 和 Python 3

```bash
git clone https://github.com/UCAS-ZTC/Pelago.git
cd Pelago
pnpm install
pnpm dev
```

如果要在开发时使用 `pelago` 命令行，再运行 `pnpm run build:cli`。

Pelago 用 Electron、React 和 TypeScript 编写，主要目录如下：

| 目录 | 内容 |
| :-- | :-- |
| `src/main` | 主进程：员工运行、审批、自动化、模型路由中心、数据存储 |
| `src/renderer` | 界面 |
| `src/shared` | 各部分共用的类型、规则和界面文字 |
| `src/cli` | `pelago` 命令行 |
| `extensions` | Chrome / Edge 浏览器扩展 |
| [`docs/reference`](docs/reference/plugin-authoring.md) | 插件开发文档 |

改代码前请先读 [AGENTS.md](AGENTS.md)。

## 版本记录

| 版本 | 主要变化 |
| :-- | :-- |
| [0.2.24](docs/releases/v0.2.24.md) | 原话逐级下发，改要求时所有人同时收到；出了问题自动通知负责的员工；事项详情；额度用完自动换模型继续 |
| [0.2.23](docs/releases/v0.2.23.md) | 首页改为三张卡；审批只问五种事；工具用不了时说明原因；同事的回复引用在提问的消息里；新增额度卡 |
| [0.2.22](docs/releases/v0.2.22.md) | 定时任务说明结果，可设上限、多个时间点和试跑；一键停下全部自动运行 |
| [0.2.1](docs/releases/v0.2.1.md) | 直接修改电脑上的文件并可撤销；公司工具登记一次全员可用；修复 PPT 打不开的问题 |
| [0.2.0](docs/releases/v0.2.0.md) | 一句话建好工作流程；不装 Office 也能写 Word 和 Excel；审批减少 |
| [0.1.39](docs/releases/v0.1.39.md) | 修复升级后无法派活的问题；定时任务失败有人排查 |

更早的版本和安装包见 [GitHub Releases](https://github.com/UCAS-ZTC/Pelago/releases)。

## 参与和许可

- 问题、建议和代码改动：欢迎提交 [Issue](https://github.com/UCAS-ZTC/Pelago/issues) 或 Pull Request。
- Pelago 基于开源项目 [Orca](https://github.com/stablyai/orca)（v1.4.290，MIT 许可证，Copyright (c) 2026 Lovecast Inc.）开发。
- Pelago 同样以 [MIT 许可证](LICENSE)发布。默认主题的来源见 [NOTICE](NOTICE)。

<a href="https://www.star-history.com/#UCAS-ZTC/Pelago&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=UCAS-ZTC/Pelago&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=UCAS-ZTC/Pelago&type=Date" />
    <img alt="Star 数量变化" src="https://api.star-history.com/svg?repos=UCAS-ZTC/Pelago&type=Date" width="100%" />
  </picture>
</a>
