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
    version: '0.0.7',
    tag: 'v0.0.7',
    titleEn: 'Executive Atelier Inner Canvas, War Room Channels & Configurable Quota Dock',
    titleZh: 'Executive Atelier 浮岛工位、部门作战室与可配置模型额度 Dock',
    titleZhHant: 'Executive Atelier 浮島工位、部門作戰室與可設定模型額度 Dock',
    descriptionEn:
      'Floating inset stage with zero nested IDE chrome, 256px/64px collapsible roster & monogram avatars, redesigned Employee Desk & 3-tab dossier, War Room group channels, and 3-style configurable 12-provider Model Quota Dock.',
    descriptionZh:
      '浮岛圆角舞台与单标签栏隐藏、256px 部门分组花名册与 64px 智能头像轨、几何 Monogram 徽章、重塑员工工位与三标签右侧档案抽屉、部门作战室频道，以及 4 维度可配置 12 家模型额度状态条。',
    descriptionZhHant:
      '浮島圓角舞台與單分頁列隱藏、256px 部門分組名冊與 64px 智慧頭像軌、幾何 Monogram 徽章、重塑員工工位與三分頁右側檔案抽屜、部門作戰室頻道，以及 4 維度可設定 12 家模型額度狀態列。',
    releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.0.7`,
    highlights: [
      {
        titleEn: 'Floating Inset Stage & Single-Tab Suppression',
        titleZh: '浮岛舞台与去除单标签 IDE 条',
        titleZhHant: '浮島舞台與移除單分頁 IDE 列',
        summaryEn:
          'Wraps the active workspace in a single crisp rounded card over the sidebar tray, removes duplicate RailPage headers, and moves desk session/split actions into the 44px top bar when only one tab is open.',
        summaryZh:
          '主内容区以单层圆角浮岛卡片嵌入外托盘，消除嵌套边框与重复标题栏；员工工位与频道仅开单标签时自动隐藏 IDE 标签条，将新建会话、分屏与外观设置收拢至 44px 顶栏。',
        summaryZhHant:
          '主內容區以單層圓角浮島卡片嵌入外托盤，消除巢狀邊框與重複標題列；員工工位與頻道僅開單分頁時自動隱藏 IDE 分頁列，將新增對話、分割與外觀設定收攏至 44px 頂列。'
      },
      {
        titleEn: '256px Grouped Roster, 64px Avatar Rail & Monogram Badges',
        titleZh: '256px 分组花名册、64px 头像轨与几何 Monogram 徽章',
        titleZhHant: '256px 分組名冊、64px 頭像軌與幾何 Monogram 徽章',
        summaryEn:
          'Groups employees by Leadership / Department / Unassigned with full two-line names and live presence dots, auto-collapses to a 64px avatar rail when browsing Code Projects, and adds theme-matched Monogram badges plus Classic monochrome toggle.',
        summaryZh:
          '按管理层 / 部门 / 待编组呈现双行员工卡片（不再截断中文名与引擎名），展开代码仓库树时自动折叠为 64px 头像轨并支持关闭恢复；默认启用随主题自适应的几何 Monogram 徽章（自定义上传头像始终优先，支持一键切回卡通形象与经典黑白配色）。',
        summaryZhHant:
          '按管理層 / 部門 / 待編組呈現雙行員工卡片（不再截斷中文名與引擎名），展開程式碼倉庫樹時自動摺疊為 64px 頭像軌並支援關閉恢復；預設啟用隨主題自適應的幾何 Monogram 徽章（自訂上傳頭像始終優先，支援一鍵切回卡通形象與經典黑白配色）。'
      },
      {
        titleEn: 'Employee Desk, Slim Elevated Composer & 3-Tab Dossier',
        titleZh: '员工工位、精简抬升输入器与三标签档案抽屉',
        titleZhHant: '員工工位、精簡抬升輸入器與三分頁檔案抽屜',
        summaryEn:
          'Adds role-aware starter cards, real SOUL.md charter & direct-report @mention chips, folds 4 external prompt chips into a sleek Quick Actions menu, lifts light-mode composer contrast, and opens a 3-tab dossier (Profile / Memory / Files) by default at >= 1280px.',
        summaryZh:
          '全新员工工位空状态呈现真实 SOUL.md 职责、直属下级真实 @提及胶囊与 3 张角色启动卡；输入器折叠冗余路径与 4 枚外置按钮为单行「快捷能力」菜单并增强浅色主题卡片层次；>=1280px 宽屏默认展开「档案 / 记忆 / 文件」三标签抽屉。',
        summaryZhHant:
          '全新員工工位空狀態呈現真實 SOUL.md 職責、直屬下級真實 @提及膠囊與 3 張角色啟動卡；輸入器摺疊冗餘路徑與 4 枚外置按鈕為單行「快捷能力」選單並增強淺色主題卡片層次；>=1280px 寬螢幕預設展開「簡介 / 記憶 / 檔案」三分頁抽屜。'
      },
      {
        titleEn: 'Department War Room Channels',
        titleZh: '协作频道升级为部门作战室（War Room）',
        titleZhHant: '協作頻道升級為部門作戰室（War Room）',
        summaryEn:
          'Pins a clickable member @mention strip with live status dots at the top of group channels, adds collaborative empty-state starters, supports threads & in-channel terminals, and adds a 3-tab channel context drawer (Team / Memory / Files).',
        summaryZh:
          '频道顶部新增可横向滚轮滑动的成员 @提及快捷条与 @everyone 广播按钮，重做空态协作启动卡，支持话题线程态与频道内打开终端，并配备「部门 / 记忆 / 产物」三标签右侧抽屉。',
        summaryZhHant:
          '頻道頂部新增可橫向滾輪滑動的成員 @提及快捷列與 @everyone 廣播按鈕，重做空態協作啟動卡，支援話題執行緒態與頻道內開啟終端機，並配備「部門 / 記憶 / 產物」三分頁右側抽屜。'
      },
      {
        titleEn: '4-Dimension Configurable Model Quota Dock',
        titleZh: '4 维度可配置底部模型额度状态条',
        titleZhHant: '4 維度可設定底部模型額度狀態列',
        summaryEn:
          'Switch live between Capsule Dock (default 34px tray pills), Floating Frosted Pill (0px bar height), and Compact Bar (24px), plus visibility timing, remaining/used percentage toggle, idle-badge folding, and per-provider toggles in Settings -> Appearance, sidebar footer, and Ctrl/Cmd+J.',
        summaryZh:
          '支持「圆角胶囊 Dock（默认）/ 悬浮磨砂胶囊（省纵向高度）/ 经典紧凑条」3 种外观形态可视化切换，配合显示时机、剩余/已用百分比口径、折叠空闲噪点项与 12 家提供商独立开关，并在设置页、左栏菜单、底栏菜单与 Ctrl/Cmd+J 均可一键切换。',
        summaryZhHant:
          '支援「圓角膠囊 Dock（預設）/ 懸浮磨砂膠囊（省縱向高度）/ 經典緊湊列」3 種外觀形態視覺化切換，配合顯示時機、剩餘/已用百分比口徑、摺疊閒置噪點項與 12 家供應商獨立開關，並在設定頁、左欄選單、底列選單與 Ctrl/Cmd+J 均可一鍵切換。'
      }
    ]
  },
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
