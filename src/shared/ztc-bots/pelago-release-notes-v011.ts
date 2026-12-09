import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V011_RELEASE_NOTE: PelagoReleaseNoteEntry = {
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
}
