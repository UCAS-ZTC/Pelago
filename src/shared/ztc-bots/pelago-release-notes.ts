import {
  PELAGO_ARCHIVED_RELEASE_NOTES,
  PELAGO_RELEASES_URL,
  type PelagoReleaseHighlight,
  type PelagoReleaseNoteEntry
} from './pelago-release-notes-archive'
import { PELAGO_V009_RELEASE_NOTE } from './pelago-release-notes-v009'
import { PELAGO_V010_RELEASE_NOTE } from './pelago-release-notes-v010'
import { PELAGO_V011_RELEASE_NOTE } from './pelago-release-notes-v011'

export { PELAGO_RELEASES_URL, type PelagoReleaseHighlight, type PelagoReleaseNoteEntry }

export const PELAGO_ISSUES_URL = 'https://github.com/UCAS-ZTC/Pelago/issues'
export const PELAGO_NEW_ISSUE_URL = 'https://github.com/UCAS-ZTC/Pelago/issues/new'

export const PELAGO_RELEASE_NOTES: readonly PelagoReleaseNoteEntry[] = [
  {
    version: '0.1.4',
    tag: 'v0.1.4',
    titleEn: 'Slim & Fast Edition: 183 MB Lighter, Zero-Idle Runtime & Unified Company Desk',
    titleZh: '极速瘦身版：减重 183 MB、零闲置运行时与统一公司工作台',
    titleZhHant: '極速瘦身版：減重 183 MB、零閒置執行期與統一公司工作台',
    descriptionEn:
      'Cuts 183 MB of uncompressed desktop payload and 95.5% of startup chunks (556 -> 25) with zero new dependencies while preserving every core Pelago capability. Moves offline speech and agent-browser CLI to opt-in packaging, trims Chromium and renderer locales to en / zh / zh-Hant, curates Shiki to 55 everyday dev languages, strips Monaco ts.worker, introduces a zero-idle runtime (0 PTY daemons at boot, 60s SQLite worker recycling, 0 outbound cloud requests by default), and unifies the UI on Company Desk with a clear Two-Tier Experience Switch.',
    descriptionZh:
      '零新增依赖完成全链路深度减重：削减 183 MB 未压缩桌面包体积、将主入口启动分块从 556 块压缩至 25 块（-95.5%），同时完整保留 Pelago 全部核心能力。将离线语音原生库与 agent-browser CLI 转为按需打包，裁剪 Chromium 与前端语种至英/简/繁三语，精选 55 门常用 Shiki 语法并剥离 6.6 MB Monaco ts.worker，打造零闲置运行时（开机 0 个常驻终端守护进程、60s SQLite 写线程自动回收、默认零云端外连），并将界面统一收口为 Company Desk 与公司/工程两档模式。',
    descriptionZhHant:
      '零新增相依完成全鏈路深度減重：削減 183 MB 未壓縮桌面包體積、將主入口啟動分塊由 556 塊精簡至 25 塊（-95.5%），同時完整保留 Pelago 全部核心能力。將離線語音原生庫與 agent-browser CLI 轉為按需打包，裁剪 Chromium 與前端語種至英/簡/繁三語，精選 55 門常用 Shiki 語法並剝離 6.6 MB Monaco ts.worker，打造零閒置執行期（開機 0 個常駐終端守護行程、60 秒 SQLite 寫入執行緒自動回收、預設零雲端外連），並將介面統一收口為 Company Desk 與公司/工程兩檔模式。',
    releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.4`,
    highlights: [
      {
        titleEn: '183 MB Uncompressed Diet & Maximum-Compression Installers',
        titleZh: '削减 183 MB 未压缩体积与极致压缩安装包',
        titleZhHant: '削減 183 MB 未壓縮體積與極致壓縮安裝包',
        summaryEn:
          'Excludes unbundled native speech runtime (-55.5 MB, opt-in via PELAGO_BUNDLE_SPEECH=1) and agent-browser CLI (-19.4 MB, opt-in via PELAGO_BUNDLE_AGENT_BROWSER=1) with clear inline Settings guidance. Trims Chromium locales from 55 to 3 (-47.1 MB), renderer JSONs to maintained trilingual overlays (-12.0 MB), foreign-OS ripgrep binaries (-23.5 MB), Shiki from 225 to 55 languages (-7.3 MB, -204 chunks), Monaco ts.worker (-6.6 MB), retired feature-wall animations (-9.2 MB), and test harness / locale bloat (-2.4 MB), paired with maximum release compression.',
        summaryZh:
          '默认移出本地原生语音组件（-55.5 MB，可通过 PELAGO_BUNDLE_SPEECH=1 按需打入）与 agent-browser CLI（-19.4 MB，可通过 PELAGO_BUNDLE_AGENT_BROWSER=1 按需打入）并在设置页给出优雅提示；裁剪 Chromium 语言包 55 → 3（-47.1 MB）、前端翻译包保留英/简/繁三语（-12.0 MB）、移除跨平台冗余 ripgrep（-23.5 MB）、Shiki 225 → 55 门常用语言（-7.3 MB / -204 分块）、移除无用 Monaco ts.worker（-6.6 MB）、旧功能墙动图（-9.2 MB）与测试钩子冗余（-2.4 MB），并开启发布包极限压缩。',
        summaryZhHant:
          '預設移出本機原生語音元件（-55.5 MB，可透過 PELAGO_BUNDLE_SPEECH=1 按需納入）與 agent-browser CLI（-19.4 MB，可透過 PELAGO_BUNDLE_AGENT_BROWSER=1 按需納入）並於設定頁提供清晰引導；裁剪 Chromium 語言包 55 → 3（-47.1 MB）、前端翻譯包保留英/簡/繁三語（-12.0 MB）、移除跨平台冗餘 ripgrep（-23.5 MB）、Shiki 225 → 55 門常用語言（-7.3 MB / -204 分塊）、移除無用 Monaco ts.worker（-6.6 MB）、舊功能牆動圖（-9.2 MB）與測試鉤子冗餘（-2.4 MB），並啟用發佈包極限壓縮。'
      },
      {
        titleEn: '95.5% Fewer Boot Chunks & Lazy Code-Split Surfaces',
        titleZh: '启动分块直降 95.5% 与重型页面按需分块',
        titleZhHant: '啟動分塊直降 95.5% 與重型頁面按需分塊',
        summaryEn:
          'Consolidates renderer boot graph from 556 chunks (10,674 KB) down to 25 chunks (8,833 KB) with strict 4-entry isolation and 0 static cycles. Splits Settings into 9 isolated lazy groups (entry chunk 2,090 KB -> 89.6 KB, -95.7%), splits TaskPage trackers (1,310 KB -> 340.8 KB, -74.0%), lazy-loads Pelago trilingual overlays, decouples WebP mascot assets from the boot store, and defers terminal WebGL addon loading until a terminal actually opens.',
        summaryZh:
          '通过精确 4 入口可达性图将主渲染启动分块从 556 块（10,674 KB）收敛至 25 块（8,833 KB），零静态循环依赖；将设置页拆分为 9 组独立懒加载分块（入口 2,090 KB → 89.6 KB，-95.7%）、任务页按工单源拆分（1,310 KB → 340.8 KB，-74.0%），延迟加载三语覆盖层与宠物静态图，并移除启动期无条件终端 WebGL 预加载。',
        summaryZhHant:
          '透過精確 4 入口可達性圖將主渲染啟動分塊由 556 塊（10,674 KB）收斂至 25 塊（8,833 KB），零靜態循環相依；將設定頁拆分為 9 組獨立延遲載入分塊（入口 2,090 KB → 89.6 KB，-95.7%）、任務頁依工單來源拆分（1,310 KB → 340.8 KB，-74.0%），延遲載入三語覆蓋層與寵物靜態圖，並移除啟動期無條件終端 WebGL 預載。'
      },
      {
        titleEn: 'Zero-Idle Main Runtime & Opt-In Cloud Quarantine',
        titleZh: '零闲置主进程运行时与云端服务默认隔离',
        titleZhHant: '零閒置主行程執行期與雲端服務預設隔離',
        summaryEn:
          'Recycles the desktop SQLite profile-state writer thread after 60s idle, defers local PTY daemon and hook server spawn until first terminal or agent demand (0 daemons on idle boot), stops boot CLI version probe storms, and silences idle port-scanning, PR polling, automation ticks, and diagnostics probes. Quarantines legacy cloud relay, connector, push, marketplace, and telemetry services behind an opt-in Settings -> Advanced -> Cloud Compatibility switch (default OFF, live toggle without restart, 0 outbound cloud requests on boot).',
        summaryZh:
          '桌面主进程 SQLite 写线程闲置 60 秒自动回收；无终端与存活会话时延迟拉起本地 PTY 守护进程与 Hook 服务（开机常驻守护进程数 = 0）；消除开机 CLI 探测风暴并静默空闲端口扫描、PR 轮询、空任务定时心跳与默认诊断探针；旧版云端中继、连接器、推送网关、插件市场与遥测全部隔离至「设置 → 高级 → 云端兼容模式」（默认关闭、免重启热切换，启动与闲置外连云端请求数 = 0）。',
        summaryZhHant:
          '桌面主行程 SQLite 寫入執行緒閒置 60 秒自動回收；無終端與存活工作階段時延遲啟動本機 PTY 守護行程與 Hook 服務（開機常駐守護行程數 = 0）；消除開機 CLI 探測風暴並靜默閒置連接埠掃描、PR 輪詢、空任務排程心跳與預設診斷探針；舊版雲端中繼、連線器、推播閘道、外掛市集與遙測全面隔離至「設定 → 進階 → 雲端相容模式」（預設關閉、免重啟熱切換，啟動與閒置外連雲端請求數 = 0）。'
      },
      {
        titleEn: 'Unified Company Desk Shell, Two-Tier Mode & Slim Mobile Companion',
        titleZh: '统一公司工作台壳层、两档模式与精简移动端协同',
        titleZhHant: '統一公司工作台殼層、兩檔模式與精簡行動端協同',
        summaryEn:
          'Retires the duplicate Classic Rail shell and legacy nag/tour/feature-wall modals to focus on one crisp Company Desk shell. Consolidates mode controls into a clear Two-Tier Experience Switch — Company Mode (default lean) vs Engineering Mode (full Git/Worktree & IDE tools) — with Zen Focus cleanly decoupled as a pure viewport focus toggle. Slims Mobile Companion to lead side-by-side with LAN/Tailscale QR pairing and Pelago IM Bridge (Feishu / Telegram), hiding dead placeholders and cloud upsells unless Cloud Compatibility is enabled.',
        summaryZh:
          '退役重复的 Classic Rail 旧壳层与历史营销/功能墙/打扰弹窗，专注打磨统一 Company Desk 壳层；将复杂开关收口为清晰的「公司模式（默认精简） / 工程模式（完整 Git 与 IDE 工具）」两档切换，并将禅专注正交解耦为纯视口专注开关；精简移动端协同页，默认并排呈现局域网 / Tailscale 扫码直连与飞书 / Telegram 官方 IM 桥，隐藏失效占位符与云端推广卡片。',
        summaryZhHant:
          '退役重複的 Classic Rail 舊殼層與歷史行銷/功能牆/打擾彈窗，專注打磨統一 Company Desk 殼層；將複雜開關收口為清晰的「公司模式（預設精簡） / 工程模式（完整 Git 與 IDE 工具）」兩檔切換，並將禪專注正交解耦為純視口專注開關；精簡行動端協同頁，預設並排呈現區域網路 / Tailscale 掃碼直連與飛書 / Telegram 官方 IM 橋，隱藏失效佔位符與雲端推廣卡片。'
      }
    ]
  },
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
  PELAGO_V011_RELEASE_NOTE,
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
