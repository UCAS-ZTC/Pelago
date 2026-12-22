import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0128_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.28',
  tag: 'v0.1.28',
  titleZh: '公司模式第三阶段全部闭环：受控联网调研、凭据零明文代理与 IM 双向办公指挥桥',
  titleZhHant: '公司模式第三階段全部閉環：受控聯網調研、憑證零明文代理與 IM 雙向辦公指揮橋',
  titleEn:
    'Company Mode Phase 3 complete: Controlled Web Research, Zero-Plaintext Vault Proxy & Full IM Office Bridge',
  descriptionZh:
    '全面落地公司模式第三阶段 3 大真实办公生态能力：内置员工零外挂开箱联网检索与网页快照取证、加密凭据档案库升级为本机零明文受控执行代理与托管 MCP 引用注入、飞书 / Telegram 补齐双向办公附件、跨重启持久化、长任务进度播报与手机端交互审批闭环。',
  descriptionZhHant:
    '全面落地公司模式第三階段 3 大真實辦公生態能力：內建員工零外掛開箱聯網檢索與網頁快照取證、加密憑證檔案庫升級為本機零明文受控執行代理與託管 MCP 引用注入、飛書／Telegram 補齊雙向辦公附件、跨重啟持久化、長任務進度播報與手機端互動審批閉環。',
  descriptionEn:
    'Delivers all three Phase 3 real-office engines: zero-plugin controlled web search & snapshot grounding for built-in employees, host-side zero-plaintext Credential Vault Execution Proxy & managed MCP secret reference binding with live revocation, and bidirectional Feishu/Telegram attachments, SQLite restart durability, long-task heartbeats, interactive Q&A/gate notes, and localized AI morning briefings.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.28`,
  highlights: [
    {
      titleZh: '内置员工零外挂受控联网检索与网页快照取证',
      titleZhHant: '內建員工零外掛受控聯網檢索與網頁快照取證',
      titleEn: 'Built-in controlled web search, page extraction & snapshot evidence',
      summaryZh:
        '内置员工开箱即可联网检索与抓取网页正文并自动沉淀为可追溯的「网页快照」证据；支持公司级与单员工域名黑白名单、防内网探测（SSRF）硬拦截、线性正文净化防注入围栏及模式 C 外发联网审批。',
      summaryZhHant:
        '內建員工開箱即可聯網檢索與擷取網頁正文並自動沉澱為可追溯的「網頁快照」證據；支援公司級與單員工網域黑白名單、防內網探測（SSRF）硬攔截、線性正文淨化防注入圍欄及模式 C 外發聯網審批。',
      summaryEn:
        'Built-in employees can search the web and read pages out of the box with zero external plugins, saving verifiable Web Snapshot evidence with domain allow/block lists, SSRF protection, linear anti-injection sanitization, and Mode C approval gates.'
    },
    {
      titleZh: '加密凭据档案库升级为零明文受控执行代理与 MCP 引用注入',
      titleZhHant: '加密憑證檔案庫升級為零明文受控執行代理與 MCP 引用注入',
      titleEn: 'Zero-plaintext Credential Vault Execution Proxy & managed MCP binding',
      summaryZh:
        '本机宿主按部门授权代为注入 Bearer / Header / Basic / Query 认证并发起受控请求，明文密钥全程不进入模型上下文且自动清洗六重衍生编码回显；支持本机托管 MCP 环境变量/请求头一键插入凭据引用占位符，权限撤销或调岗停职时调用与进程连接即时失效。',
      summaryZhHant:
        '本機宿主依部門授權代為注入 Bearer／Header／Basic／Query 認證並發起受控請求，明文金鑰全程不進入模型上下文且自動清洗六重衍生編碼回顯；支援本機託管 MCP 環境變數／請求標頭一鍵插入憑證引用佔位符，權限撤銷或調崗停職時呼叫與行程連線即時失效。',
      summaryEn:
        'Host-side proxy injects Bearer, Header, Basic, or Query credentials on behalf of authorized departments without ever exposing plaintext secrets to the model, scrubbing derived encodings across bodies/headers/errors. Supports one-click vault reference insertion in host-managed MCP servers with instant revocation on ACL or employee status changes.'
    },
    {
      titleZh: '飞书 / Telegram 双向办公附件、SQLite 跨重启恢复与手机端交互审批闭环',
      titleZhHant: '飛書／Telegram 雙向辦公附件、SQLite 跨重啟恢復與手機端互動審批閉環',
      titleEn: 'Bidirectional IM attachments, SQLite durability & mobile interactive approvals',
      summaryZh:
        '打通飞书与 Telegram 的图片、PDF、Office 与文本附件双向安全收发（魔数核验、沙箱边界与二进制含密拦截）；待回执任务与交互状态持久化至本地 SQLite，跨重启自动恢复并推送长任务进度；支持手机端多选/自由文本问答、流水线门禁附意见批准/重跑闭环与本地化 AI 经营晨报，并完成全阶段三路独立审核加固。',
      summaryZhHant:
        '打通飛書與 Telegram 的圖片、PDF、Office 與文字附件雙向安全收發（魔數核驗、沙箱邊界與二進位含密攔截）；待回執任務與互動狀態持久化至本機 SQLite，跨重啟自動恢復並推播長任務進度；支援手機端多選／自由文字問答、流水線門禁附意見批准／重跑閉環與在地化 AI 經營晨報，並完成全階段三路獨立審核加固。',
      summaryEn:
        'Enables safe bidirectional Feishu/Telegram images, PDFs, Office docs, and text reports with magic-byte validation, sandbox boundaries, and secret checks; persists pending replies and interactive cards in local SQLite for crash-safe recovery and long-task heartbeats; completes mobile multi-select/free-text Q&A, pipeline gate feedback loops, and localized AI briefings with full Phase 3 three-track audit hardening.'
    }
  ]
}
