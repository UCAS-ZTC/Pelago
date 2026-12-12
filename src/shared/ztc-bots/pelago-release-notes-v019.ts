import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V019_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.9',
  tag: 'v0.1.9',
  titleEn:
    'Pelago Direct Native MCP Bridge, PDF & CSV/TSV 0-Token Grounding, SOP Blueprint Sharing & Offline Hardening',
  titleZh: 'Pelago Direct 原生 MCP 桥接、PDF/CSV/TSV 0-Token 溯源、蓝图分享与离线加固',
  titleZhHant: 'Pelago Direct 原生 MCP 橋接、PDF/CSV/TSV 0-Token 溯源、藍圖分享與離線加固',
  descriptionEn:
    'Brings native zero-idle Host MCP tools to Pelago Direct with 4-dialect schema normalization and strict transport/policy isolation, extends 0-token source grounding to local PDF and RFC 4180 CSV/TSV files, adds `.pelago-pipeline.json` secret-redacted blueprint sharing alongside visual Composer pickers and A2A activity cards, and gates upstream model-requirement fetches strictly behind Cloud Compatibility (0 new npm deps).',
  descriptionZh:
    '为零外部 CLI 的 Pelago Direct 原生接入宿主机 MCP 工具（零闲置、4 种模型方言 Schema 兼容与全链路安全隔离），将 0-Token 原文溯源扩展至本地 PDF 与 RFC 4180 CSV/TSV 表格，新增 `.pelago-pipeline.json` 单蓝图脱敏导入导出、Composer 下拉选择器、Cron 实时预览与入站 A2A 活动卡片，并将上游 CLI 模型要求拉取严格纳入默认关闭的云端兼容门控（0 新增依赖）。',
  descriptionZhHant:
    '為零外部 CLI 的 Pelago Direct 原生接入宿主機 MCP 工具（零閒置、4 種模型方言 Schema 相容與全鏈路安全隔離），將 0-Token 原文溯源擴展至本機 PDF 與 RFC 4180 CSV/TSV 表格，新增 `.pelago-pipeline.json` 單藍圖脫敏匯入匯出、Composer 下拉選擇器、Cron 即時預覽與入站 A2A 活動卡片，並將上游 CLI 模型要求拉取嚴格納入預設關閉的雲端相容門控（0 新增相依）。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.9`,
  highlights: [
    {
      titleEn: 'Pelago Direct Native Host MCP Bridge (Zero-Idle & Hardened)',
      titleZh: 'Pelago Direct 原生 Host MCP 工具桥接（零闲置与强隔离）',
      titleZhHant: 'Pelago Direct 原生 Host MCP 工具橋接（零閒置與強隔離）',
      summaryEn:
        'Exposes enabled host MCP servers to Pelago Direct across OpenAI, Anthropic, Gemini, and DeepSeek dialects with lazy connect and automatic idle teardown. Enforces DNS-pinned HTTP/SSE SSRF guards, sealed stdio environments, Windows CWD-hijack defense, digest-bound approval keys, live revocation, and untrustedContent output fencing.',
      summaryZh:
        '为 Pelago Direct 原生打通宿主机 MCP Server，适配 4 大模型方言、按需懒连接且回合结束自动释放；内置 DNS 钉死 HTTP/SSE 防 SSRF、密封 Stdio 环境变量、Windows CWD 劫持防御、摘要绑定审批键、实时吊销与不可信内容围栏。',
      summaryZhHant:
        '為 Pelago Direct 原生打通宿主機 MCP Server，適配 4 大模型方言、按需懶連線且回合結束自動釋放；內建 DNS 釘死 HTTP/SSE 防 SSRF、密封 Stdio 環境變數、Windows CWD 劫持防禦、摘要綁定審批鍵、即時吊銷與不可信內容圍欄。'
    },
    {
      titleEn: 'Native Local PDF & CSV/TSV 0-Token Source Grounding',
      titleZh: '原生本地 PDF 与 RFC 4180 CSV/TSV 0-Token 原文溯源',
      titleZhHant: '原生本機 PDF 與 RFC 4180 CSV/TSV 0-Token 原文溯源',
      summaryEn:
        'Parses PDFs off the main thread via the isolated PDF worker with streaming byte/item caps and anti-spoof page ranges, and anchors CSV/TSV claims to exact row/column/header locations. Evidence Drawer gains multi-page PDF selectors and one-click Monaco line jump for CSV/TSV sources.',
      summaryZh:
        '通过独立离主线程 Worker 流式解析 PDF 并按防伪造页码区间锚定，支持 RFC 4180 CSV/TSV 单元格行列与表头定位及 BOM/符号链接新鲜度校验；证据抽屉新增多页 PDF 切换器与 CSV/TSV 一键跳转 Monaco 源码行。',
      summaryZhHant:
        '透過獨立離主執行緒 Worker 串流解析 PDF 並依防偽造頁碼區間錨定，支援 RFC 4180 CSV/TSV 儲存格行列與表頭定位及 BOM/符號連結新鮮度校驗；證據抽屜新增多頁 PDF 切換器與 CSV/TSV 一鍵跳轉 Monaco 原始碼行。'
    },
    {
      titleEn: 'SOP/A2A UX Closure, `.pelago-pipeline.json` Sharing & Offline Hardening',
      titleZh: 'SOP/A2A 体验收口、单蓝图安全分享与离线默认零外发加固',
      titleZhHant: 'SOP/A2A 體驗收口、單藍圖安全分享與離線預設零外發加固',
      summaryEn:
        'Adds Subpipeline/A2A dropdown pickers, Cron presets with live Next-3 preview, 2 new built-in blueprints (6 total), secret-redacted `.pelago-pipeline.json` export/import with decoded direct & transitive shell-gate previews, inbound A2A activity cards, safe pairing summary copy, trigger filters, and offline-first gating for upstream CLI model requirements.',
      summaryZh:
        '补齐子流水线/A2A 下拉选择器、Cron 预设与未来 3 次运行预览、新增 2 套内置蓝图共 6 套；支持 `.pelago-pipeline.json` 脱敏导入导出（明文展示直接与传递子流水线 Shell 命令及高权限提示）、入站 A2A 活动卡片、安全配对摘要复制与运行触发源筛选，并收紧 CLI 模型清单默认离线零外发。',
      summaryZhHant:
        '補齊子流水線/A2A 下拉選擇器、Cron 預設與未來 3 次執行預覽、新增 2 套內建藍圖共 6 套；支援 `.pelago-pipeline.json` 脫敏匯入匯出（明文展示直接與傳遞子流水線 Shell 指令及高權限提示）、入站 A2A 活動卡片、安全配對摘要複製與執行觸發源篩選，並收緊 CLI 模型清單預設離線零外發。'
    }
  ]
}
