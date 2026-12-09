import {
  PELAGO_ARCHIVED_RELEASE_NOTES,
  PELAGO_RELEASES_URL,
  type PelagoReleaseHighlight,
  type PelagoReleaseNoteEntry
} from './pelago-release-notes-archive'
import { PELAGO_V009_RELEASE_NOTE } from './pelago-release-notes-v009'
import { PELAGO_V010_RELEASE_NOTE } from './pelago-release-notes-v010'

export { PELAGO_RELEASES_URL, type PelagoReleaseHighlight, type PelagoReleaseNoteEntry }

export const PELAGO_ISSUES_URL = 'https://github.com/UCAS-ZTC/Pelago/issues'
export const PELAGO_NEW_ISSUE_URL = 'https://github.com/UCAS-ZTC/Pelago/issues/new'

export const PELAGO_RELEASE_NOTES: readonly PelagoReleaseNoteEntry[] = [
  {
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
  },
  {
    version: '0.1.2',
    tag: 'v0.1.2',
    titleEn: 'Pelago Direct: Zero-CLI Built-In HTTP Agent & 5-Layer Provider Routing',
    titleZh: 'Pelago Direct：零 CLI 内置 HTTP 智能体与 5 层供应商路由',
    titleZhHant: 'Pelago Direct：零 CLI 內建 HTTP 智慧體與 5 層供應商路由',
    descriptionEn:
      'Introduces Pelago Direct (pelago-direct), a pure-TypeScript zero-CLI built-in HTTP agent backed by in-process streamIr/completeIrText with zero loopback ports bound, 8 sandboxed Tier-B tools, journal-replay crash recovery, and unblocked zero-CLI onboarding. Adds first-class 5-layer providerId routing, a zero-CLI --no-tools HTTP subrun & handoff fast path, and 6 Model Fabric v2 hardening fixes.',
    descriptionZh:
      '正式推出纯 TypeScript、零外部 CLI 依赖的内置 HTTP 智能体 Pelago Direct（pelago-direct）：进程内直连 streamIr/completeIrText（零回环端口占用）、内置 8 个沙箱 Tier-B 工具、基于会话日志回放的零句柄恢复与零 CLI 新装畅通体验；同步升级 5 层 providerId 模型路由、零 CLI --no-tools HTTP 子任务与摘要快通道，并完成 6 项 Model Fabric v2 加固。',
    descriptionZhHant:
      '正式推出純 TypeScript、零外部 CLI 相依的內建 HTTP 智慧體 Pelago Direct（pelago-direct）：行程內直連 streamIr/completeIrText（零迴路連接埠佔用）、內建 8 個沙箱 Tier-B 工具、基於工作階段日誌回放的零控制代碼還原與零 CLI 新裝暢通體驗；同步升級 5 層 providerId 模型路由、零 CLI --no-tools HTTP 子任務與摘要快通道，並完成 6 項 Model Fabric v2 加固。',
    releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.2`,
    highlights: [
      {
        titleEn: 'Pelago Direct Zero-CLI Built-In HTTP Agent (0 Ports Bound)',
        titleZh: 'Pelago Direct 零 CLI 内置 HTTP 智能体（零端口占用）',
        titleZhHant: 'Pelago Direct 零 CLI 內建 HTTP 智慧體（零連接埠佔用）',
        summaryEn:
          'Chat-only 24th agent running directly over in-process streamIr/completeIrText without scanning PATH, launching PTYs, or binding loopback ports. Shares Model Fabric 4x4 IR, rate-limit cooldowns, cache affinity, Gemini thought signatures, DNS-pinned SSRF protection, and CLI-free generateText chat naming.',
        summaryZh:
          '第 24 类纯聊天内置执行底座，不扫描 PATH、不启动 PTY、不监听回环端口；进程内共享 Model Fabric 4×4 协议 IR、限流冷却、缓存亲和、Gemini 思考签名、DNS 固定 SSRF 防护与免 CLI 自动对话命名，新装只需填入 API Key 或连接 Ollama 即可开箱使用。',
        summaryZhHant:
          '第 24 類純聊天內建執行底座，不掃描 PATH、不啟動 PTY、不監聽迴路連接埠；行程內共享 Model Fabric 4×4 協定 IR、限流冷卻、快取親和、Gemini 思考簽章、DNS 固定 SSRF 防護與免 CLI 自動對話命名，新裝只需填入 API Key 或連線 Ollama 即可開箱使用。'
      },
      {
        titleEn: '8 Sandboxed Tier-B Tools, CAS Approvals & Journal-Replay Recovery',
        titleZh: '8 个 Tier-B 沙箱工具、CAS 审批与日志回放恢复',
        titleZhHant: '8 個 Tier-B 沙箱工具、CAS 審批與日誌回放還原',
        summaryEn:
          'Ships read_file, list_files, grep, write_file, edit_file (with unified diff cards), delete_file, run_shell (with terminationBarrier and sealed env stripping all vendor and vault keys including disabled keys), and ask_user_question. Strict launchDirectory confinement (O_NOFOLLOW, Windows ADS/reserved name guards), dual-layer secret scrubbing, merged Company/Dept/Bot budget caps, and zero-handle journal replay recovery.',
        summaryZh:
          '内置 read_file、list_files、grep、write_file、edit_file（生成统一 Diff 卡片）、delete_file、run_shell（进程树回收 + 剥离全部供应商及密钥库明文含已禁用密钥）与 ask_user_question；严格限制 launchDirectory 路径边界与双层密钥脱敏，支持 ask/accept-edits/full-access/plan 与只读模式、三层合并预算硬锁及无外部句柄日志回放恢复。',
        summaryZhHant:
          '內建 read_file、list_files、grep、write_file、edit_file（產生統一 Diff 卡片）、delete_file、run_shell（行程樹回收 + 剝離全部供應商及金鑰庫明文含已停用金鑰）與 ask_user_question；嚴格限制 launchDirectory 路徑邊界與雙層金鑰去識別化，支援 ask/accept-edits/full-access/plan 與唯讀模式、三層合併預算硬鎖及無外部控制代碼日誌回放還原。'
      },
      {
        titleEn: '5-Layer providerId Routing & Zero-CLI --no-tools HTTP Fast Path',
        titleZh: '5 层 providerId 路由与零 CLI --no-tools HTTP 快通道',
        titleZhHant: '5 層 providerId 路由與零 CLI --no-tools HTTP 快通道',
        summaryEn:
          'Projects ready Model Fabric providers and Route Groups (max effective tier across healthy targets) into the routing catalog, supports providerId@model scoped overrides, CLI --provider, same-harness cross-provider 429 failover, diff-gated governance rollbacks, BYOK/Group badges on policy slots, and in-process completeIrText execution for --no-tools subruns and handoff checkpoints.',
        summaryZh:
          '将就绪的供应商与路由组（按健康目标取最高档位）投影进路由目录，支持 providerId@model 作用域覆盖、CLI --provider、同底座跨供应商 429 故障切换、治理回滚 diff 门控与策略槽位徽章；无工具隔离子任务与 Tier 3 语义检查点摘要直走进程内 HTTP 快通道。',
        summaryZhHant:
          '將就緒的供應商與路由群組（依健康目標取最高檔位）投影進路由目錄，支援 providerId@model 作用域覆寫、CLI --provider、同底座跨供應商 429 容錯移轉、治理回滾 diff 閘門與策略槽位徽章；無工具隔離子任務與 Tier 3 語意檢查點摘要直走行程內 HTTP 快通道。'
      },
      {
        titleEn: 'Six Model Fabric v2 Hardening & Stability Fixes',
        titleZh: '六项 Model Fabric v2 安全与稳定性加固',
        titleZhHant: '六項 Model Fabric v2 安全與穩定性加固',
        summaryEn:
          'Defaults .pelago.json private-network provider import to opt-in off, preserves modelFabric on next-turn restore, keeps zero circular imports, replaces CRUD CLI version probe storms with targeted provider-change events, refines Route Group Pace tie-breaking with X-Should-Retry: false on exhausted 429, blocks disabled models, and wires Model Fabric into the continuation picker.',
        summaryZh:
          '.pelago.json 导入私有网络端点默认关闭并需显式勾选；next-turn 恢复保留 modelFabric；保持零循环导入并以定向事件刷新目录避免外部 CLI 探测风暴；优化路由组 Pace 决胜并在耗尽 429 附带 X-Should-Retry: false；严格拦截禁用模型并补全续聊弹窗 Model Fabric 接线。',
        summaryZhHant:
          '.pelago.json 匯入私人網路端點預設關閉並需明確勾選；next-turn 還原保留 modelFabric；保持零循環匯入並以定向事件重新整理目錄避免外部 CLI 探測風暴；最佳化路由群組 Pace 決勝並於耗盡 429 附帶 X-Should-Retry: false；嚴格攔截停用模型並補全續聊彈窗 Model Fabric 接線。'
      }
    ]
  },
  {
    version: '0.1.1',
    tag: 'v0.1.1',
    titleEn: 'Model Fabric v2: 4x4 Protocol IR, Smart Routing, Route Groups & Inline Switchers',
    titleZh: 'Model Fabric v2：四协议全矩阵互转、智能路由、路由组与内联切换',
    titleZhHant: 'Model Fabric v2：四協定全矩陣互轉、智慧路由、路由群組與內嵌切換',
    descriptionEn:
      'Upgrades Model Fabric to a pure-TypeScript 4x4 hub-and-spoke canonical IR across Anthropic Messages, OpenAI Chat, OpenAI Responses, and Gemini; adds official HTTP rate-limit header ingestion, SQLite-persisted 5m/1h prompt-cache affinity with 2x Anthropic 1h cache billing, Order/Rotate/Smart/Pace multi-key scheduling, cross-provider Route Groups (including Cheapest), and dedicated inline Model Fabric / Custom Models switchers across workspace chats, Employee Home Chats, and new-tab launchers.',
    descriptionZh:
      '将 Model Fabric 升级为纯 TypeScript 4×4 星型规范 IR，打通 Anthropic Messages、OpenAI Chat、OpenAI Responses 与 Gemini 任意流式互转；新增官方限流响应头解析、SQLite 持久化 5m/1h 缓存亲和与 Anthropic 1h 缓存 2× 精确计费、Order/Rotate/Smart/Pace 多密钥调度、跨供应商路由组（含 Cheapest 最省成本），以及普通工作区对话、员工主对话与新建标签菜单中的专属内联切换器。',
    descriptionZhHant:
      '將 Model Fabric 升級為純 TypeScript 4×4 星型規範 IR，打通 Anthropic Messages、OpenAI Chat、OpenAI Responses 與 Gemini 任意串流互轉；新增官方限流回應標頭解析、SQLite 持久化 5m/1h 快取親和與 Anthropic 1h 快取 2× 精確計費、Order/Rotate/Smart/Pace 多金鑰排程、跨供應商路由群組（含 Cheapest 最省成本），以及一般工作區對話、員工主對話與新增分頁選單中的專屬內嵌切換器。',
    releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.1`,
    highlights: [
      {
        titleEn: '4-Dialect Hub-and-Spoke IR & Full 4x4 SSE Streaming Bridge',
        titleZh: '四协议星型规范 IR 与全 4×4 SSE 流式互转',
        titleZhHant: '四協定星型規範 IR 與全 4×4 SSE 串流互轉',
        summaryEn:
          'Unlocks Claude, Codex, and Antigravity across all 4 official dialects with zero protocol lock badges. Supports Codex Responses HTTP SSE fallback (with custom_tool_call JSON wrapping), Gemini FIFO tool-call pairing, bounded per-session thought signature LRU replay, synthetic /v1beta/models metadata, strict %3A path checks, and safe omission of non-Google remote media URLs with zero server-side fetching.',
        summaryZh:
          '全面解锁 Claude、Codex 与 Antigravity 对四大官方协议的任意组合调用并移除旧版协议锁定标签；支持 Codex Responses HTTP SSE 安全回退与 custom_tool_call 双向包装、Gemini 工具调用 FIFO 配对、有界会话思考签名 LRU 回放、合成 /v1beta/models 端点与严格路径防穿越，自动省略非 Google 外链媒体以杜绝服务端 SSRF 拉取。',
        summaryZhHant:
          '全面解鎖 Claude、Codex 與 Antigravity 對四大官方協定的任意組合呼叫並移除舊版協定鎖定標籤；支援 Codex Responses HTTP SSE 安全退回與 custom_tool_call 雙向包裝、Gemini 工具呼叫 FIFO 配對、有界工作階段思考簽章 LRU 回放、合成 /v1beta/models 端點與嚴格路徑防穿越，自動略過非 Google 外連媒體以杜絕伺服器端 SSRF 擷取。'
      },
      {
        titleEn: 'Official Rate-Limit Headers & Persisted 5m/1h Cache Affinity',
        titleZh: '官方限流响应头解析与持久化 5m/1h 缓存亲和',
        titleZhHant: '官方限流回應標頭解析與持久化 5m/1h 快取親和',
        summaryEn:
          'ReDoS-safe ingestion of Retry-After, retry-after-ms, Anthropic paired input-tokens and unified 5h/7d windows, and OpenAI Go-style durations for preemptive cooldowns. Persists measured 5m/1h prompt-cache affinity in SQLite WAL (2,048-entry LRU, lazy flush, 24-hex SHA-256 prefix hash only, zero prompt text saved) and bills Anthropic 1h ephemeral cache writes at 2x input rate.',
        summaryZh:
          '防 ReDoS 原生解析 Retry-After、retry-after-ms、Anthropic 配对与 unified 5h/7d 窗口头及 OpenAI Go 时长格式，在耗尽前主动冷却；通过 SQLite WAL 持久化 5m/1h 缓存亲和（2048 项 LRU 懒刷盘，prefix 仅存 24 位 SHA-256 哈希，不落盘任何提示词明文），并将 Anthropic 1h 临时缓存创建精确按 2× 输入单价入账。',
        summaryZhHant:
          '防 ReDoS 原生解析 Retry-After、retry-after-ms、Anthropic 配對與 unified 5h/7d 視窗標頭及 OpenAI Go 時長格式，於耗盡前主動冷卻；透過 SQLite WAL 持久化 5m/1h 快取親和（2048 項 LRU 延遲寫入，prefix 僅存 24 位 SHA-256 雜湊，不寫入任何提示詞明文），並將 Anthropic 1h 暫時快取建立精確依 2× 輸入單價入帳。'
      },
      {
        titleEn: 'Order / Rotate / Smart / Pace Key Routing & Cross-Provider Route Groups',
        titleZh: '多密钥智能调度与跨供应商路由组（Cheapest）',
        titleZhHant: '多金鑰智慧排程與跨供應商路由群組（Cheapest）',
        summaryEn:
          'Adds Order, Rotate, Smart (headroom, EWMA TTFB, in-flight load, decayed errors), and Pace (at most one bounded <= 5s cancellable wait when all candidates are near empty). Create zero-key cross-provider Route Groups with Cheapest cost routing (local = $0, warm-cache discount, unpriced cloud last) and automatic pre-first-byte failover across protocols, fully synced in .pelago.json snapshots.',
        summaryZh:
          '支持 Order（顺序）、Rotate（轮询）、Smart（限流余量 + EWMA 首字节延迟 + 并发负载 + 衰减错误率）与 Pace（全员低余量时至多 1 次 <= 5s 可取消平滑等待）；新增无密钥跨供应商路由组与 Cheapest 最省成本策略（本地计 $0、计入热缓存折扣、未定价云端靠后），支持跨协议自动故障转移与 .pelago.json 零密钥快照同步。',
        summaryZhHant:
          '支援 Order（順序）、Rotate（輪詢）、Smart（限流餘量 + EWMA 首個位元組延遲 + 併發負載 + 衰減錯誤率）與 Pace（全員低餘量時至多 1 次 <= 5s 可取消平滑等待）；新增無金鑰跨供應商路由群組與 Cheapest 最省成本策略（本機計 $0、計入熱快取折扣、未定價雲端排後），支援跨協定自動容錯移轉與 .pelago.json 零金鑰快照同步。'
      },
      {
        titleEn: 'Unified Session Seam & Inline Workspace / Employee Switchers',
        titleZh: '统一会话级路由通路与全场景内联切换器',
        titleZhHant: '統一工作階段路由通路與全場景內嵌切換器',
        summaryEn:
          'Adds tri-state session modelFabric routing (explicit, native opt-out, inherit) with capability gating for older remote hosts, atomic lease-checked runtimeFence bumps, token revocation, and native handle-pool isolation. Mounts a dedicated provider-first Model Fabric / Custom Models collapsible section in regular workspace chats, Employee Home Chats, and the workspace + new-tab menu without writing workspace runs to the company FinOps ledger.',
        summaryZh:
          '引入三态会话级 modelFabric 字段与远端主机能力位门控，通过原子 lease 校验推进 runtimeFence、吊销旧令牌并隔离原生句柄池；在普通工作区对话、员工主对话输入框切换弹窗与工作区 + 新建标签菜单中新增专属供应商优先「Model Fabric / 自定义模型」折叠分区，且工作区会话绝不写入公司 FinOps 账本。',
        summaryZhHant:
          '引入三態工作階段 modelFabric 欄位與遠端主機能力位元閘門，透過原子 lease 檢核推進 runtimeFence、撤銷舊權杖並隔離原生控制代碼池；於一般工作區對話、員工主對話輸入框切換彈窗與工作區 + 新增分頁選單新增專屬供應商優先「Model Fabric / 自訂模型」收合分區，且工作區工作階段絕不寫入公司 FinOps 帳本。'
      }
    ]
  },
  PELAGO_V010_RELEASE_NOTE,
  PELAGO_V009_RELEASE_NOTE,
  ...PELAGO_ARCHIVED_RELEASE_NOTES
] as const

export function getPelagoReleaseNote(version: string): PelagoReleaseNoteEntry | null {
  const normalized = version.trim().replace(/^v/i, '')
  return PELAGO_RELEASE_NOTES.find((entry) => entry.version === normalized) ?? null
}

export function getLatestPelagoReleaseNote(): PelagoReleaseNoteEntry {
  return PELAGO_RELEASE_NOTES[0]
}
