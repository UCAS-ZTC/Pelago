// In-app trilingual release note entry for Pelago v0.1.23.
import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0123_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.23',
  tag: 'v0.1.23',
  titleEn:
    'Full Desktop Adaptive Layout, Theme Contrast, IME/Keyboard Ergonomics, Scale & Anti-Data-Loss Overhaul',
  titleZh: '桌面端全量自适应布局、Nebula 主题对比度、IME/快捷键、规模化与防丢稿加固',
  titleZhHant: '桌面端全量自適應版面、Nebula 主題對比度、IME／快捷鍵、規模化與防遺失強化',
  descriptionEn:
    'Completes a comprehensive desktop-wide adaptive-layout and deep blind-spot remediation across 365 source files (verified by 3 independent code reviews and live Electron tests): eliminates wide-screen voids, floating status-capsule collisions, and container-breakpoint cramping across Settings, Shared Brain, Department Memory, Org Chart, Briefing, Automation, and IDE mode; fixes Zen-mode window-control overlaps & drag regions, narrow-drawer Escape/close-button hazards, RightSidebar width reservations, and Nebula Aura Light/Midnight surface contrast; upgrades CJK IME guards, inline Escape scoping, streaming drag-select scroll stability, and full Chinese localization of all 7 built-in SOP blueprints; and adds 500-model/500-fact pagination, 30+ bot sidebar search/collapse, SOUL.md & SOP unsaved-edit protection, real-time cross-view sync, and reload persistence.',
  descriptionZh:
    '基于多轮全模块自适应审计、5 路深度盲区调研与 3 路独立代码审查（共 365 个桌面源码文件），彻底修复宽屏空白空缺、悬浮胶囊碰撞遮挡与窄容器挤压错乱；打磨 Nebula Aura 浅/深色、云母/壁纸材质与减弱特效下的 AA 对比度；修复禅专注模式窗口控制碰撞与拖动区、窄屏抽屉误关应用与 Esc 失效；补齐中文 IME、行内 Esc 作用域、模态框快捷键隔离与流式划词不跳底；全量汉化 7 套内置 SOP 产线蓝图、统一导航路标与术语并补回事件预设变量；并全面上线 500 模型/记忆分页与可搜索选择器、30+ 员工侧栏搜索与部门折叠、SOUL.md 与 SOP 编排器防丢稿保护、跨视图实时同步及工作状态持久化。',
  descriptionZhHant:
    '基於多輪全模組自適應稽核、5 路深度盲區調研與 3 路獨立程式碼審查（共 365 個桌面原始碼檔案），徹底修復寬螢幕空白空缺、懸浮膠囊碰撞遮擋與窄容器擠壓錯亂；打磨 Nebula Aura 淺／深色、雲母／桌布材質與減弱特效下的 AA 對比度；修復禪專注模式視窗控制碰撞與拖動區、窄螢幕抽屜誤關應用與 Esc 失效；補齊中文 IME、行內 Esc 作用域、模態框快捷鍵隔離與串流選字不跳底；全量漢化 7 套內建 SOP 產線藍圖、統一導覽路標與術語並補回事件預設變數；並全面上線 500 模型／記憶分頁與可搜尋選擇器、30+ 員工側欄搜尋與部門摺疊、SOUL.md 與 SOP 編排器防遺失保護、跨檢視即時同步及工作狀態持久化。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.23`,
  highlights: [
    {
      titleEn: 'Adaptive Desktop Layout, Floating Capsule Clearance & Zen/Narrow Safety',
      titleZh: '全桌面端容器自适应、悬浮胶囊零遮挡与禅模式/窄屏安全修复',
      titleZhHant: '全桌面端容器自適應、懸浮膠囊零遮擋與禪模式／窄螢幕安全修復',
      summaryEn:
        'Replaces the rigid 784px Settings cap with responsive tiers (64rem/88rem) and caps ultrawide Shared Brain/Briefing views at 108rem; converts nested grids to @container queries across Settings, Shared Brain, Models, Pipelines, A2A, IM, and Org dialogs; turns Department Memory into an auto-fit grid with inline MEMORY.md editing and fixes degenerate ".." repo labels; keeps the floating status capsule single-line, solid under Reduce Effects, and dynamically offset past expanded/rail/Settings sidebars; fixes Zen-mode window-control clearance & drag regions, narrow-drawer dark scrims/Escape/top insets, RightSidebar sibling width reservations, and short-viewport sticky dialog footers.',
      summaryZh:
        '解除设置页 784px 窄栏限制并按页面分档自适应（64rem/88rem），超宽屏非架构页收窄至 108rem；将设置、共享大脑、模型目录、SOP 编排器（9 个子节点表单）、A2A/IM 与组织弹窗全面迁移至 @container 容器查询；部门记忆改为 auto-fit 满宽网格并内联展示 MEMORY.md 编辑区，同时修复异常「..」项目标签；悬浮状态胶囊单行防重影、实时避让侧栏折叠与设置页，并修复禅模式窗口按钮遮挡与拖动区、窄屏抽屉深色遮罩/Esc/顶部避让、RightSidebar 槽位保留宽与矮屏弹窗页脚吸底。',
      summaryZhHant:
        '解除設定頁 784px 窄欄限制並依頁面分檔自適應（64rem/88rem），超寬螢幕非架構頁收窄至 108rem；將設定、共享大腦、模型目錄、SOP 編排器（9 個子節點表單）、A2A／IM 與組織彈窗全面遷移至 @container 容器查詢；部門記憶改為 auto-fit 滿寬網格並內聯展示 MEMORY.md 編輯區，同時修復異常「..」專案標籤；懸浮狀態膠囊單行防重影、即時避讓側欄摺疊與設定頁，並修復禪模式視窗按鈕遮擋與拖動區、窄螢幕抽屜深色遮罩／Esc／頂部避讓、RightSidebar 槽位保留寬與矮螢幕彈窗頁腳吸底。'
    },
    {
      titleEn: 'Nebula/Dark Contrast, CJK IME/Escape/Autoscroll & Full Chinese Blueprints',
      titleZh: 'Nebula 浅深色对比度、中文 IME/快捷键/流式划词与全量蓝图中文化',
      titleZhHant: 'Nebula 淺深色對比度、中文 IME／快捷鍵／串流選字與全量藍圖中文化',
      summaryEn:
        'Elevates sunken popovers/dialogs in Nebula Aura Light & Midnight and tunes secondary/muted/destructive/warning/skeleton/Mermaid/scrollbar tokens to clear WCAG AA (>= 4.5:1) with readable Mica/wallpaper scrims and Classic-palette parity. Adds canonical isImeOwnedKeyboardEvent guards across raw inputs & capture Escape listeners, [data-inline-escape-scope] Sheet/BotSettings protection, modal-aware shortcut isolation, War Room dock-fit, picker flip()/shift(), and deadlock-free drag-select autoscroll. Localizes all 7 built-in SOP blueprints (58 keys), removes hardcoded Orca runtime links/errors, restores dropped Chinese event-preset variables, unifies navigation breadcrumbs & terms, and mirrors updates across Simplified and Traditional Chinese.',
      summaryZh:
        '全面抬升 Nebula Aura 浅/深色下沉弹窗并调优次级文字、破坏性/警告按钮、骨架屏、图表网格、滚动条、Mermaid、CSV 高亮与云母/壁纸蒙层达到 WCAG AA 对比度；补齐全部原始输入框与捕获 Esc 的中文 IME 保护（含 keyCode 229）、行内编辑 Esc 作用域隔离、弹窗后快捷键隔离、战情室矮屏适配、@mention 自动翻转与无死锁流式划词；全量汉化 7 套内置 SOP 产线蓝图，清除硬编码 Orca 报错与链接，补回 3 套中文事件预设丢失变量，并统一简繁设置路标与核心术语。',
      summaryZhHant:
        '全面抬升 Nebula Aura 淺／深色下沉彈窗並調優次級文字、破壞性／警告按鈕、骨架屏、圖表網格、捲動軸、Mermaid、CSV 高亮與雲母／桌布蒙層達到 WCAG AA 對比度；補齊全部原始輸入框與捕獲 Esc 的中文 IME 保護（含 keyCode 229）、行內編輯 Esc 作用域隔離、彈窗後快捷鍵隔離、戰情室矮螢幕適配、@mention 自動翻轉與無死鎖串流選字；全量漢化 7 套內建 SOP 產線藍圖，清除硬編碼 Orca 報錯與連結，補回 3 套中文事件預設遺失變數，並統一簡繁設定路標與核心術語。'
    },
    {
      titleEn: '500-Scale Performance, Unsaved-Edit Safety, Live Sync & Persistence',
      titleZh: '大规模性能优化、防丢稿保护、跨视图实时同步与状态持久化',
      titleZhHant: '大規模效能最佳化、防遺失保護、跨檢視即時同步與狀態持久化',
      summaryEn:
        'Paginates and debounces 500-model catalogs & 500+ shared memories with lazy Popover mounting and a searchable employee model picker; pins Company Sidebar nav with search/department collapse and rail channel monograms; adds balanced 4-column Org Pyramid wrapping, drag-handle panning, and Pyramid/List search-jump; switches Briefing card reordering to bounded 8-way concurrency; protects SOUL.md conflicts (Overwrite vs Reload, never clobbering drafts), SOP Composer, Department Memory, Topics, Vault, Event Rules, and Model Routing Center sheets with explicit dirty guards; locks Governance approvals with Set concurrency + 2-step Audit Rollback confirmation; eliminates channel/vault/default-model silent catches; wires real-time cross-view sync; and persists sub-tabs, selected host, filters, AskChief drafts, and scroll positions.',
      summaryZh:
        '为 500 模型目录与 500+ 共享记忆引入 150ms 防抖、50 行分页、懒挂载 Popover 与可搜索员工模型选择器；主侧栏固定顶导航并支持搜索、部门折叠与图标轨频道徽章；组织架构支持根部门 4 列换行、手柄拖拽平移与双视图搜索跳转；简报排序升级为 8 路并发分块；SOUL.md 冲突保留草稿并提供「覆盖/重载」双选，SOP 编排器、专题、部门记忆、凭据、事件规则、模型抽屉与组织检查器全线补齐未保存离开拦截；治理审批改用 Set 并发锁与回滚二次确认，消除频道齿轮/凭据库/默认模型静默吞错；打通主进程实时变更推送并持久化子页、宿主、筛选、AskChief 草稿与滚动位置。',
      summaryZhHant:
        '為 500 模型目錄與 500+ 共享記憶引入 150ms 防抖、50 列分頁、懶掛載 Popover 與可搜尋員工模型選擇器；主側欄固定頂部導覽並支援搜尋、部門摺疊與圖示軌頻道徽章；組織架構支援根部門 4 欄換行、手把拖動平移與雙檢視搜尋跳轉；簡報排序升級為 8 路併發分塊；SOUL.md 衝突保留草稿並提供「覆蓋／重載」雙選，SOP 編排器、專題、部門記憶、憑證、事件規則、模型抽屜與組織檢查器全線補齊未儲存離開攔截；治理審批改用 Set 併發鎖與回滾二次確認，消除頻道齒輪／憑證庫／預設模型靜默吞錯；打通主程序即時變更推送並持久化子頁、宿主、篩選、AskChief 草稿與捲動位置。'
    }
  ]
}
