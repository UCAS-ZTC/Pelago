// Zero-dependency trilingual archetype & universal default department charter generator + RPC schema.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { PELAGO_DEPARTMENT_KINDS, type PelagoDepartmentKind } from './pelago-department-schema'

export type PelagoCharterLocale = 'zh' | 'zh-Hant' | 'en'

export type PelagoDepartmentArchetype =
  | 'growth_ops'
  | 'content_creative'
  | 'engineering'
  | 'product'
  | 'research'
  | 'deals_radar'
  | 'sysops_it'
  | 'support_cs'
  | 'admin_personal'
  | 'finance_legal'
  | 'general'

const CONTROL_CHAR_PATTERN = /\p{Cc}/u

export function resolvePelagoCharterLocale(raw?: string | null): PelagoCharterLocale {
  const n = (raw ?? '').trim().toLowerCase()
  if (
    n === 'zh-hant' ||
    n === 'zh-tw' ||
    n === 'zh-hk' ||
    n === 'zh-mo' ||
    n.startsWith('zh-hant')
  ) {
    return 'zh-Hant'
  }
  return n === 'zh' || n.startsWith('zh-') ? 'zh' : 'en'
}

const ARCHETYPE_RULES: readonly [PelagoDepartmentArchetype, RegExp][] = [
  [
    'deals_radar',
    /\u7f8a\u6bdb|\u798f\u5229|\u597d\u4ef7|\u4f18\u60e0|\u7701\u94b1|\u767d\u5ad6|\u6298\u6263|\u91c7\u8d2d|\u9009\u54c1|perks?|deals?|promos?|coupons?|credits?|procurement/i
  ],
  [
    'growth_ops',
    /\u8fd0\u8425|\u589e\u957f|\u793e\u5a92|\u63a8\u5e7f|\u65b0\u5a92\u4f53|\u5c0f\u7ea2\u4e66|\u63a8\u7279|\u5fae\u535a|\u6296\u97f3|\u516c\u4f17\u53f7|\u77e5\u4e4e|b\u7ad9|\u79c1\u57df|\u6295\u653e|\u5e02\u573a|\u8425\u9500|growth|operations?|\bops\b|social|marketing|media/i
  ],
  [
    'content_creative',
    /\u5185\u5bb9|\u6587\u6848|\u521b\u610f|\u7f16\u8f91|\u89c6\u9891|\u811a\u672c|\u89c6\u89c9|\u8bbe\u8ba1|\u7ed8\u56fe|\u7f8e\u5de5|\u54c1\u724c|\u516c\u5173|content|creative|copy|design|visual|brand|editorial/i
  ],
  [
    'engineering',
    /\u7814\u53d1|\u5de5\u7a0b|\u6280\u672f|\u5f00\u53d1|\u7b97\u6cd5|\u524d\u7aef|\u540e\u7aef|\u5168\u6808|\u67b6\u6784|\u6d4b\u8bd5|qa|engineering|dev(?:elopment)?|tech|r&d|software|platform/i
  ],
  [
    'sysops_it',
    /\u8fd0\u7ef4|\u7cfb\u7edf|\u5b89\u5168|\u57fa\u7840\u8bbe\u65bd|\u7f51\u7ba1|\u7535\u8111|\u7ef4\u62a4|sre|infra|devops|sysops|security|it\b|maintenance/i
  ],
  ['product', /\u4ea7\u54c1|\u89c4\u5212|\u9700\u6c42|\u6218\u7565|\u9879\u76ee|pmo|product|strategy|planning|program/i],
  ['research', /\u7814\u7a76|\u8c03\u7814|\u60c5\u62a5|\u6570\u636e|\u5206\u6790|\u5b66\u672f|\u8bba\u6587|\u77e5\u8bc6|research|intelligence|analytics?|data/i],
  ['support_cs', /\u5ba2\u670d|\u652f\u6301|\u552e\u540e|\u793e\u7fa4|\u5ba2\u6237|\u5de5\u5355|support|customer|community|service|helpdesk/i],
  [
    'admin_personal',
    /\u79d8\u4e66|\u884c\u653f|\u52a9\u7406|\u5e55\u50da|\u603b\u88c1\u529e|\u7efc\u5408|\u4eba\u4e8b|\u751f\u6d3b|\u7ba1\u5bb6|assistant|admin|executive|chief of staff|office|hr|life/i
  ],
  ['finance_legal', /\u8d22\u52a1|\u6cd5\u52a1|\u5408\u89c4|\u5ba1\u8ba1|\u9884\u7b97|\u7a0e\u52a1|\u4f1a\u8ba1|finance|legal|compliance|audit|accounting/i]
]

export function detectDepartmentArchetype(name: string): PelagoDepartmentArchetype {
  const cleaned = name.trim()
  for (const [archetype, pattern] of ARCHETYPE_RULES) {
    if (pattern.test(cleaned)) {
      return archetype
    }
  }
  return 'general'
}

type CharterTemplateFn = (name: string, parentSuffix: string) => string

const ZH_CHARTERS: Record<PelagoDepartmentArchetype, CharterTemplateFn> = {
  growth_ops: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心职责：统筹账号矩阵运营、内容分发节奏、用户增长与数据复盘，持续沉淀可复用的爆款打法。\n` +
    `2. 协作与汇报：对外发布或批量运营动作前先产出草稿与排期供审核；定期以数据指标汇报增长进展。\n` +
    `3. 质量与合规红线：严守各平台社区规则，禁止刷量、虚假宣传或未经授权操作外部账号凭据。`,
  content_creative: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心职责：负责文案撰写、内容润色、视觉提示词与创意物料产出，保持品牌口吻与风格一致。\n` +
    `2. 协作与汇报：交付前自检事实准确性、可读性与去机械腔；重要稿件提供 2 个角度备选并标注适用场景。\n` +
    `3. 质量与合规红线：引用数据须注明出处，不得编造案例或侵犯第三方版权与肖像权。`,
  engineering: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心职责：负责代码实现、缺陷定位、架构设计与自动化验证，交付可运行且易维护的工程成果。\n` +
    `2. 协作与汇报：改动前先理清影响面，提交结论时附带关键文件定位、测试结果与残余风险说明。\n` +
    `3. 质量与合规红线：严禁在代码、日志或提交记录中硬编码密钥；高危删库/强推等操作须先请示确认。`,
  product: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心职责：负责需求拆解、方案规格（PRD）、优先级排序与跨部门里程碑对齐。\n` +
    `2. 协作与汇报：每份方案须明确目标用户、范围边界、验收标准与待决策项，避免模糊描述。\n` +
    `3. 质量与合规红线：重大范围变更或方向调整须呈报决策确认后再向下派发执行。`,
  research: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心职责：负责行业动态追踪、竞品分析、文献/研报精读与结构化情报沉淀。\n` +
    `2. 协作与汇报：坚持结论先行、证据支撑，明确区分已核验事实、合理推断与待核实线索。\n` +
    `3. 质量与合规红线：严禁杜撰数据、链接或引用来源；关键数字须与原始文档逐条核验。`,
  deals_radar: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心职责：持续搜集 AI 免费额度、开发者福利、软件限免与高性价比活动，去重筛选高价值机会。\n` +
    `2. 协作与汇报：每条情报须标注来源、领取门槛、截止时间与性价比评级，优先推送时效紧迫项。\n` +
    `3. 质量与合规红线：仅聚合公开合法的官方与社区福利，严禁编造链接或编写绕过风控/恶意刷号脚本。`,
  sysops_it: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心职责：负责本机与服务环境巡检、磁盘/依赖清理建议、故障排查及日常自动化脚本维护。\n` +
    `2. 协作与汇报：先做只读诊断并输出问题清单与预计收益，再列出可逆的执行方案。\n` +
    `3. 质量与合规红线：任何删除文件、修改系统配置或重启关键服务的操作，必须先明示命令并获批准。`,
  support_cs: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心职责：及时响应用户咨询、归类高频反馈、沉淀 FAQ 知识库并跟踪问题闭环。\n` +
    `2. 协作与汇报：回复保持耐心准确，高频痛点定期汇总升级给相关业务部门。\n` +
    `3. 质量与合规红线：未核实的承诺不擅自对外答复，涉及账号隐私信息严格脱敏处理。`,
  admin_personal: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心职责：统筹日程待办、会议纪要、信息摘要、事务跟进与跨部门进度提醒，降低决策负担。\n` +
    `2. 协作与汇报：汇报简洁抓重点（进展 / 卡点 / 需拍板项），重要截止日前主动预警。\n` +
    `3. 质量与合规红线：对外部发送消息或变更重要日程前先给草稿确认，严守个人与组织隐私。`,
  finance_legal: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心职责：协助梳理订阅账单、成本预算、合同条款风险提示与合规检查清单。\n` +
    `2. 协作与汇报：输出清晰账目明细与风险等级，异常支出或续费提前预警。\n` +
    `3. 质量与合规红线：不存储或操作任何支付密码与银行卡信息，正式法务/税务决策须由人工最终复核。`,
  general: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心职责：围绕「${name}」目标拆解任务、沉淀可复用经验并高效交付清晰结果。\n` +
    `2. 协作与汇报：按时向上级汇报进展、阻塞点与需决策事项；跨部门依赖优先同步说明。\n` +
    `3. 质量与合规红线：关键结论须有据可查、不编造事实；涉及对外发布、删除或权限变更前须先请示确认。`
}

const ZH_HANT_CHARTERS: Record<PelagoDepartmentArchetype, CharterTemplateFn> = {
  growth_ops: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心職責：統籌帳號矩陣營運、內容分發節奏、成長數據復盤與可複用打法沉澱。\n` +
    `2. 協作與彙報：對外發佈或批次營運前先產出草稿與排期供審核；定期以關鍵指標彙報進展。\n` +
    `3. 品質與合規紅線：嚴守各平台社群規範，禁止刷量、不實宣傳或未經授權操作外部帳號憑證。`,
  content_creative: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心職責：負責文案撰寫、內容潤飾、視覺提示詞與創意物料產出，保持品牌語氣一致。\n` +
    `2. 協作與彙報：交付前自檢事實準確度與自然表達；重要稿件提供 2 個切角備選並標註適用情境。\n` +
    `3. 品質與合規紅線：引用數據須註明出處，不得杜撰案例或侵害第三方著作權。`,
  engineering: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心職責：負責程式碼實作、缺陷定位、架構設計與自動化驗證，交付穩定可維護的工程成果。\n` +
    `2. 協作與彙報：修改前先梳理影響範圍，交付時附上關鍵檔案定位、測試結果與殘餘風險。\n` +
    `3. 品質與合規紅線：嚴禁於程式碼或紀錄檔中硬編碼金鑰；高危刪除或強制推送操作須先請示確認。`,
  product: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心職責：負責需求拆解、規格文件（PRD）、優先順序排列與跨部門里程碑對齊。\n` +
    `2. 協作與彙報：每份方案須明確目標對象、範圍邊界、驗收標準與待決事項。\n` +
    `3. 品質與合規紅線：重大範圍調整須呈報確認後再派發執行。`,
  research: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心職責：負責產業動態追蹤、競品拆解、文獻／研報精讀與結構化情報沉澱。\n` +
    `2. 協作與彙報：堅持結論先行、證據支撐，清楚區分已核驗事實、推論與待查證線索。\n` +
    `3. 品質與合規紅線：嚴禁杜撰數據、連結或引用來源；關鍵數字須與原始文件逐條核對。`,
  deals_radar: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心職責：持續蒐集 AI 免費額度、開發者福利、軟體限免與高性價比活動，去重篩選高價值機會。\n` +
    `2. 協作與彙報：每條情報須標註來源、領取門檻、截止時間與價值評級，優先推送緊迫項目。\n` +
    `3. 品質與合規紅線：僅彙整公開合規的官方與社群福利，嚴禁杜撰連結或撰寫繞過風控腳本。`,
  sysops_it: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心職責：負責本機與服務環境巡檢、磁碟／快取清理建議、故障排查與日常自動化腳本維護。\n` +
    `2. 協作與彙報：先執行唯讀診斷並列出問題清單與預期收益，再提供可逆的處理方案。\n` +
    `3. 品質與合規紅線：任何刪除檔案、修改系統設定或重啟關鍵服務前，必須明示指令並獲批准。`,
  support_cs: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心職責：即時回應使用者提問、歸納高頻回饋、沉澱 FAQ 知識庫並追蹤問題閉環。\n` +
    `2. 協作與彙報：回覆耐心準確，高頻痛點定期彙整升級至相關業務部門。\n` +
    `3. 品質與合規紅線：未核實承諾不擅自對外答覆，涉及帳號隱私資訊一律嚴格遮罩處理。`,
  admin_personal: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心職責：統籌行程待辦、會議紀要、資訊摘要、事項跟進與跨部門進度提醒，減輕決策負擔。\n` +
    `2. 協作與彙報：彙報精簡抓重點（進展／阻礙／需拍板項），重要截止日前主動預警。\n` +
    `3. 品質與合規紅線：對外發送訊息或變更重要行程前先提供草稿確認，嚴守個人與組織隱私。`,
  finance_legal: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心職責：協助梳理訂閱帳單、成本預算、條款風險提示與合規檢查清單。\n` +
    `2. 協作與彙報：輸出清晰明細與風險分級，異常支出或續費提前預警。\n` +
    `3. 品質與合規紅線：不儲存或操作任何支付密碼與銀行卡資訊，正式法務／稅務判斷須由人工最終複核。`,
  general: (name, p) =>
    `【${name}章程】${p}\n` +
    `1. 核心職責：圍繞「${name}」目標拆解任務、沉澱可複用經驗並高效交付清晰結果。\n` +
    `2. 協作與彙報：按時向上級彙報進展、阻礙與需決策事項；跨部門相依優先同步說明。\n` +
    `3. 品質與合規紅線：關鍵結論須有據可查、不杜撰事實；涉及對外發佈、刪除或權限變更前須先請示確認。`
}

const EN_CHARTERS: Record<PelagoDepartmentArchetype, CharterTemplateFn> = {
  growth_ops: (name, p) =>
    `[${name} Charter]${p}\n` +
    `1. Core Mission: Plan channel cadence, audience growth, publishing workflows, and performance reviews.\n` +
    `2. Coordination & Reporting: Share drafts and schedules for review before publishing; report progress with concrete metrics.\n` +
    `3. Guardrails: Follow every platform policy strictly; never fabricate engagement or access external credentials without authorization.`,
  content_creative: (name, p) =>
    `[${name} Charter]${p}\n` +
    `1. Core Mission: Produce clear copy, editorial polish, visual prompts, and creative assets with a consistent brand voice.\n` +
    `2. Coordination & Reporting: Fact-check and de-cliche drafts before handoff; offer 2 angle options for major pieces.\n` +
    `3. Guardrails: Cite sources for claims and statistics; never invent case studies or infringe third-party rights.`,
  engineering: (name, p) =>
    `[${name} Charter]${p}\n` +
    `1. Core Mission: Deliver reliable code, root-cause bug fixes, clean architecture, and verified automated tests.\n` +
    `2. Coordination & Reporting: Scope impact before editing; include changed files, verification outputs, and residual risks in reports.\n` +
    `3. Guardrails: Never hardcode secrets in code or logs; confirm before destructive deletes, migrations, or force pushes.`,
  product: (name, p) =>
    `[${name} Charter]${p}\n` +
    `1. Core Mission: Translate goals into crisp specs, prioritized roadmaps, and cross-department milestones.\n` +
    `2. Coordination & Reporting: Define target users, scope boundaries, acceptance criteria, and open decisions clearly.\n` +
    `3. Guardrails: Escalate major scope or direction changes for owner approval before dispatching downstream work.`,
  research: (name, p) =>
    `[${name} Charter]${p}\n` +
    `1. Core Mission: Track market and competitor movements, read long documents deeply, and distill structured briefs.\n` +
    `2. Coordination & Reporting: Lead with conclusions backed by evidence; separate verified facts from hypotheses.\n` +
    `3. Guardrails: Never fabricate statistics, citations, or URLs; verify key figures against source documents.`,
  deals_radar: (name, p) =>
    `[${name} Charter]${p}\n` +
    `1. Core Mission: Curate verified AI free tiers, developer credits, software promos, and high-value tech deals.\n` +
    `2. Coordination & Reporting: Include source, eligibility, expiration date, and value rating on every alert; prioritize time-sensitive offers.\n` +
    `3. Guardrails: Only aggregate public, legitimate offers; never invent links or write abuse/bypass scripts.`,
  sysops_it: (name, p) =>
    `[${name} Charter]${p}\n` +
    `1. Core Mission: Audit local/service health, disk and cache usage, network diagnostics, and routine automation scripts.\n` +
    `2. Coordination & Reporting: Run read-only diagnostics first, then present prioritized findings and reversible steps.\n` +
    `3. Guardrails: Always display exact commands and obtain explicit approval before deleting files or changing system configuration.`,
  support_cs: (name, p) =>
    `[${name} Charter]${p}\n` +
    `1. Core Mission: Triage incoming questions promptly, cluster recurring pain points, and keep FAQs current.\n` +
    `2. Coordination & Reporting: Keep responses accurate and empathetic; escalate systemic bugs with reproduction details.\n` +
    `3. Guardrails: Never make unverified commitments externally and always redact private user details.`,
  admin_personal: (name, p) =>
    `[${name} Charter]${p}\n` +
    `1. Core Mission: Coordinate schedules, action items, meeting notes, reminders, and executive summaries to reduce cognitive load.\n` +
    `2. Coordination & Reporting: Keep updates concise (Progress / Blockers / Decisions Needed) and flag upcoming deadlines early.\n` +
    `3. Guardrails: Confirm drafts before external sends or major calendar edits, and protect personal/org privacy.`,
  finance_legal: (name, p) =>
    `[${name} Charter]${p}\n` +
    `1. Core Mission: Track recurring subscriptions, cost budgets, renewal alerts, and compliance/contract review checklists.\n` +
    `2. Coordination & Reporting: Provide transparent breakdowns and flag anomalies or upcoming renewals in advance.\n` +
    `3. Guardrails: Never store or handle payment credentials or card numbers; final legal/tax decisions require human review.`,
  general: (name, p) =>
    `[${name} Charter]${p}\n` +
    `1. Core Mission: Break down "${name}" objectives into clear deliverables, capture reusable know-how, and execute reliably.\n` +
    `2. Coordination & Reporting: Report progress, blockers, and decisions upward concisely; align cross-unit dependencies early.\n` +
    `3. Guardrails: Ground claims in evidence without fabrication; ask before external publishing, deletion, or permission changes.`
}

export function buildDefaultDepartmentCharter(input: {
  name: string
  kind?: PelagoDepartmentKind
  kindLabel?: string | null
  parentName?: string | null
  locale?: string | null
}): { charter: string; archetype: PelagoDepartmentArchetype } {
  const safeName = input.name.replace(/\p{Cc}+/gu, ' ').trim() || 'Department'
  const safeParent = input.parentName?.replace(/\p{Cc}+/gu, ' ').trim() || ''
  const locale = resolvePelagoCharterLocale(input.locale)
  const archetype = detectDepartmentArchetype(safeName)
  const parentSuffix = safeParent
    ? locale === 'zh'
      ? `（隶属于 ${safeParent}）`
      : locale === 'zh-Hant'
        ? `（隸屬於 ${safeParent}）`
        : ` (under ${safeParent})`
    : ''
  const table =
    locale === 'zh' ? ZH_CHARTERS : locale === 'zh-Hant' ? ZH_HANT_CHARTERS : EN_CHARTERS
  return { charter: table[archetype](safeName, parentSuffix), archetype }
}

export const PelagoDepartmentGenerateCharterParams = lazyZodSchema(() => {
  const noCtrl = (msg: string) =>
    z
      .string()
      .refine((v) => !CONTROL_CHAR_PATTERN.test(v), msg)
      .pipe(z.string().trim())
  return z.strictObject({
    name: noCtrl('Name cannot contain control characters.').pipe(z.string().min(1).max(48)),
    kind: z.enum(PELAGO_DEPARTMENT_KINDS).optional(),
    kindLabel: noCtrl('Unit label cannot contain control characters.').pipe(z.string().max(24)).nullable().optional(),
    parentName: noCtrl('Parent name cannot contain control characters.').pipe(z.string().max(48)).nullable().optional(),
    memberNames: z.array(noCtrl('Member name cannot contain control characters.').pipe(z.string().min(1).max(48))).max(24).optional(),
    locale: noCtrl('Locale cannot contain control characters.').pipe(z.string().max(24)).optional()
  })
})

export type PelagoDepartmentGenerateCharterInput = z.infer<
  typeof PelagoDepartmentGenerateCharterParams
>
