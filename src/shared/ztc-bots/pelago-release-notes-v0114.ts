// In-app trilingual release note entry for Pelago v0.1.14.
import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0114_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.14',
  tag: 'v0.1.14',
  titleEn:
    'Model Fabric First & Opt-In External IDEs, Multi-Key Routing/Probe, Full Brand Sweep & IDE Sidebar Isolation',
  titleZh: 'Model Fabric 优先与外部 IDE 按需开启、多密钥测活路由、全面品牌净化与工程助手隔离',
  titleZhHant: 'Model Fabric 優先與外部 IDE 按需開啟、多金鑰測活路由、全面品牌淨化與工程助手隔離',
  descriptionEn:
    'Refocuses Pelago around user-owned models and keys with zero new dependencies: 10+ external IDE/CLI engines are now hidden by default and opt-in under Settings -> Agents, My Models & Route Groups leads as Tab #1 in the chat switcher, and Models & Keys is promoted to the left sidebar and Settings. Adds masked multi-key batch import, 1-click connectivity latency probing, and global default model/route-group binding; completes a full legacy brand sweep including Windows desktop shortcut tooltip refresh; isolates the Engineering Mode right AI sidebar from the bottom terminal dock; and delivers lossless 1-click Shared Memory rollback plus .pelago.json v2 per-bot SOUL.md export.',
  descriptionZh:
    '零新增依赖将 Pelago 全面聚焦至自有模型与密钥体验：10+ 外部 IDE / CLI 引擎默认隐藏并支持在「设置 → 智能体」按需逐项开启；对话选模弹窗首屏置顶「我的模型与路由组」，左侧栏与设置中心升格「模型与路由」一级入口；新增多密钥批量掩码粘贴、一键连通性延迟测活与全局默认模型/路由组绑定；彻底清零全语种界面、系统弹窗与 Windows 桌面快捷方式悬停说明中的历史旧品牌文案；隔离工程模式右侧 AI 助手防止泄漏至底部终端，并补齐共享记忆无损一键回滚与 .pelago.json v2 每员工 SOUL.md 导出。',
  descriptionZhHant:
    '零新增相依將 Pelago 全面聚焦至自有模型與金鑰體驗：10+ 外部 IDE / CLI 引擎預設隱藏並支援於「設定 → 智慧體」按需逐項開啟；對話選模彈窗首頁置頂「我的模型與路由群組」，左側欄與設定中心升格「模型與路由」一級入口；新增多金鑰批次遮罩貼上、一鍵連通性延遲測活與全域預設模型/路由群組綁定；徹底清零全語系介面、系統彈窗與 Windows 桌面捷徑懸停說明中的歷史舊品牌文案；隔離工程模式右側 AI 助手防止洩漏至底部終端，並補齊共享記憶無損一鍵回滾與 .pelago.json v2 每員工 SOUL.md 匯出。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.14`,
  highlights: [
    {
      titleEn: 'Model Fabric First & Opt-In External IDE/CLI Engines',
      titleZh: 'Model Fabric 优先与外部 IDE / CLI 按需开启',
      titleZhHant: 'Model Fabric 優先與外部 IDE / CLI 按需開啟',
      summaryEn:
        'Hides unconfigured external IDE/CLI engines by default so fresh workspaces stay focused on Pelago Direct and your own providers; enable any external engine individually (or disable all in one click) in Settings -> Agents. Promotes My Models & Route Groups to Tab #1 in the model switcher and adds Models & Keys to the left sidebar and Settings.',
      summaryZh:
        '默认隐藏未主动开启的外部 IDE / CLI 引擎，可在「设置 → 智能体」按需逐项开启或一键全关；对话选模弹窗将「我的模型与路由组」置顶为第一视图并在空状态提供一键引导，同时在左侧导航栏与设置中心设立「模型与路由」一级入口。',
      summaryZhHant:
        '預設隱藏未主動開啟的外部 IDE / CLI 引擎，可於「設定 → 智慧體」按需逐項開啟或一鍵全關；對話選模彈窗將「我的模型與路由群組」置頂為第一檢視並於空狀態提供一鍵引導，同時在左側導覽列與設定中心設立「模型與路由」一級入口。'
    },
    {
      titleEn: 'Masked Multi-Key Batch Import, Live Probe & Global Default Routing',
      titleZh: '多密钥批量掩码导入、一键测活与全局默认路由绑定',
      titleZhHant: '多金鑰批次遮罩匯入、一鍵測活與全域預設路由綁定',
      summaryEn:
        'Paste multiple API keys at once (newline/comma/semicolon separated) into a masked input with Show/Hide toggle, automatic deduplication, and safe HTTPS/loopback auto-sync. Probe provider connectivity and latency in one click, and pin any model or route group as the global Pelago Direct default with automatic stale fallback.',
      summaryZh:
        '支持按行/逗号/分号批量粘贴多把 API Key，默认密码圆点掩码展示并带显隐切换、自动去重与安全地址模型自动同步；支持一键实时连通性与延迟测活，并可将任意模型或路由组设为 Pelago Direct 全局默认路由（失效自动安全回退）。',
      summaryZhHant:
        '支援依換行/逗號/分號批次貼上多把 API Key，預設密碼圓點遮罩顯示並附顯隱切換、自動去重與安全位址模型自動同步；支援一鍵即時連通性與延遲測活，並可將任意模型或路由群組設為 Pelago Direct 全域預設路由（失效自動安全回退）。'
    },
    {
      titleEn: 'Complete Brand Sweep, IDE Sidebar Isolation & Lossless Memory Rollback',
      titleZh: '全面品牌净化、工程右侧助手隔离与共享记忆无损回滚',
      titleZhHant: '全面品牌淨化、工程右側助手隔離與共享記憶無損回滾',
      summaryEn:
        'Eliminates residual legacy branding across all 7 i18n catalogs, native dialogs, HTML titles, and Windows desktop shortcut tooltips; isolates Engineering Mode right AI sidebar sessions by (hostId, worktreeId, sessionId) so they never bleed into the bottom terminal dock; and upgrades Shared Memory with symlink-safe atomic rollback plus .pelago.json v2 per-bot SOUL.md export.',
      summaryZh:
        '全面清零全部 7 份词典、原生系统弹窗、窗口标题及 Windows 桌面快捷方式悬停提示中的历史旧品牌文案；工程模式右侧 AI 助手按 (hostId, worktreeId, sessionId) 严格隔离不再泄漏到底部终端并提供清晰未配置引导；共享记忆升级符号链接安全原子写入与无损一键回滚，并补齐 .pelago.json v2 每员工 SOUL.md 导出。',
      summaryZhHant:
        '全面清零全部 7 份詞典、原生系統彈窗、視窗標題及 Windows 桌面捷徑懸停提示中的歷史舊品牌文案；工程模式右側 AI 助手依 (hostId, worktreeId, sessionId) 嚴格隔離不再洩漏至底部終端並提供清晰未設定引導；共享記憶升級符號連結安全原子寫入與無損一鍵回滾，並補齊 .pelago.json v2 每員工 SOUL.md 匯出。'
    }
  ]
}
