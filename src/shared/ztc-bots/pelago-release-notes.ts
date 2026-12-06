export type PelagoReleaseHighlight = {
  titleEn: string
  titleZh: string
  titleZhHant: string
  summaryEn: string
  summaryZh: string
  summaryZhHant: string
}

export type PelagoReleaseNoteEntry = {
  version: string
  tag: string
  titleEn: string
  titleZh: string
  titleZhHant: string
  descriptionEn: string
  descriptionZh: string
  descriptionZhHant: string
  releaseNotesUrl: string
  highlights: readonly PelagoReleaseHighlight[]
}

export const PELAGO_RELEASES_URL = 'https://github.com/UCAS-ZTC/Pelago/releases'
export const PELAGO_ISSUES_URL = 'https://github.com/UCAS-ZTC/Pelago/issues'
export const PELAGO_NEW_ISSUE_URL = 'https://github.com/UCAS-ZTC/Pelago/issues/new'

export const PELAGO_RELEASE_NOTES: readonly PelagoReleaseNoteEntry[] = [
  {
    version: '0.0.6',
    tag: 'v0.0.6',
    titleEn: 'Company Desk Shell, Zero Fake Data & Versioned Installer',
    titleZh: '全新 Company Desk 壳层、零假数据与 Pelago Setup 安装器',
    titleZhHant: '全新 Company Desk 殼層、零假資料與 Pelago Setup 安裝程式',
    descriptionEn:
      'Native 240px company roster shell, single 44px top bar, optional 3-mode model quota bar, inline L0 founder naming, zero synthetic data, and Pelago Setup.',
    descriptionZh:
      '全新 240px 公司花名册壳层与单层 44px 顶栏、可选 3 档 12 家模型额度状态条、L0 创始人名回退与原地编辑、全量去假数据，以及 Pelago Setup 带版本号安装包。',
    descriptionZhHant:
      '全新 240px 公司名冊殼層與單層 44px 頂列、可選 3 檔 12 家模型額度狀態列、L0 創辦人名稱回退與原地編輯、全量去假資料，以及 Pelago Setup 帶版本號安裝包。',
    releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.0.6`,
    highlights: [
      {
        titleEn: 'Company Desk Shell',
        titleZh: 'Company Desk 原生壳层',
        titleZhHant: 'Company Desk 原生殼層',
        summaryEn:
          'Unified 240px sidebar with live employee roster and active model pills, single 44px top bar, and zero-drop live terminals.',
        summaryZh:
          '取消窄图标轨与多层堆叠顶栏，改为统一 240px 公司花名册 + 单层 44px 顶栏；切换视图时活终端 0 中断。',
        summaryZhHant:
          '取消窄圖示軌與多層堆疊頂列，改為統一 240px 公司名冊 + 單層 44px 頂列；切換視圖時活終端 0 中斷。'
      },
      {
        titleEn: 'Zero Fake Data',
        titleZh: '彻底清除假数据与冗余控件',
        titleZhHant: '徹底清除假資料與冗餘控制項',
        summaryEn:
          'Removed the fake 3-color FinOps bar, duplicate demo buttons, and empty KPI tiles; three-state briefing reveals cards only from real activity.',
        summaryZh:
          '移除假 3 色 FinOps 条、重复示例入口与空 0 瓷砖；简报页按空态 / 安静态 / 活跃态渐进呈现真实数据。',
        summaryZhHant:
          '移除假 3 色 FinOps 條、重複範例入口與空 0 磚塊；簡報頁依空態 / 安靜態 / 活躍態漸進呈現真實資料。'
      },
      {
        titleEn: 'Optional Model Quota Status Bar',
        titleZh: '可选 3 档模型额度状态条（默认常驻）',
        titleZhHant: '可選 3 檔模型額度狀態列（預設常駐）',
        summaryEn:
          'Switch between always, projects-only, or hidden; keep live quota tracking for all 12 providers via the status bar or sidebar Quotas pill.',
        summaryZh:
          '支持常驻 / 仅代码工作区 / 隐藏 3 档切换；随时查看 12 家模型剩余额度，隐藏时可通过左栏底部 Quotas 胶囊展开。',
        summaryZhHant:
          '支援常駐 / 僅程式碼工作區 / 隱藏 3 檔切換；隨時查看 12 家模型剩餘額度，隱藏時可透過左欄底部 Quotas 膠囊展開。'
      },
      {
        titleEn: 'L0 Founder Inline Name & Account Fallback',
        titleZh: 'L0 创始人账号名回退与原地编辑',
        titleZhHant: 'L0 創辦人帳號名回退與原地編輯',
        summaryEn:
          'Resolves custom name -> signed-in account name -> preset default, persisted to defaults.json for both remote hosts and bot system prompts.',
        summaryZh:
          '优先级为自定义名 → 登录账号名 → 预设默认名；点击 L0 胶囊即可原地改名并同步至所有 AI 员工与远端主机。',
        summaryZhHant:
          '優先順序為自訂名 → 登入帳號名 → 預設名稱；點擊 L0 膠囊即可原地改名並同步至所有 AI 員工與遠端主機。'
      },
      {
        titleEn: 'Pelago Setup & Local-First Privacy',
        titleZh: 'Pelago Setup 安装器与非必要外呼切断',
        titleZhHant: 'Pelago Setup 安裝程式與非必要外呼切斷',
        summaryEn:
          'Branded versioned Windows installer with in-place zero-data-loss upgrade, local bilingual release notes, GitHub Issues feedback, and clear cloud relay disclosure.',
        summaryZh:
          '安装包升级为 Pelago-0.0.6-windows-setup.exe 并保留旧数据原位升级；What’s New 与反馈不再外呼 orca.dev，云账号透明标注为可选上游兼容中继。',
        summaryZhHant:
          '安裝包升級為 Pelago-0.0.6-windows-setup.exe 並保留舊資料原位升級；What’s New 與回饋不再外呼 orca.dev，雲端帳號透明標註為可選上游相容中繼。'
      }
    ]
  },
  {
    version: '0.0.5',
    tag: 'v0.0.5',
    titleEn: 'Fleet Sails Brand, Nebula Aura Themes & Adaptive Bento',
    titleZh: '舰队三帆图标、Nebula Aura 主题与自适应布局',
    titleZhHant: '艦隊三帆圖示、Nebula Aura 主題與自適應版面',
    descriptionEn:
      'Introduced Fleet Sails icon suite, Archipelago signature theme, bundled Nebula Aura 4-variant theme pack, adaptive Bento home, and unified 4-step wizard.',
    descriptionZh:
      '上线舰队三帆图标体系、Archipelago 标志主题、内置 Nebula Aura 四套主题、自适应 Bento 首页与统一 4 步引导向导。',
    descriptionZhHant:
      '上線艦隊三帆圖示體系、Archipelago 標誌主題、內建 Nebula Aura 四套主題、自適應 Bento 首頁與統一 4 步引導精靈。',
    releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.0.5`,
    highlights: []
  }
] as const

export function getPelagoReleaseNote(version: string): PelagoReleaseNoteEntry | null {
  const normalized = version.trim().replace(/^v/i, '')
  return PELAGO_RELEASE_NOTES.find((entry) => entry.version === normalized) ?? null
}

export function getLatestPelagoReleaseNote(): PelagoReleaseNoteEntry {
  return PELAGO_RELEASE_NOTES[0]
}
