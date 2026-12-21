import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V010_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.0',
  tag: 'v0.1.0',
  titleEn: 'Model Routing Center v1: Encrypted BYOK Pool, Loopback Bridge & Local Compatible Gateway',
  titleZh: '模型路由中心 v1：自有密钥池、回环协议桥与本地兼容网关',
  titleZhHant: '模型路由中心 v1：自有金鑰池、迴路協定橋與本機相容閘道',
  descriptionEn:
    'Introduces a pure-TypeScript encrypted BYOK endpoint & multi-key pool, lazy 127.0.0.1 loopback gateway (0 ports on standby), bidirectional Anthropic Messages <-> OpenAI Chat IR translation, OpenAI Responses and Gemini pass-through, Order failover with 429/5xx cooldown, model-first two-axis employee picker, reported uncached token & cache-creation ledger, first-class read-only local compatible gateway preset, and zero-key .pelago.json provider snapshots.',
  descriptionZh:
    '原生内置纯 TypeScript 加密自有端点与多密钥池、按需监听 127.0.0.1 的回环网关（待机零端口占用）、Anthropic Messages ↔ OpenAI Chat 双向规范 IR 互转、OpenAI Responses / Gemini 同协议透传、首字节前 Order 顺序故障转移、AI 员工模型优先双轴选择器、精确未缓存 Token/缓存创建账本、只读本地兼容网关互联预设，以及 .pelago.json 零密钥供应商元数据快照。',
  descriptionZhHant:
    '原生內建純 TypeScript 加密自有端點與多金鑰池、按需監聽 127.0.0.1 的迴路閘道（待命零連接埠佔用）、Anthropic Messages ↔ OpenAI Chat 雙向規範 IR 互轉、OpenAI Responses / Gemini 同協定透傳、首個位元組前 Order 順序容錯移轉、AI 員工模型優先雙軸選擇器、精確未快取 Token/快取建立帳本、唯讀本機相容閘道互連預設，以及 .pelago.json 零金鑰供應商中繼資料快照。',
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
      titleEn: 'First-Class Read-Only Local Compatible Gateway Preset',
      titleZh: '一等公民本地兼容网关只读互联预设',
      titleZhHant: '一等公民本機相容閘道唯讀互連預設',
      summaryEn:
        'One-click detection for local compatible gateways on 127.0.0.1:3425 (configurable port & optional bearer token), /v1/models scanning (up to 500 models), and automatic Route group badges for group/* entries without touching external gateway configuration or process lifecycle.',
      summaryZh:
        '一键探测本地 127.0.0.1:3425 兼容网关（支持自定义端口与可选令牌），自动扫描 /v1/models（单次最多 500 个模型）并将 group/* 标记为路由组徽章；严格只读 HTTP 桥接，绝不修改外部网关配置或接管其进程。',
      summaryZhHant:
        '一鍵偵測本機 127.0.0.1:3425 相容閘道（支援自訂連接埠與選填權杖），自動掃描 /v1/models（單次最多 500 個模型）並將 group/* 標記為路由群組徽章；嚴格唯讀 HTTP 橋接，絕不修改外部閘道設定或接管其行程。'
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
        'Select custom provider or local compatible gateway models first across New Employee, Employee Settings, and the Org Chart Inspector, with a collapsible Execution Harness selector that auto-matches compatible CLIs (claude, codex, antigravity) and honestly labels closed-subscription or unverified CLIs as Native only. Injects per-child env variables with zero dotfile mutation and revokes tokens deterministically by spawn token and fence.',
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
}
