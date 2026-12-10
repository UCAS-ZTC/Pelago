import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V013_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.3',
  tag: 'v0.1.3',
  titleEn: 'Bidirectional IM Remote Control Bridge (Feishu & Telegram)',
  titleZh: '官方双向 IM 远程指挥桥（飞书长连接与 Telegram 长轮询）',
  titleZhHant: '官方雙向 IM 遠端指揮橋（飛書長連線與 Telegram 長輪詢）',
  descriptionEn:
    'Control your desktop Pelago company directly from Feishu/Lark and Telegram 1-on-1 DMs using pure-TypeScript official outbound protocols with zero public IP, zero reverse proxy, and zero new npm dependencies. Ships CSPRNG 6-digit P2P pairing, 7 zero-token slash commands, natural-language employee chat with exact reply correlation, real-time bidirectional Desktop <-> IM approvals for both company governance proposals and inline agent tool prompts, 5 built-in zero-token push notifications, the 7th Event Engine action notify_im, and China-friendly Telegram system proxy & mirror support.',
  descriptionZh:
    '内置纯 TypeScript、零新增外部依赖的官方双向 IM 远程指挥桥：支持飞书/Lark 官方 WebSocket 长连接与 Telegram 官方 Bot API 长轮询，无需公网 IP、域名或第三方中转。涵盖 6 位随机一次性私聊配对、7 条零 Token 指挥指令、自然语言对话与精确回执关联、公司治理提案与 Agent 工具权限的桌面 ↔ 手机实时双向审批同步、5 项内置零 Token 推送开关、事件引擎第 7 类动作 notify_im，以及国内网络友好的 Telegram 系统代理复用与反代镜像支持。',
  descriptionZhHant:
    '內建純 TypeScript、零新增外部相依的官方雙向 IM 遠端指揮橋：支援飛書/Lark 官方 WebSocket 長連線與 Telegram 官方 Bot API 長輪詢，無需公網 IP、網域或第三方中繼。涵蓋 6 位隨機一次性私訊配對、7 條零 Token 指揮指令、自然語言對話與精確回執關聯、公司治理提案與 Agent 工具權限的桌面 ↔ 手機即時雙向審批同步、5 項內建零 Token 推播開關、事件引擎第 7 類動作 notify_im，以及支援系統代理沿用與鏡像站的 Telegram 連線。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.3`,
  highlights: [
    {
      titleEn: 'Zero-Dependency Official Feishu Long Connection & Telegram Long Polling',
      titleZh: '零依赖官方飞书长连接与 Telegram 长轮询',
      titleZhHant: '零相依官方飛書長連線與 Telegram 長輪詢',
      summaryEn:
        'Pure-TypeScript Feishu/Lark pbbp2 Protobuf WebSocket long connection (Card JSON 2.0 + card.action.trigger + PATCH in-place updates) and Telegram Bot API long polling (getMe, deleteWebhook, setMyCommands, getUpdates, HTML cards, editMessageText, answerCallbackQuery). Zero network overhead when disabled, automatic power-resume wake reconnect, and desktop system proxy plus SSRF-guarded custom mirror support for Telegram.',
      summaryZh:
        '纯 TypeScript 实现飞书/Lark 官方 pbbp2 Protobuf 长连接（Card JSON 2.0 卡片与就地 PATCH 刷新）及 Telegram 官方长轮询（自动 deleteWebhook、注册命令菜单、HTML 卡片与回调应答）；默认关闭零后台开销，支持休眠唤醒自动重连及 Telegram 桌面系统代理（Clash/v2rayN/Surge）与受 SSRF 保护的自定义镜像地址。',
      summaryZhHant:
        '純 TypeScript 實作飛書/Lark 官方 pbbp2 Protobuf 長連線（Card JSON 2.0 卡片與就地 PATCH 更新）及 Telegram 官方長輪詢（自動 deleteWebhook、註冊指令選單、HTML 卡片與回呼回應）；預設關閉零背景開銷，支援休眠喚醒自動重連及 Telegram 桌面系統代理與受 SSRF 保護的自訂鏡像位址。'
    },
    {
      titleEn: '6-Digit P2P Owner Pairing, OS Vault Sealing & 7 Zero-Token Commands',
      titleZh: '6 位随机私聊配对、钥匙串隔离加密与 7 条零 Token 指令',
      titleZhHant: '6 位隨機私訊配對、鑰匙圈隔離加密與 7 條零 Token 指令',
      summaryEn:
        'Single-use 6-digit CSPRNG pairing codes (/pair <code>, 5-minute TTL, global lockout after 5 failures, timingSafeEqual) bind exclusively to 1-on-1 owner DMs while silently ignoring group chats. Secrets stay sealed in the OS keyring outside employee homes and scrubbed from all shells, snapshots, and replies. Run /status, /briefing [daily|weekly], /approvals, /to <bot>, /stop [bot], /model [bot] [spec], and /help with zero LLM tokens, or chat naturally with exact opener-correlated replies.',
      summaryZh:
        '通过 5 分钟有效的一次性 6 位随机配对码（/pair，5 次失败全局作废、常量时间比对）绑定唯一所有者 1 对 1 私聊，群聊静默忽略；密钥存入系统钥匙串并与员工目录隔离，在 Shell、快照与错误回传中全面脱敏。支持 /status、/briefing、/approvals、/to、/stop、/model、/help 七条零 Token 指令与精确会话回执关联的自然语言指挥。',
      summaryZhHant:
        '透過 5 分鐘有效的一次性 6 位隨機配對碼（/pair，5 次失敗全域作廢、常數時間比對）綁定唯一擁有者 1 對 1 私訊，群組靜默忽略；金鑰存於系統鑰匙圈並與員工目錄隔離，於 Shell、快照與錯誤回傳全面去識別化。支援 /status、/briefing、/approvals、/to、/stop、/model、/help 七條零 Token 指令與精確回執關聯的自然語言指揮。'
    },
    {
      titleEn: 'Real-Time Bidirectional Desktop <-> IM Dual Approvals',
      titleZh: '治理提案与工具权限实时双向同步审批（桌面 ↔ IM）',
      titleZhHant: '治理提案與工具權限即時雙向同步審批（桌面 ↔ IM）',
      summaryEn:
        'Unifies both Company Governance Proposals and Inline Agent Tool Approvals / Single-Choice Questions over one bounded short-token callback registry. Approving or rejecting from Feishu Card 2.0 or Telegram inline buttons immediately resolves the live desktop prompt and updates all mirrored IM cards in place; resolving on desktop updates IM cards in real time so stale buttons never double-execute.',
      summaryZh:
        '统一接管公司治理提案与 Agent 工具权限/单选提问两类审批：在飞书卡片或 Telegram 内联按钮一键批准/拒绝后，桌面端实时放行并就地刷新多端卡片为已决状态；在桌面端处理后 IM 卡片同步变为已处理，杜绝重复触发。',
      summaryZhHant:
        '統一接管公司治理提案與 Agent 工具權限/單選提問兩類審批：於飛書卡片或 Telegram 內嵌按鈕一鍵核准/駁回後，桌面端即時放行並就地更新多端卡片為已決狀態；於桌面端處理後 IM 卡片同步更新為已處理，杜絕重複觸發。'
    },
    {
      titleEn: '5 Built-In Zero-Token Pushes, Event Action notify_im & IM Channels UI',
      titleZh: '5 项零 Token 主动推送、notify_im 事件动作与 IM 通道工作台',
      titleZhHant: '5 項零 Token 主動推播、notify_im 事件動作與 IM 通道工作台',
      summaryEn:
        'Configure Feishu and Telegram directly under Automations -> Integrations -> IM Channels (with a quick discovery card on Mobile Companion). Includes 5 per-channel zero-token push toggles (governance, inline tools, fail-fast/stall alerts, delegation summaries, scheduled digests) plus the 7th Event Engine action notify_im (zero schema migration, logical owner_dm target, subordinate-route governance guard, and zero-secret .pelago.json snapshots).',
      summaryZh:
        '在自动化 → 工具与集成 → IM 通道中一站式配置飞书与 Telegram（手机端协同页面附带快捷跳转入口），内置 5 项分通道零 Token 主动推送开关（治理提案、工具审批、失败/停滞告警、委派汇总、定时简报）与事件引擎第 7 类动作 notify_im（零数据库迁移、逻辑目标 owner_dm、受下级规则治理护栏保护且零密钥快照同步）。',
      summaryZhHant:
        '於自動化 → 工具與整合 → IM 通道一站式設定飛書與 Telegram（行動端協同頁面附帶快捷跳轉入口），內建 5 項分通道零 Token 主動推播開關（治理提案、工具審批、失敗/停滯告警、委派彙報、排程簡報）與事件引擎第 7 類動作 notify_im（零資料庫遷移、邏輯目標 owner_dm、受下屬規則治理護欄保護且零金鑰快照同步）。'
    }
  ]
}
