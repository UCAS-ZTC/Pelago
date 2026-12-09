import {
  PELAGO_ARCHIVED_RELEASE_NOTES,
  PELAGO_RELEASES_URL,
  type PelagoReleaseHighlight,
  type PelagoReleaseNoteEntry
} from './pelago-release-notes-archive'
import { PELAGO_V009_RELEASE_NOTE } from './pelago-release-notes-v009'

export { PELAGO_RELEASES_URL, type PelagoReleaseHighlight, type PelagoReleaseNoteEntry }

export const PELAGO_ISSUES_URL = 'https://github.com/UCAS-ZTC/Pelago/issues'
export const PELAGO_NEW_ISSUE_URL = 'https://github.com/UCAS-ZTC/Pelago/issues/new'

export const PELAGO_RELEASE_NOTES: readonly PelagoReleaseNoteEntry[] = [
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
  {
    version: '0.1.0',
    tag: 'v0.1.0',
    titleEn: 'Model Fabric v1: Encrypted BYOK Pool, Loopback Bridge & Local Magpie',
    titleZh: 'Model Fabric v1：自有密钥池、回环协议桥与本地 Magpie',
    titleZhHant: 'Model Fabric v1：自有金鑰池、迴路協定橋與本機 Magpie',
    descriptionEn:
      'Introduces a pure-TypeScript encrypted BYOK endpoint & multi-key pool, lazy 127.0.0.1 loopback gateway (0 ports on standby), bidirectional Anthropic Messages <-> OpenAI Chat IR translation, OpenAI Responses and Gemini pass-through, Order failover with 429/5xx cooldown, model-first two-axis employee picker, reported uncached token & cache-creation ledger, first-class read-only local Magpie preset, and zero-key .pelago.json provider snapshots.',
    descriptionZh:
      '原生内置纯 TypeScript 加密自有端点与多密钥池、按需监听 127.0.0.1 的回环网关（待机零端口占用）、Anthropic Messages ↔ OpenAI Chat 双向规范 IR 互转、OpenAI Responses / Gemini 同协议透传、首字节前 Order 顺序故障转移、AI 员工模型优先双轴选择器、精确未缓存 Token/缓存创建账本、只读本地 Magpie 互联预设，以及 .pelago.json 零密钥供应商元数据快照。',
    descriptionZhHant:
      '原生內建純 TypeScript 加密自有端點與多金鑰池、按需監聽 127.0.0.1 的迴路閘道（待命零連接埠佔用）、Anthropic Messages ↔ OpenAI Chat 雙向規範 IR 互轉、OpenAI Responses / Gemini 同協定透傳、首個位元組前 Order 順序容錯移轉、AI 員工模型優先雙軸選擇器、精確未快取 Token/快取建立帳本、唯讀本機 Magpie 互連預設，以及 .pelago.json 零金鑰供應商中繼資料快照。',
    releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.0`,
    highlights: [
      {
        titleEn: 'Custom Endpoints, 14 Presets & Encrypted Multi-Key Vault',
        titleZh: '自定义端点、14 套预设与静态加密多密钥库',
        titleZhHant: '自訂端點、14 套預設與靜態加密多金鑰庫',
        summaryEn:
          'Manage BYOK URLs and ordered API key pools inside Shared Brain -> Model Routing with crash-safe backup recovery, OS keyring encryption isolated outside employee homes, live canonical URL normalization preview, FakeIP-aware SSRF protection (blocking cloud IMDS unconditionally), and DNS-pinned direct dialing.',
        summaryZh:
          '在共享大脑 → 模型路由中统一管理自定义端点与顺序密钥池：支持崩溃安全备份恢复、独立于员工目录的系统钥匙串静态加密、Base URL 规范化实时预览、FakeIP 感知 SSRF 防护（无条件拦截云元数据地址）与 DNS 固定直连。',
        summaryZhHant:
          '於共享大腦 → 模型路由統一管理自訂端點與順序金鑰池：支援當機安全備份還原、獨立於員工目錄的系統鑰匙圈靜態加密、Base URL 正規化即時預覽、FakeIP 感知 SSRF 防護（一律封鎖雲端中繼資料位址）與 DNS 固定直連。'
      },
      {
        titleEn: 'First-Class Read-Only Local Magpie Preset',
        titleZh: '一等公民本地 Magpie 只读互联预设',
        titleZhHant: '一等公民本機 Magpie 唯讀互連預設',
        summaryEn:
          'One-click detection for local Magpie on 127.0.0.1:3425 (configurable port & optional bearer token), /v1/models scanning (up to 500 models), and automatic Route group badges for group/* entries without touching Magpie configuration or process lifecycle.',
        summaryZh:
          '一键探测本地 127.0.0.1:3425 Magpie 网关（支持自定义端口与可选令牌），自动扫描 /v1/models（单次最多 500 个模型）并将 group/* 标记为路由组徽章；严格只读 HTTP 桥接，绝不修改 Magpie 配置或接管其进程。',
        summaryZhHant:
          '一鍵偵測本機 127.0.0.1:3425 Magpie 閘道（支援自訂連接埠與選填權杖），自動掃描 /v1/models（單次最多 500 個模型）並將 group/* 標記為路由群組徽章；嚴格唯讀 HTTP 橋接，絕不修改 Magpie 設定或接管其行程。'
      },
      {
        titleEn: 'Lazy Loopback Gateway, Bidirectional IR & Order Failover',
        titleZh: '按需回环网关、双向协议互转与顺序故障转移',
        titleZhHant: '按需迴路閘道、雙向協定互轉與順序容錯移轉',
        summaryEn:
          'Starts only for managed sessions on 127.0.0.1:0 with 4 security locks (loopback-only, reject any Origin, single exact Host, timing-safe ephemeral token). Translates Anthropic Messages <-> OpenAI Chat streaming SSE & tool calls (including DeepSeek R1 reasoning_content and thinking signatures), passes through OpenAI Responses & Gemini, learns auth headers safely, and fails over keys before the first byte on 429/5xx.',
        summaryZh:
          '仅在托管会话启动时按需监听 127.0.0.1:0，强制 4 道安全锁（仅回环、拒收 Origin、精确 Host、常量时间临时令牌）；完整支持 Anthropic ↔ OpenAI Chat 流式 SSE 与并行工具调用互转（含 DeepSeek R1 reasoning_content 与思考签名）、Responses/Gemini 同协议透传、鉴权头自动学习与首字节前 429/5xx 顺序冷却切换。',
        summaryZhHant:
          '僅於託管工作階段啟動時按需監聽 127.0.0.1:0，強制 4 道安全鎖（僅迴路、拒收 Origin、精確 Host、常數時間暫時權杖）；完整支援 Anthropic ↔ OpenAI Chat 串流 SSE 與並行工具呼叫互轉（含 DeepSeek R1 reasoning_content 與思考簽章）、Responses/Gemini 同協定透傳、驗證標頭自動學習與首個位元組前 429/5xx 順序冷卻切換。'
      },
      {
        titleEn: 'Model-First Two-Axis Employee Picker & Isolated Launch',
        titleZh: 'AI 员工模型优先双轴选择器与隔离启动接线',
        titleZhHant: 'AI 員工模型優先雙軸選擇器與隔離啟動接線',
        summaryEn:
          'Select custom provider or Magpie models first across New Employee, Employee Settings, and the Org Chart Inspector, with a collapsible Execution Harness selector that auto-matches compatible CLIs (claude, codex, antigravity) and honestly labels closed-subscription or unverified CLIs as Native only. Injects per-child env variables with zero dotfile mutation and revokes tokens deterministically by spawn token and fence.',
        summaryZh:
          '在新建员工、员工设置与组织架构检查器中统一采用模型优先双轴选择，次级可收合执行底座自动匹配兼容 CLI（claude、codex、antigravity），对闭源订阅及未验证 CLI 诚实标注仅原生；仅向单次子进程注入隔离环境变量（零全局 dotfile 修改），并按 spawnToken 与 fence 确定性吊销令牌。',
        summaryZhHant:
          '於新增員工、員工設定與組織架構檢查器統一採用模型優先雙軸選擇，次級可收合執行底座自動配對相容 CLI（claude、codex、antigravity），對閉源訂閱及未驗證 CLI 誠實標註僅原生；僅向單次子行程注入隔離環境變數（零全域 dotfile 修改），並依 spawnToken 與 fence 確定性撤銷權杖。'
      },
      {
        titleEn: 'Reported Token Ledger, CNY->USD Converter & Zero-Key Snapshots',
        titleZh: '精确 Token 账本、人民币/美元换算与零密钥快照',
        titleZhHant: '精確 Token 帳本、人民幣/美元換算與零金鑰快照',
        summaryEn:
          'Records uncached input tokens and cache_creation_tokens without draining native subscription quota, suppresses duplicate chars/4 estimates after proxy telemetry settles, adds an inline CNY -> USD pricing converter, and exports/imports zero-key .pelago.json provider metadata while preserving existing local keys on replace.',
        summaryZh:
          '严格记录未缓存输入 Token 与 cache_creation_tokens，绝不扣减原生订阅配额，实测落盘后自动抑制 chars/4 估算重复记账；内置人民币 → 美元实时定价换算器；.pelago.json 快照仅导出零密钥供应商元数据并在 replace 模式下保留本地既有加密密钥。',
        summaryZhHant:
          '嚴格記錄未快取輸入 Token 與 cache_creation_tokens，絕不扣減原生訂閱配額，實測落盤後自動抑制 chars/4 估算重複記帳；內建人民幣 → 美元即時定價換算器；.pelago.json 快照僅匯出零金鑰供應商中繼資料，並於 replace 模式下保留本機既有加密金鑰。'
      }
    ]
  },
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
