import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0131_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.31',
  tag: 'v0.1.31',
  titleZh: 'Cursor 级工程 IDE 重构、远程 SSH/WSL 2 直连与第三波多员工长上下文全闭环',
  titleZhHant: 'Cursor 級工程 IDE 重構、遠端 SSH/WSL 2 直連與第三波多員工長上下文全閉環',
  titleEn:
    'Cursor-Grade Engineering IDE, Remote SSH/WSL 2 BYOK Bridge & Wave 3 Multi-Agent + Long-Context Complete',
  descriptionZh:
    '完整收官第三波（R3-1 ～ R3-4 与 41 项深度加固）并交付第四波首项（R4-1）：将工程模式重塑为真 Cursor 手感的纯净四区本地/远程工作台，打通欢迎中枢、一步直开目录、非 Git 快照源码控制、远程 SSH/WSL 2 直连「模型路由中心」BYOK、居中活命令中心、分层面包屑、左右双分屏、单层终端底栏、多线程 AI 助手与行内红绿 AI 改写；同步落地原生代码派工一键合并、作战室多轮澄清、七套实战 SOP 蓝图与 A2A 分级审批、以及本机 Ollama 原生扩窗与 8K 人格记忆保护。',
  descriptionZhHant:
    '完整收官第三波（R3-1 ～ R3-4 與 41 項深度加固）並交付第四波首項（R4-1）：將工程模式重塑為真 Cursor 手感的純淨四區本機／遠端工作台，打通歡迎中樞、一步直開目錄、非 Git 快照原始碼控制、遠端 SSH/WSL 2 直連「模型路由中心」BYOK、置中活命令中心、分層麵包屑、左右雙分屏、單層終端底欄、多執行緒 AI 助手與行內紅綠 AI 改寫；同步落地原生程式碼派工一鍵合併、作戰室多輪澄清、七套實戰 SOP 藍圖與 A2A 分級審批，以及本機 Ollama 原生擴窗與 8K 人格記憶保護。',
  descriptionEn:
    'Completes all Wave 3 milestones (R3-1 through R3-4 plus 41 hardening fixes) and delivers Wave 4 R4-1: a Cursor-grade 4-pane local/remote Engineering IDE with empty-state Welcome Hub, 1-click folder opening, non-Git snapshot source control, Remote SSH & WSL 2 BYOK execution via Model Routing Center, live Command Center, clickable breadcrumbs, split editor & embedded preview, single-row terminal dock, multi-thread AI coding assistant, and streaming inline AI rewrite — alongside native code delegation & 1-click local merge, multi-round War Room clarification, 7 hardened SOP blueprints with A2A RBAC, and native Ollama context sizing with 8K soul/memory preservation.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.31`,
  highlights: [
    {
      titleZh: '真 Cursor 级纯净四区 IDE、双分屏与行内 AI 改写（R4-1B / R4-1C）',
      titleZhHant: '真 Cursor 級純淨四區 IDE、雙分屏與行內 AI 改寫（R4-1B / R4-1C）',
      titleEn: 'Cursor-grade 4-pane IDE, split editors, multi-thread assistant & inline AI rewrite',
      summaryZh:
        '升级居中活命令中心、交互式分层面包屑、标签拖拽与左右双分屏、中央网页预览、单层纯净终端底栏与左下远程环境状态栏，根治深色主题白屏；右侧 AI 助手支持多线程切换、@ 上下文胶囊、严格只读 Ask、Worktree 一键应用与选中代码快捷键行内红绿改写及 Ctrl+Z 撤销。',
      summaryZhHant:
        '升級置中活命令中心、互動式分層麵包屑、分頁拖曳與左右雙分屏、中央網頁預覽、單層純淨終端底欄與左下遠端環境狀態列，根治深色主題白屏；右側 AI 助手支援多執行緒切換、@ 上下文膠囊、嚴格唯讀 Ask、Worktree 一鍵套用與選取程式碼快捷鍵行內紅綠改寫及 Ctrl+Z 復原。',
      summaryEn:
        'Introduces a live Command Center, clickable path breadcrumbs, draggable tabs, side-by-side split editors with embedded browser preview, a single-row isolated terminal dock, Cursor-style status bar, cohesive Nebula Aura Light/Violet themes, multi-thread AI coding assistant with hard read-only Ask mode and Worktree apply, plus inline Ctrl+I/Alt+K red/green AI rewrite wired into native undo.'
    },
    {
      titleZh: '一步直开工作区、非 Git 快照控制与远程 SSH / WSL 2 BYOK 直连（R4-1A）',
      titleZhHant: '一步直開工作區、非 Git 快照控制與遠端 SSH / WSL 2 BYOK 直連（R4-1A）',
      titleEn: '1-click workspaces, non-Git snapshot control & Remote SSH/WSL 2 BYOK bridge',
      summaryZh:
        '空态保留完整 IDE 外壳与欢迎中枢（含置顶/筛选最近工作区），打开本地目录一步直入；普通非 Git 目录支持源码控制变动、Diff 与快照回滚；正式发布包补齐跨平台远端辅助服务，自动发现本机 SSH 配置与 WSL 2 发行版并打通内置直连引擎远程干活。',
      summaryZhHant:
        '空態保留完整 IDE 外殼與歡迎中樞（含置頂／篩選最近工作區），開啟本機目錄一步直入；普通非 Git 目錄支援原始碼控制變動、Diff 與快照回滾；正式發布包補齊跨平台遠端輔助服務，自動發現本機 SSH 設定與 WSL 2 發行版並打通內建直連引擎遠端作業。',
      summaryEn:
        'Preserves full IDE chrome with a Welcome Hub and pinnable recent workspaces, opens local folders in one step, brings snapshot diff/rollback to non-Git folders in Source Control, bundles cross-platform remote daemon prebuilds for SSH, auto-discovers WSL 2 distros, and enables built-in BYOK agents on remote SSH and WSL 2 workspaces.'
    },
    {
      titleZh: '多员工代码派工合并、作战室多轮澄清、七套 SOP 闭环与本地原生扩窗（R3-1 ～ R3-4）',
      titleZhHant: '多員工程式碼派工合併、作戰室多輪澄清、七套 SOP 閉環與本機原生擴窗（R3-1 ～ R3-4）',
      titleEn: 'Code delegation rollup, War Room clarification, 7 SOP blueprints & native Ollama context',
      summaryZh:
        '实现多级研发交付自动上浮首页简报与本地分支一键合并、作战室专员反问多轮接力与双区无损汇总、7 套跨语言实战 SOP 蓝图与普通目录强回滚/A2A 首页检视分级审批；本机 Ollama 切至原生接口直传窗口并在 8K 下保住灵魂设定与长期记忆。',
      summaryZhHant:
        '實現多級研發交付自動上浮首頁簡報與本機分支一鍵合併、作戰室專員反問多輪接力與雙區無損彙總、7 套跨語言實戰 SOP 藍圖與普通目錄強回滾／A2A 首頁檢視分級審批；本機 Ollama 切至原生介面直傳視窗並於 8K 下保住靈魂設定與長期記憶。',
      summaryEn:
        'Rolls up delegated branch diffs and tests to Home Briefing with 1-click local merge; adds multi-round War Room clarification and cross-zone lossless synthesis; hardens all 7 SOP blueprints with cross-language auto-test, non-Git force rollback, and inspectable A2A RBAC approvals; and switches local Ollama to native context-window requests with 8K soul/memory preservation.'
    }
  ]
}
