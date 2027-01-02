<div align="center">

<img src="resources/icon.png" alt="Pelago icon" width="96" />

# Pelago

[简体中文](README.md) | English

</div>

When you have several AI agents at work, you end up passing messages between chat windows, watching for the one that is stuck and checking every result yourself; Pelago organizes them as a company on your own computer: you give the task, and the AI employees divide it up, do it, check it and bring you the result.

- **Assign work in one sentence.** Tell the chief of staff (the AI employee who coordinates; the app says “Executive Coordinator” until you choose another title) what you need. It picks the right employees, checks their work and reports back.
- **Fewer interruptions.** By default only five kinds of matter need your approval, such as publishing, spending money or deleting what belongs to others.
- **Automate recurring work.** Save it as a workflow or a scheduled task. Work that fails a check goes back to be redone.
- **Work on real files.** Employees read and write Word, Excel and PowerPoint files, change code and run tests.
- **Use your own models.** Connect API keys from many services or Ollama on your computer, and see costs and budgets.
- **Keep data on your computer.** Chats, memory and keys are stored locally.

<p align="center">
  <img src="docs/assets/readme/pelago-ui-briefing.en.png" alt="Pelago home page, called Briefing" width="100%" />
  <br />
  The home page, called Briefing: Needs your action, Recent results, Costs & issues, and an input bar for giving work to the chief of staff (demo company).
</p>

<div align="center">

<p>
  <a href="https://github.com/UCAS-ZTC/Pelago"><img src="https://img.shields.io/github/stars/UCAS-ZTC/Pelago?style=flat-square&color=d97706&label=Stars" alt="GitHub stars" /></a>
  <a href="https://github.com/UCAS-ZTC/Pelago/releases/latest"><img src="https://img.shields.io/github/v/release/UCAS-ZTC/Pelago?style=flat-square&color=0b766c&label=Release" alt="Latest release" /></a>
  <a href="https://github.com/UCAS-ZTC/Pelago/releases/latest"><img src="https://img.shields.io/badge/Installer-Windows_x64-0f172a?style=flat-square" alt="Windows x64 installer" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-475569?style=flat-square" alt="MIT License" /></a>
</p>

[Install](#install) · [Features](#features) · [Screenshots](#screenshots) · [Current limits](#current-limits) · [Run from source](#run-from-source) · [Versions](#versions)

</div>

## Install

**Windows (64-bit)**

1. Download `Pelago-<version>-windows-setup.exe` from [GitHub Releases](https://github.com/UCAS-ZTC/Pelago/releases/latest) and run it.
2. The installer is not code-signed, so Windows may show “Windows protected your PC”. Make sure the file came from the page above, then choose “More info” and “Run anyway”. You can check the file against `SHA256SUMS.txt` on the same page.
3. Later, check for updates in Settings → General. Your data is kept.

There is no installer for macOS or Linux; you have to [run Pelago from source](#run-from-source).

**First steps**

1. **Connect an AI model.** Paste the key of an AI service, or use Ollama on this computer.
2. **Hire employees.** Pick a ready-made role, describe your own, or start with a ready-made team.
3. **Give them work.** Write a sentence in the input bar at the bottom of the home page to reach the chief of staff, or chat with any employee directly.

## Features

### Organization and teamwork

- **Organization**: set up departments, managers and reporting lines. Tasks are handed down the line and results are reported back up.
- **Policies & Knowledge**: write company policies, shared memory and department memory once. All employees follow and remember them, including new ones.
- **Follow-up on tasks**: when an employee finishes, fails or makes no progress for too long, Pelago tells whoever assigned the task. The program does this check itself, without using any model quota.
- **Replies between colleagues**: when one employee asks another, the answer is quoted in the message that asked.

### Approvals

By default you are asked about only five kinds of matter:

1. publishing or sending something outside;
2. spending money;
3. changing or deleting what belongs to others, or deleting what cannot be recovered;
4. changing a server, installing software or changing system settings;
5. using a tool, folder or permission the employee was not given.

Publishing, sending, deleting and server changes count as approved if you named the target yourself, in a chat or in a task you assigned. Choose the approval method in Policies & Knowledge → Approval rules: “Ask if important” is the default, “Ask every time” is stricter and “Employees decide” is looser. The permissions you granted are listed there too, and you can take them back at any time.

### Workflows and automation

- **Workflows**: save recurring work as fixed steps. Steps can run in parallel, branch on conditions or wait for a person to confirm, and work that fails a check goes back to be redone. You can also have an employee build a workflow from a one-sentence description.
- **Scheduled tasks and event rules**: try a task once before enabling it, and set time and cost limits. Each run reports its outcome, and one button stops all automatic runs.

### Files and source checking

- **Office files**: employees can read and write Word, Excel and PowerPoint files, and read PDF and CSV. If they change a file on your computer, you can ask them to undo it.
- **Source checking**: statements are compared with the original text one by one. Those without a source or with a different number are marked, and you can open the matching place in the original.

### Models and costs

- **Model Routing Center**: connect DeepSeek, OpenAI, Anthropic, Google Gemini, OpenRouter, SiliconFlow, Qwen, Zhipu GLM, Kimi, MiniMax, Volcengine Ark, Ollama or a custom endpoint.
- **Employees stay on the model you choose.** Another model is used only if yours is unavailable, for example disabled or out of quota, and the chat says so. You can switch models at any time and keep the conversation.
- **What employees run on**: the built-in Pelago Direct by default, with nothing else to install. They can also run on Antigravity or Codex if installed on your computer.
- **Costs and quota**: set budgets for the company, a department or an employee. The home page shows the costs of this week, and a card at the bottom of the sidebar shows the remaining quota.

### Tools and remote use

- **Company tools**: add a server, an API or an MCP tool once and all employees can use it. If a tool is unavailable, Pelago says why and offers a sign-in button where one is needed.
- **Web**: employees can search and read web pages, and operate a built-in browser.
- **Chat apps**: assign work, read briefings and handle approvals in Feishu / Lark or Telegram. DingTalk is supported too. Pelago must be running on your computer.
- **Other teams**: Pelago supports the A2A protocol, which is off by default.

### Engineering mode

Includes a file browser, code editor, terminal, Git and an AI coding assistant. Open a local folder or connect over SSH or to WSL. Terminals and background tasks keep running when you switch modes.

## Screenshots

The pictures show a demo company with made-up data. Pelago has light and dark themes and is available in English, Simplified Chinese and Traditional Chinese.

<p align="center">
  <img src="docs/assets/readme/pelago-ui-chat.en.png" alt="A chat with the chief of staff" width="100%" />
  <br />
  <strong>Chat</strong>: the chief of staff asked a colleague, whose reply is quoted in the message that asked, and hands over a Word file
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/readme/pelago-ui-org.en.png" alt="Pelago organization chart" width="100%" />
      <br />
      <strong>Organization</strong>: departments, employees and reporting lines
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/readme/pelago-ui-shared-brain.en.png" alt="Pelago Policies & Knowledge" width="100%" />
      <br />
      <strong>Policies & Knowledge</strong>: what every employee follows and remembers
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/readme/pelago-ui-sop-pipeline.en.png" alt="Pelago workflows" width="100%" />
      <br />
      <strong>Workflows</strong>: on the right, a run that failed its first check, was redone and then passed
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/readme/pelago-ui-evidence.en.png" alt="Pelago source checking" width="100%" />
      <br />
      <strong>Source checking</strong>: the original says 18.5%, so the statement with 81.5% is marked red
    </td>
  </tr>
</table>

## Current limits

- Only Windows has an installer. The macOS version and the phone app are not being developed at the moment.
- Employees can run on Claude, but this has not been tested in any version since 0.2.0.
- Programs that use their own account login, such as Antigravity, do not report costs. You can set a time limit for them, but not a cost limit.
- The connection to personal WeChat is experimental, and its login may expire at any time.
- The project is at an early stage and changes often. Please report problems as an [issue](https://github.com/UCAS-ZTC/Pelago/issues).

## Data and security

- Chats, memory, tasks and cost records are stored on your computer.
- When a model is called, the relevant content is sent to the model service you chose. With a local model, it is not.
- Passwords and keys are stored with the encryption of your operating system, and you decide which employees may use them.
- Usage reporting is switched off in the code.
- Messages and attachments sent to chat apps are first checked for keys and other secrets.

## Run from source

Works on Windows, macOS and Linux. You need:

- Node.js 24 and pnpm (`corepack enable` turns it on)
- C++ build tools: Visual Studio C++ Build Tools and Python 3 on Windows, Xcode Command Line Tools on macOS, `build-essential` and Python 3 on Linux

```bash
git clone https://github.com/UCAS-ZTC/Pelago.git
cd Pelago
pnpm install
pnpm dev
```

To use the `pelago` command line during development, also run `pnpm run build:cli`.

Pelago is written with Electron, React and TypeScript. The main folders are:

| Folder | Contents |
| :-- | :-- |
| `src/main` | Main process: running employees, approvals, automation, Model Routing Center, storage |
| `src/renderer` | User interface |
| `src/shared` | Types, rules and interface texts shared by all parts |
| `src/cli` | The `pelago` command line |
| `extensions` | Browser extension for Chrome and Edge |
| [`docs/reference`](docs/reference/plugin-authoring.md) | Plugin developer documentation |

Please read [AGENTS.md](AGENTS.md) before changing code.

## Versions

| Version | Main changes |
| :-- | :-- |
| [0.2.24](docs/releases/v0.2.24.md) | Your words on every level, changes reach everybody at once; trouble finds whoever is responsible; matter details; work goes on with another model when an account has no quota left |
| [0.2.23](docs/releases/v0.2.23.md) | Home page with three cards; approvals for five kinds of matter only; unavailable tools say why; colleagues' replies quoted in the message that asked; quota card |
| [0.2.22](docs/releases/v0.2.22.md) | Scheduled tasks report their outcome and can have limits, several times and a trial run; one button stops all automatic runs |
| [0.2.1](docs/releases/v0.2.1.md) | Employees edit files on your computer directly, with undo; company tools are added once for everyone; fixed PowerPoint files that would not open |
| [0.2.0](docs/releases/v0.2.0.md) | Workflows from a one-sentence description; Word and Excel files without Office installed; fewer approvals |
| [0.1.39](docs/releases/v0.1.39.md) | Fixed assigning work after an upgrade; an employee can look into failed scheduled tasks |

The release notes are in Chinese. Earlier versions and installers are on [GitHub Releases](https://github.com/UCAS-ZTC/Pelago/releases).

## Contributing and license

- Problems, ideas and code changes are welcome as an [issue](https://github.com/UCAS-ZTC/Pelago/issues) or a pull request.
- Pelago is built on the open source project [Orca](https://github.com/stablyai/orca) (v1.4.290, MIT License, Copyright (c) 2026 Lovecast Inc.).
- Pelago is released under the [MIT License](LICENSE) as well. The sources of the default themes are listed in [NOTICE](NOTICE).

<a href="https://www.star-history.com/#UCAS-ZTC/Pelago&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=UCAS-ZTC/Pelago&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=UCAS-ZTC/Pelago&type=Date" />
    <img alt="Star history" src="https://api.star-history.com/svg?repos=UCAS-ZTC/Pelago&type=Date" width="100%" />
  </picture>
</a>
