import {
  PELAGO_ARCHIVED_RELEASE_NOTES,
  PELAGO_RELEASES_URL,
  type PelagoReleaseHighlight,
  type PelagoReleaseNoteEntry
} from './pelago-release-notes-archive'

export { PELAGO_RELEASES_URL, type PelagoReleaseHighlight, type PelagoReleaseNoteEntry }

export const PELAGO_ISSUES_URL = 'https://github.com/UCAS-ZTC/Pelago/issues'
export const PELAGO_NEW_ISSUE_URL = 'https://github.com/UCAS-ZTC/Pelago/issues/new'

export const PELAGO_RELEASE_NOTES: readonly PelagoReleaseNoteEntry[] = [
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
  {
    version: '0.0.9',
    tag: 'v0.0.9',
    titleEn: 'Operating Cadence, Redacted Snapshots & Batch C Polish',
    titleZh: '公司运营节律、脱敏快照与批次 C 精品收口',
    titleZhHant: '公司營運節律、去識別化快照與批次 C 精品收口',
    descriptionEn:
      'Adds zero-token 24h morning and 7d weekly operating digests, pinned and reorderable Briefing cards, owner-only FinOps tier-cap ROI insights, optional starter roles across all 3 company blueprints, localized first-run shared seeds, redacted .pelago.json company snapshot export/import, Batch C dialog & dark-theme polish, recent workspace quick cards, trilingual i18n completion, and the v0.1.0 account isolation audit.',
    descriptionZh:
      '新增零 Token 24 小时晨报/7 天周报生成器、简报卡片置顶分区与自定义排序、仅创始人可执行的 FinOps 降本 ROI 建议、3 套公司蓝图可选起步员工岗位、三语首次共享宪章/记忆种子、.pelago.json 脱敏公司快照导入导出、批次 C 弹窗与暗色浮层打磨、项目空态最近工作区快捷卡、三语词条收尾及 v0.1.0 账号解耦审计文档。',
    descriptionZhHant:
      '新增零 Token 24 小時晨報/7 天週報產生器、簡報卡片釘選分區與自訂排序、僅創辦人可執行的 FinOps 降本 ROI 建議、3 套公司藍圖可選起步員工崗位、三語首次共享憲章/記憶種子、.pelago.json 去識別化公司快照匯入匯出、批次 C 彈窗與暗色浮層打磨、專案空態最近工作區快捷卡、三語詞條收尾及 v0.1.0 帳號解耦稽核文件。',
    releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.0.9`,
    highlights: [
      {
        titleEn: 'Zero-Token Operating Digests (24h Morning & 7d Weekly)',
        titleZh: '零 Token 晨报 / 周报生成器（24h / 7d）',
        titleZhHant: '零 Token 晨報 / 週報產生器（24h / 7d）',
        summaryEn:
          'Aggregates real team status, delegations, pending approvals, event failures (flagging log page limits), and FinOps spend into persistent Briefing cards with zero background LLM tokens. Includes manual Ask Chief commentary and 1-click Schedule routine actions, plus an honest empty state when all counts are zero.',
        summaryZh:
          '基于真实在岗状态、委派进度、待审批提案、事件异常（超页截断主动提示）与 FinOps 账本零 Token 即时生成持久简报卡片；全零时诚实提示暂无记录，支持手动点击请幕僚长解读或一键预填每日/每周定时例程。',
        summaryZhHant:
          '依據真實值勤狀態、委派進度、待審批提案、事件異常（超頁截斷主動提示）與 FinOps 帳本零 Token 即時產生持久簡報卡片；全零時誠實提示尚無執行記錄，支援手動點擊請幕僚長解讀或一鍵預填每日/每週排程例行。'
      },
      {
        titleEn: 'Pinned Briefing Zones & Custom Card Reordering',
        titleZh: '简报卡片置顶分区与自定义排序',
        titleZhHant: '簡報卡片釘選分區與自訂排序',
        summaryEn:
          'Separates Briefing cards into Pinned and Cards zones with drag-and-drop handles, move buttons, Alt+Arrow keyboard reordering, optimistic rollback, and Reset order. Automatically locks drag reorder while search or tag filters are active.',
        summaryZh:
          '将简报卡片清晰划分为已置顶与常规双分区，支持拖拽手柄、前移/后移按钮与 Alt+方向键重排、乐观更新失败回滚及一键恢复默认排序；筛选激活时自动锁定拖拽防乱序，兼容本地与远端主机。',
        summaryZhHant:
          '將簡報卡片清晰劃分為已釘選與簡報卡片雙分區，支援拖曳手把、前移/後移按鈕與 Alt+方向鍵重排、樂觀更新失敗回滾及一鍵重設預設排序；篩選啟用時自動鎖定拖曳防亂序，相容本機與遠端主機。'
      },
      {
        titleEn: 'Owner-Only FinOps ROI & Safe Tier-Cap Actions',
        titleZh: '仅创始人 FinOps 降本 ROI 洞察与安全封顶',
        titleZhHant: '僅創辦人 FinOps 降本 ROI 洞察與安全封頂',
        summaryEn:
          'Surfaces frontier overload (>= 70% share) and high failover (>= 25% rate) opportunities once an employee has >= 5 calls, keeping measured USD, estimated USD, and quota units strictly separate. 1-click Balanced/Economy tier-cap confirmation never widens a stricter cap and aborts on unknown policy fields.',
        summaryZh:
          '在满足 >= 5 次最小样本后识别前沿档位过载（>= 70%）与高频故障切换（>= 25%），严格区分实测 USD、估算 USD 与订阅配额权重；确认弹窗仅收紧至均衡或经济档封顶，绝不放宽既有更严限制，遇到未知策略字段安全中止。',
        summaryZhHant:
          '在滿足 >= 5 次最小樣本後識別前沿檔位過載（>= 70%）與高頻故障切換（>= 25%），嚴格區分實測 USD、估算 USD 與訂閱配額權重；確認彈窗僅收緊至均衡或經濟檔封頂，絕不放寬既有更嚴限制，遇到未知策略欄位安全中止。'
      },
      {
        titleEn: 'Blueprint Starter Roles & Localized Shared Seeds',
        titleZh: '公司蓝图可选起步岗位与三语共享种子',
        titleZhHant: '公司藍圖可選起步崗位與三語共享種子',
        summaryEn:
          'Adds 3 optional starter employee roles to each of the 3 company blueprints (unchecked by default, previewable, idempotent by name/title, preserving seeded SOUL.md on the first prompt). Localizes first-run shared SOUL.md and MEMORY.md seeds into English, Simplified Chinese, and Traditional Chinese without touching existing files.',
        summaryZh:
          '为 3 套一键公司蓝图各新增 3 个可选起步员工岗位（默认不勾选，可勾选预览、按名称/头衔幂等去重，首轮对话不覆盖已写入的 SOUL.md）；首次创建共享大脑 SOUL.md 与 MEMORY.md 时按界面语言写入中/繁/英种子，绝不覆盖已有内容。',
        summaryZhHant:
          '為 3 套一鍵公司藍圖各新增 3 個可選起步員工崗位（預設不勾選，可勾選預覽、依名稱/職稱冪等去重，首輪對話不覆寫已寫入的 SOUL.md）；首次建立共享大腦 SOUL.md 與 MEMORY.md 時依介面語言寫入中/繁/英種子，絕不覆寫既有內容。'
      },
      {
        titleEn: 'Redacted .pelago.json Company Snapshot Export / Import',
        titleZh: '脱敏 .pelago.json 公司快照导出 / 导入',
        titleZhHant: '去識別化 .pelago.json 公司快照匯出 / 匯入',
        summaryEn:
          'Strict schemaVersion 1 allowlist for org structure, governance, model overrides, shared SOUL/MEMORY, defaults (excluding local repo paths), and event rules. Scans and redacts API keys, PEM keys, bearer tokens, webhook URLs, and local/WSL paths before download; import provides dry-run merge/replace diffs and an explicit security gate for shell rules.',
        summaryZh:
          '采用严格 schemaVersion 1 白名单（含部门架构、治理策略、模型覆盖、共享宪章/记忆、默认配置与事件规则，自动剔除本机仓库路径与凭据），导出前扫描并支持一键脱敏 API Key、PEM 私钥、Webhook URL 与本机/WSL 路径；导入支持 merge/replace 差异预览与 Shell 规则显式安全门。',
        summaryZhHant:
          '採用嚴格 schemaVersion 1 白名單（含部門架構、治理策略、模型覆寫、共享憲章/記憶、預設設定與事件規則，自動剔除本機儲存庫路徑與憑證），匯出前掃描並支援一鍵去識別化 API Key、PEM 私鑰、Webhook URL 與本機/WSL 路徑；匯入支援 merge/replace 差異預覽與 Shell 規則明確安全閘門。'
      },
      {
        titleEn: 'Batch C Dialogs, Landing Cards, Dark Contrast & i18n',
        titleZh: '批次 C 弹窗统一、最近工作区卡、暗色对比与三语收尾',
        titleZhHant: '批次 C 彈窗統一、最近工作區卡、暗色對比與三語收尾',
        summaryEn:
          'Standardizes legacy dialogs, adds a pinned footer in the employee inspector, fixes short-screen setup guide clipping, adds up to 6 recent workspace quick-open cards on Projects Landing, improves dark popover elevation & input borders, replaces raw amber/emerald tokens, and expands trilingual localization to 2,517 aligned zh/zh-Hant and 1,189 en overrides.',
        summaryZh:
          '规范 Feedback/欢迎向导/频道成员/事件规则/模型规则等旧弹窗尺寸与底栏、员工检查器改为吸底操作栏、修复引导清单矮屏裁切；项目空态新增最多 6 张最近工作区快捷卡；校准暗色浮层抬升与输入框边框并替换裸色令牌；三语覆盖扩至 2,517 条 100% 对齐简/繁词条与 1,189 条英文覆盖。',
        summaryZhHant:
          '規範回饋/歡迎精靈/頻道成員/事件規則/模型規則等舊彈窗尺寸與底列、員工檢查器改為吸底操作列、修正引導清單矮螢幕裁切；專案空態新增最多 6 張最近工作區快捷卡；校準暗色浮層抬升與輸入框邊框並替換裸色權杖；三語覆寫擴至 2,517 條 100% 對齊簡/繁詞條與 1,189 條英文覆寫。'
      },
      {
        titleEn: 'Shell Slimming, Ratchet Fixes & v0.1.0 Account Audit',
        titleZh: '壳层瘦身、响应式修复与 v0.1.0 账号解耦审计',
        titleZhHant: '殼層瘦身、響應式修正與 v0.1.0 帳號解耦稽核',
        summaryEn:
          'Splits three large shell, org canvas, and briefing files into focused modules, routes sidebar quota actions explicitly by host owner, auto-collapses the projects tree on narrow resize/Zen, shares topbar width metrics in Shared Brain, and adds the read-only v0.1.0 account isolation technical audit document.',
        summaryZh:
          '拆分壳层、组织画布与简报 3 个大文件为职责清晰的子模块，将侧栏额度操作改为显式主机归属路由，修复宽→窄缩放与窄屏禅模式项目树覆层残留，统一共享大脑顶栏宽度计算，并输出 v0.1.0 账号与云服务解耦技术审计文档。',
        summaryZhHant:
          '拆分殼層、組織畫布與簡報 3 個大檔案為職責清晰的子模組，將側欄額度操作改為明確主機歸屬路由，修正寬→窄縮放與窄螢幕禪模式專案樹覆層殘留，統一共享大腦頂列寬度計算，並產出 v0.1.0 帳號與雲端服務解耦技術稽核文件。'
      }
    ]
  },
  ...PELAGO_ARCHIVED_RELEASE_NOTES
] as const

export function getPelagoReleaseNote(version: string): PelagoReleaseNoteEntry | null {
  const normalized = version.trim().replace(/^v/i, '')
  return PELAGO_RELEASE_NOTES.find((entry) => entry.version === normalized) ?? null
}

export function getLatestPelagoReleaseNote(): PelagoReleaseNoteEntry {
  return PELAGO_RELEASE_NOTES[0]
}
