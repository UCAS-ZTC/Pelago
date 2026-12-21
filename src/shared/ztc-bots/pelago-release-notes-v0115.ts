// In-app trilingual release note entry for Pelago v0.1.15.
import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0115_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.15',
  tag: 'v0.1.15',
  titleEn:
    'In-Place Department Hiring & Smart Charters, 20 New Everyday Bot Templates & Encrypted Credential Archive',
  titleZh: '部门内直建员工与智能章程、20 个日常与运营新模板、共享大脑本机加密凭据档案库',
  titleZhHant: '部門內直建員工與智慧章程、20 個日常與營運新範本、共享大腦本機加密憑證檔案庫',
  descriptionEn:
    'Zero new npm dependencies. Adds one-click New Employee buttons across every department surface with atomic pre-kickoff assignment and hybrid trilingual default/AI charter drafting; expands the catalog to 40 templates (+20 zero-SaaS everyday personal assistant, social ops, verified AI perks, copywriting, visual prompt, research, and local sysops templates) with full active-language sync; and launches a maximum-security local OS-encrypted Credential Archive in Shared Brain for non-payment accounts with zero plaintext exposure to AI.',
  descriptionZh:
    '零新增 npm 依赖。在组织架构卡片、检查器与侧边栏各部门新增一键「新建员工」并原子绑定汇报线与频道，配套三语默认/AI 混合部门章程生成；员工模板库扩充至 40 个（新增 20 个零外部 SaaS 依赖的私人秘书、社媒多端运营、AI 福利猎手、去 AI 味文案、视觉提示词、论文精读与本机安全巡检模板），新建语言 100% 跟随当前界面；共享大脑新增本机 OS 强加密「凭据档案」，严禁支付卡与助记词、绝不向 AI 暴露明文密码，并支持按部门/员工授权脱敏元信息目录。',
  descriptionZhHant:
    '零新增相依。於組織架構卡片、檢查器與側邊欄各部門新增一鍵「新增員工」並原子綁定彙報線與頻道，搭配三語預設／AI 混合部門章程產生；員工範本庫擴充至 40 個（新增 20 個零外部 SaaS 相依的私人秘書、社群多端營運、AI 福利獵手、去 AI 腔文案、視覺提示詞、論文精讀與本機安全巡檢範本），建立語言 100% 跟隨目前介面；共享大腦新增本機 OS 強加密「憑證檔案」，嚴禁支付卡與助記詞、絕不向 AI 揭露明文密碼，並支援依部門／員工授權去敏中繼資料目錄。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.15`,
  highlights: [
    {
      titleEn: 'In-Place Department Employee Creation & Hybrid AI/Default Charters',
      titleZh: '部门内原地「新建员工」与智能/默认混合章程生成',
      titleZhHant: '部門內原地「新增員工」與智慧／預設混合章程產生',
      summaryEn:
        'Create employees straight from any department card, inspector drawer, or sidebar group with atomic pre-kickoff department assignment and channel sync. Blank charters instantly fill with tailored trilingual archetype defaults and refine via Model Routing Center in the background with compare-and-swap protection so manual edits are never overwritten.',
      summaryZh:
        '在组织架构部门卡片、检查器及侧边栏分组均可一键原地新建员工，原子前置完成部门归属与频道同步；新建部门留空章程时零延迟填入对应业务原型默认规则，模型可用时后台 AI 细化且通过服务端乐观锁保护绝不覆盖手写内容。',
      summaryZhHant:
        '於組織架構部門卡片、檢查器及側邊欄分組皆可一鍵原地新增員工，原子前置完成部門歸屬與頻道同步；建立部門留空章程時零延遲填入對應業務原型預設規則，模型可用時背景 AI 細化並透過伺服器樂觀鎖保護絕不覆蓋手寫內容。'
    },
    {
      titleEn: '20 New Everyday & Company Bot Templates + Active-Language Sync',
      titleZh: '新增 20 个日常与运营员工模板（共 40 个）+ 全语言自动同步',
      titleZhHant: '新增 20 個日常與營運員工範本（共 40 個）+ 全語言自動同步',
      summaryEn:
        'Prioritizes 6 everyday categories (Personal Assistant, Growth & Social Ops, AI Perks & Deals, Content & Visual, Research & Study, System & Ops) with 20 new zero-SaaS templates and 9 built-in skills. Newly created bots persist active UI language so SOUL.md, schedules, and kickoff greetings (including retries) stay in zh / zh-Hant / en.',
      summaryZh:
        '前置个人秘书、账号运营、福利省钱、内容视觉、调研学习与系统运维 6 大高频分类，新增 20 个零外部 SaaS 模板与 9 项内置技能；新建员工自动持久化界面语种，SOUL.md、定时任务与首次打招呼（含重试）全程保持语言一致。',
      summaryZhHant:
        '前置個人秘書、帳號營運、福利省錢、內容視覺、調研學習與系統維運 6 大高頻分類，新增 20 個零外部 SaaS 範本與 9 項內建技能；新增員工自動持久化介面語系，SOUL.md、排程任務與首次問候（含重試）全程保持語言一致。'
    },
    {
      titleEn: 'Shared Brain Local OS-Encrypted Credential Archive (Zero Plaintext to AI)',
      titleZh: '共享大脑本机 OS 加密「凭据档案」（严禁金融凭据 · 对 AI 零明文）',
      titleZhHant: '共享大腦本機 OS 加密「憑證檔案」（嚴禁金融憑證 · 對 AI 零明文）',
      summaryEn:
        'Seals non-payment account logins locally outside bots/ using verified OS Keychain/DPAPI encryption (never exported in snapshots), blocks payment cards and crypto seed phrases, gates all RPCs to the local desktop owner, scrubs secrets & 2FA recovery notes globally, exposes only fenced metadata indexes to authorized bots, and adds 15s timed reveal plus 30s/before-quit auto-clearing concealed clipboard copy.',
      summaryZh:
        '采用独立密文存储于 bots/ 之外并强制校验系统钥匙串/DPAPI 加密（永不随快照导出），双重拦截银行卡/支付密码/助记词，所有接口严格限本机桌面创始人访问；支持按部门/员工授权仅元信息索引、全量密文与恢复备注全局脱敏、15 秒限时查看、防历史记录 30 秒/退出自动清空复制与无密文审计日志。',
      summaryZhHant:
        '採用獨立密文儲存於 bots/ 之外並強制校驗系統鑰匙圈／DPAPI 加密（永不隨快照匯出），雙重攔截銀行卡／支付密碼／助記詞，所有介面嚴格限本機桌面創辦人存取；支援依部門／員工授權僅中繼資料索引、全量密文與復原備註全域去敏、15 秒限時檢視、防歷史紀錄 30 秒／結束自動清除複製與無密文稽核紀錄。'
    }
  ]
}
