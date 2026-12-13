// In-app trilingual release note entry for Pelago v0.1.13.
import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0113_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.13',
  tag: 'v0.1.13',
  titleEn:
    'Built-In Office Rich Viewer & PPTX Grounding, SOP Resume/Export, Approval Memory Queue & Auto-Updater Polish',
  titleZh: '内置 Office 富视图与 PPTX 溯源、SOP 断点续跑导出、审批记忆闭环与自动更新抛光',
  titleZhHant: '內建 Office 富檢視與 PPTX 溯源、SOP 斷點續跑匯出、審批記憶閉環與自動更新拋光',
  descriptionEn:
    'Closes every remaining claims-vs-reality gap with zero new dependencies: built-in read-only Office viewers (.xlsx/.csv/.tsv sheet grid + Excel date decoding, .docx reader, .pptx slide cards) in both the Evidence Drawer and Engineering IDE Editor, pure-TS .pptx 0-token grounding, SOP failed/canceled run Resume from Failed Step + write_file sink + .md/.json export, real approval-mode Shared Memory proposal queuing, Shared Brain Topic CRUD & zero-secret .pelago.json v2 migration, IM /pipeline run key=value args + custom briefing time + Send Briefing Now, remote GitHub Release updater changelogs, Windows tray Check for Updates, and keep-alive Monaco editor across Company <-> Engineering switches.',
  descriptionZh:
    '零新增依赖全面补齐最后一批体验与宣传落差：证据抽屉与工程编辑器内置 Office 只读富视图（.xlsx/.csv/.tsv 工作表网格与 Excel 日期序列号解码、.docx 文档阅读、.pptx 幻灯片卡片，告别 Binary file 提示）并新增纯 TS .pptx 0-Token 溯源；SOP 产线支持从失败节点断点续跑、确定性 write_file 输出 Sink、步骤 Token 明细与 .md/.json 报告导出；补全审批先行模式的共享记忆待办提案闭环、共享大脑专题知识新建/删除与 .pelago.json v2 无密钥完整迁移；IM 桥支持 /pipeline run key=value 传参、自定义每日晨报时间与立即推送；自动更新支持动态拉取远程发布亮点、设置页一键直装与 Windows 托盘检查更新，同时工程编辑器跨模式切换 CSS 保活保留撤销栈。',
  descriptionZhHant:
    '零新增相依全面補齊最後一批體驗與宣傳落差：證據抽屜與工程編輯器內建 Office 唯讀富檢視（.xlsx/.csv/.tsv 工作表網格與 Excel 日期序列號解碼、.docx 文件閱讀、.pptx 投影片卡片，告別 Binary file 提示）並新增純 TS .pptx 0-Token 溯源；SOP 產線支援從失敗節點斷點續跑、確定性 write_file 輸出 Sink、步驟 Token 明細與 .md/.json 報告匯出；補全審批先行模式的共享記憶待辦提案閉環、共享大腦專題知識新建/刪除與 .pelago.json v2 無金鑰完整遷移；IM 橋支援 /pipeline run key=value 傳參、自訂每日晨報時間與立即推播；自動更新支援動態拉取遠端發佈亮點、設定頁一鍵直裝與 Windows 托盤檢查更新，同時工程編輯器跨模式切換 CSS 保活保留復原堆疊。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.13`,
  highlights: [
    {
      titleEn: 'Built-In Office Rich Viewer, Excel Dates & Pure-TS PPTX 0-Token Grounding',
      titleZh: '内置 Office 富视图、Excel 日期解码与纯 TS .pptx 0-Token 溯源',
      titleZhHant: '內建 Office 富檢視、Excel 日期解碼與純 TS .pptx 0-Token 溯源',
      summaryEn:
        'Replaces "Binary file — cannot display" with native in-app read-only viewers for .xlsx/.csv/.tsv (sheet tabs, worksheet filter chips, cell highlight & scroll), .docx (paragraphs & tables), and .pptx (slide cards) in both the Evidence Drawer and Engineering IDE Editor. Decodes Excel 1900/1904 date serials including CJK custom formats and adds pure-TS .pptx slide 0-token grounding.',
      summaryZh:
        '证据抽屉与工程编辑器全面内置 .xlsx/.csv/.tsv 工作表网格（支持工作表标签与筛选芯片、精准单元格高亮居中滚动）、.docx 段落表格视图与 .pptx 幻灯片卡片，彻底消除「Binary file — cannot display」；新增 xl/styles.xml 1900/1904 及中日文日期解码与纯 TS .pptx 幻灯片 0-Token 溯源。',
      summaryZhHant:
        '證據抽屜與工程編輯器全面內建 .xlsx/.csv/.tsv 工作表網格（支援工作表分頁與篩選膠囊、精準儲存格高亮置中捲動）、.docx 段落表格檢視與 .pptx 投影片卡片，徹底消除「Binary file — cannot display」；新增 xl/styles.xml 1900/1904 及中日文日期解碼與純 TS .pptx 投影片 0-Token 溯源。'
    },
    {
      titleEn: 'SOP Resume from Failed Step, write_file Sink & Run Report Export',
      titleZh: 'SOP 失败断点续跑、write_file 输出与运行报告导出',
      titleZhHant: 'SOP 失敗斷點續跑、write_file 輸出與執行報告匯出',
      summaryEn:
        'Resume failed or canceled SOP runs directly from the last completed checkpoint without re-paying earlier LLM steps. Adds a hardened workspace-confined atomic write_file sink, per-step token breakdowns, full expandable/copyable step outputs, and one-click Markdown/JSON run report export.',
      summaryZh:
        '失败或取消的 SOP 产线可直接从已完成检查点续跑失败节点，跳过已花 Token 的前置步骤；新增工作区隔离原子写入的 write_file 输出 Sink、步骤级 Token 用量明细、完整展开/复制输出及 .md/.json 一键报告导出。',
      summaryZhHant:
        '失敗或取消的 SOP 產線可直接從已完成檢查點續跑失敗節點，跳過已花 Token 的前置步驟；新增工作區隔離原子寫入的 write_file 輸出 Sink、步驟級 Token 用量明細、完整展開/複製輸出及 .md/.json 一鍵報告匯出。'
    },
    {
      titleEn: 'Approval Memory Queue, Shared Topics CRUD, .pelago.json v2 & IM/Updater Polish',
      titleZh: '审批记忆队列、专题知识管理、.pelago.json v2 与 IM/自动更新抛光',
      titleZhHant: '審批記憶佇列、專題知識管理、.pelago.json v2 與 IM/自動更新拋光',
      summaryEn:
        'Queues shared_memory edits/forget/undo/provenance/topics as real governance proposals in approval mode; adds Shared Brain Topic Create/Delete UI and zero-secret .pelago.json v2 export/import (topics + employee roster); adds IM /pipeline run key=value args, custom daily briefing times & Send Briefing Now; upgrades updater with remote GitHub Release changelogs, Windows tray Check for Updates, 1-click Settings install, and keep-alive Engineering Monaco editor.',
      summaryZh:
        '审批先行模式下共享记忆编辑/遗忘/撤销/溯源与专题变更真实进入待办审批队列；补全共享大脑专题知识新建/删除 UI 与 .pelago.json v2（含专题与无密钥 AI 员工花名册）；IM 桥支持 /pipeline run key=value 传参、自定义每日晨报时间与立即发送；自动更新新增远程发布亮点拉取、Windows 托盘检查更新与设置页一键直装，工程编辑器跨模式切换 CSS 保活。',
      summaryZhHant:
        '審批先行模式下共享記憶編輯/遺忘/撤銷/溯源與專題變更真實進入待辦審批佇列；補全共享大腦專題知識新建/刪除 UI 與 .pelago.json v2（含專題與無金鑰 AI 員工名冊）；IM 橋支援 /pipeline run key=value 傳參、自訂每日晨報時間與立即發送；自動更新新增遠端發佈亮點拉取、Windows 托盤檢查更新與設定頁一鍵直裝，工程編輯器跨模式切換 CSS 保活。'
    }
  ]
}
