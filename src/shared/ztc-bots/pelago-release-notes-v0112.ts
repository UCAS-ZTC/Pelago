// In-app trilingual release note entry for Pelago v0.1.12.
import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0112_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.12',
  tag: 'v0.1.12',
  titleEn:
    'Pure-TS DOCX/XLSX Grounding, Fail-Fast Batch Cancel, Cron Wake Catch-Up & Direct MCP Tray',
  titleZh: '纯 TS Office 原文溯源、批次熔断取消、Cron 唤醒补跑与 Direct MCP 全链路闭环',
  titleZhHant: '純 TS Office 原文溯源、批次熔斷取消、Cron 喚醒補跑與 Direct MCP 全鏈路閉環',
  descriptionEn:
    'Delivers zero-dependency pure-TypeScript .docx/.xlsx 0-token source grounding, real turn-interrupting fail_fast_cancel batch circuit-breaking, OS wake/restart SOP Cron catch-up, zero-tool-call safe quota failover auto-retry, Pelago Direct MCP settings toggles / live /mcp tray / bot-private tools, and Engineering IDE draft continuity across mode switches.',
  descriptionZh:
    '零新增依赖上线纯 TypeScript .docx/.xlsx 0-Token 原文溯源引擎、可实时中断并行回合的 fail_fast_cancel 批次熔断与派发面板、OS 休眠唤醒与重启 Cron 补跑、零工具调用安全配额限流自动重试、Pelago Direct MCP 设置开关 / /mcp 实时托盘 / Bot 私有工具接入，以及公司 ↔ 工程双模式切换助手草稿保留。',
  descriptionZhHant:
    '零新增相依上線純 TypeScript .docx/.xlsx 0-Token 原文溯源引擎、可即時中斷並行回合的 fail_fast_cancel 批次熔斷與派發面板、OS 休眠喚醒與重啟 Cron 補跑、零工具呼叫安全配額限流自動重試、Pelago Direct MCP 設定開關 / /mcp 即時托盤 / Bot 私有工具接入，以及公司 ↔ 工程雙模式切換助手草稿保留。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.12`,
  highlights: [
    {
      titleEn: 'Pure-TS .docx / .xlsx 0-Token Source Grounding',
      titleZh: '纯 TS .docx / .xlsx 0-Token 原文溯源',
      titleZhHant: '純 TS .docx / .xlsx 0-Token 原文溯源',
      summaryEn:
        'Hardened built-in node:zlib OOXML reader + linear O(N) XML scanner extracts Word paragraphs/tables and Excel sheets with Sheet · Header provenance, CRC-32 checks, Zip-Bomb/XXE/ReDoS defenses, and CJK phonetic run stripping.',
      summaryZh:
        '基于内置 node:zlib 与线性 O(N) XML 扫描器解析 Word 段落/表格与 Excel 多工作表，自动标注「工作表 · 列名」溯源坐标，内置 CRC-32、Zip-Bomb/XXE/ReDoS 防护与中日文注音剥离。',
      summaryZhHant:
        '基於內建 node:zlib 與線性 O(N) XML 掃描器解析 Word 段落/表格與 Excel 多工作表，自動標註「工作表 · 欄位」溯源座標，內建 CRC-32、Zip-Bomb/XXE/ReDoS 防護與中日文注音剝離。'
    },
    {
      titleEn: 'Fail-Fast Batch Cancel, Cron Wake Catch-Up & Safe Failover Retry',
      titleZh: '批次熔断取消、Cron 唤醒补跑与限流安全自动重试',
      titleZhHant: '批次熔斷取消、Cron 喚醒補跑與限流安全自動重試',
      summaryEn:
        'Adds fail_fast_cancel sibling turn interruption + Batch UI, opt-in SOP Cron wake catch-up with atomic persisted slot dedup, and single-shot safe auto-retry for zero-tool-call Owner turns after quota failover.',
      summaryZh:
        '新增 fail_fast_cancel 批次熔断中断与派发面板、可选 SOP Cron 休眠唤醒单次补跑与原子持久化防重，以及零工具调用 Owner 回合触发配额限流后的单次安全自动重试。',
      summaryZhHant:
        '新增 fail_fast_cancel 批次熔斷中斷與派發面板、可選 SOP Cron 休眠喚醒單次補跑與原子持久化防重，以及零工具呼叫 Owner 回合觸發配額限流後的單次安全自動重試。'
    },
    {
      titleEn: 'Pelago Direct MCP Management & Dual-Mode IDE Draft Continuity',
      titleZh: 'Pelago Direct MCP 闭环管理与双模式草稿连续性',
      titleZhHant: 'Pelago Direct MCP 閉環管理與雙模式草稿連續性',
      summaryEn:
        'Adds Pelago Direct toggles in Settings -> MCP Servers, live /mcp status & reconnect tray, hardened bot-private .orca/bot-tools.json loading, and persistent Engineering IDE assistant drafts across Company <-> Engineering switches.',
      summaryZh:
        '设置页新增 Pelago Direct MCP 独立开关、对话内开放 /mcp 实时状态与重连托盘、加固接入 Bot 私有工具配置，并在公司 ↔ 工程双模式切换间无损保留 IDE 助手草稿与模式选择。',
      summaryZhHant:
        '設定頁新增 Pelago Direct MCP 獨立開關、對話內開放 /mcp 即時狀態與重連托盤、加固接入 Bot 私有工具設定，並在公司 ↔ 工程雙模式切換間無損保留 IDE 助手草稿與模式選擇。'
    }
  ]
}
