import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0126_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.26',
  tag: 'v0.1.26',
  titleZh: '公司模式五大真协同闭环、默认 Nebula 主题与快捷工作区中心',
  titleZhHant: '公司模式五大真協同閉環、預設 Nebula 主題與快捷工作區中心',
  titleEn: 'Company Mode Phase 1 delivery loops, built-in Nebula Aura defaults & Workspace Hub',
  descriptionZh:
    '全面打通部门共享交付区、作战室自动收口与部门记忆、隔离分支真实代码交付、原生协同工具直达简报，以及注入员工灵魂与工作区绑定的 SOP 产线；内置 Nebula Aura 浅/深默认主题并重塑本地与远端工作区入口。',
  descriptionZhHant:
    '全面打通部門共享交付區、作戰室自動收口與部門記憶、隔離分支真實程式碼交付、原生協同工具直達簡報，以及注入員工靈魂與工作區綁定的 SOP 產線；內建 Nebula Aura 淺／深預設主題並重塑本機與遠端工作區入口。',
  descriptionEn:
    'Completes all five Company Mode Phase 1 delivery loops — shared deliverables, War Room convergence & department memory, isolated-branch code delivery, native collaboration tools with direct briefing cards, and persona-injected workspace-bound SOP pipelines — plus built-in Nebula Aura Light/Violet default themes and a streamlined local/remote Workspace Hub.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.26`,
  highlights: [
    {
      titleZh: '共享交付、作战室收口与真实代码分支交付',
      titleZhHant: '共享交付、作戰室收口與真實程式碼分支交付',
      titleEn: 'Shared deliverables, War Room convergence & isolated code delivery',
      summaryZh:
        '同部门与作战室成员共用读写交付区并支持跨员工可信证据溯源；作战室并行任务全部完成后自动等齐收口，并支持在线编辑部门共享记忆；研发员工自动在隔离分支改代码跑测试，汇报自带真实 Diff 并支持一键跳工程模式评审与绑定员工身份。',
      summaryZhHant:
        '同部門與作戰室成員共用讀寫交付區並支援跨員工可信證據溯源；作戰室並行工作全部完成後自動等齊收口，並支援線上編輯部門共享記憶；研發員工自動在隔離分支改程式碼跑測試，彙報自帶真實 Diff 並支援一鍵跳工程模式評審與綁定員工身分。',
      summaryEn:
        'Department and War Room members share writable deliverable folders with cross-employee source-evidence verification; War Room fan-outs automatically converge once specialists finish and offer inline department memory editing; coding employees work on isolated Git branches with verified diff summaries, one-click Engineering review jump, and IDE employee persona binding.'
    },
    {
      titleZh: '原生协同工具、灵魂注入 SOP 产线与 /pipeline 零消耗指令',
      titleZhHant: '原生協同工具、靈魂注入 SOP 產線與 /pipeline 零消耗指令',
      titleEn: 'Native collaboration tools, persona-injected SOP pipelines & zero-token /pipeline',
      summaryZh:
        '内置员工直接使用原生工具完成派单、汇报、验收、发简报卡与读写记忆，首页“问总助”自动生成监管简报卡并支持对话一键直发；SOP 产线直连默认继承员工人设与部门记忆、自动隔离仓库分支并将真实 Diff 交给并行 QA/安全审查，支持可视化编辑提示词溯源与聊天 `/pipeline` 零消耗触发。',
      summaryZhHant:
        '內建員工直接使用原生工具完成派單、彙報、驗收、發簡報卡與讀寫記憶，首頁「問總助」自動產生監管簡報卡並支援對話一鍵直發；SOP 產線直連預設繼承員工設定與部門記憶、自動隔離儲存庫分支並將真實 Diff 交給並行 QA／安全審查，支援視覺化編輯提示詞溯源與聊天 `/pipeline` 零消耗觸發。',
      summaryEn:
        'Built-in employees dispatch, report, accept, publish briefing cards, and manage shared memory natively without shell quoting, while Ask Chief projects automatic briefing cards and sends chats directly; SOP pipelines inherit employee persona & department memory, auto-isolate bound Git branches for real diff-based parallel reviews, persist rendered prompts, and support zero-token `/pipeline` slash commands in desktop chat.'
    },
    {
      titleZh: '内置 Nebula Aura 默认浅/深主题、快捷工作区中心与术语统一',
      titleZhHant: '內建 Nebula Aura 預設淺／深主題、快捷工作區中心與術語統一',
      titleEn: 'Built-in Nebula Aura Light/Violet defaults, Workspace Hub & unified naming',
      summaryZh:
        'Nebula Aura Light 与 Nebula Aura Violet 成为开箱即用的内置默认浅色/深色主题（含界面、代码高亮与终端配色）；重塑本地/克隆/隔离分支/远端工作区选择与创建入口；全界面统一为“模型路由中心”并完成全阶段三路深度安全审核加固。',
      summaryZhHant:
        'Nebula Aura Light 與 Nebula Aura Violet 成為開箱即用的內建預設淺色／深色主題（含介面、程式碼高亮與終端機配色）；重塑本機／複製／隔離分支／遠端工作區選擇與建立入口；全介面統一為「模型路由中心」並完成全階段三路深度安全審核加固。',
      summaryEn:
        'Ships Nebula Aura Light and Nebula Aura Violet as Pelago’s built-in default light and dark themes across UI, editor syntax, and terminal; streamlines opening, cloning, branching, and connecting local or remote workspaces; standardizes Model Routing Center naming across the app with full pre-release security and sandbox hardening.'
    }
  ]
}
