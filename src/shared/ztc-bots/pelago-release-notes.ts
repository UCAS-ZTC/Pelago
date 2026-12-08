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
  {
    version: '0.0.8',
    tag: 'v0.0.8',
    titleEn: 'Deep Sub-Page Overhaul: Org Rail, Shared Brain OS & Flow Cards',
    titleZh: '内部子页全面换骨：组织治理侧栏、共享大脑双栏与自动化规则流',
    titleZhHant: '內部子頁全面換骨：組織治理側欄、共享大腦雙欄與自動化規則流',
    descriptionEn:
      'Completes the Executive Atelier wave across internal sub-pages: Briefing topbar filter popover, Organization right 3-tab governance rail, Shared Brain topbar tabs & 2-column Knowledge OS, Automations visual rule flow cards & live timeline, 5-group Settings with collapsible advanced options, Mobile Companion floating-stage polish, and local-only GitHub Issue crash reporting.',
    descriptionZh:
      '完成 Executive Atelier 第二阶段内部子页深度重构：简报顶栏筛选浮层、组织架构单顶栏与右侧三标签治理栏、共享大脑顶栏五标签与双栏知识库、自动化可视化规则流与实时事件时间线、设置页 5 语义分组与可折叠高级选项、手机端协同浮岛重构，以及本地脱敏 GitHub Issue 崩溃上报。',
    descriptionZhHant:
      '完成 Executive Atelier 第二階段內部子頁深度重構：簡報頂列篩選浮層、組織架構單頂列與右側三分頁治理欄、共享大腦頂列五分頁與雙欄知識庫、自動化視覺化規則流與即時事件時間線、設定頁 5 語意分組與可摺疊進階選項、手機端協同浮島重構，以及本地脫敏 GitHub Issue 當機回報。',
    releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.0.8`,
    highlights: [
      {
        titleEn: 'Briefing TopBar Filter & Organization Right Governance Rail',
        titleZh: '简报顶栏筛选浮层与组织架构右侧治理栏',
        titleZhHant: '簡報頂列篩選浮層與組織架構右側治理欄',
        summaryEn:
          'Moves Briefing card search, owner, and tag filters into a Ctrl/Cmd+F popover inside the 44px top bar and removes duplicate Quick Jump triggers. Consolidates Organization controls into a single top bar and pairs the org chart with a lazy-sticky 3-tab right rail (Overview / Approvals / FinOps) above 940px.',
        summaryZh:
          '将简报卡片搜索、归属与标签筛选收拢至 44px 顶栏弹出浮层（支持 Ctrl/⌘+F）并去除重复快速跳转按钮；组织架构操作统一收敛至单顶栏，宽屏下右侧并排呈现「概览 / 审批 / 成本」三标签治理侧栏（无假数据，切换零重复请求）。',
        summaryZhHant:
          '將簡報卡片搜尋、歸屬與標籤篩選收攏至 44px 頂列彈出浮層（支援 Ctrl/⌘+F）並移除重複快速跳轉按鈕；組織架構操作統一收斂至單頂列，寬螢幕下右側並排呈現「概覽 / 審批 / 成本」三分頁治理側欄（無假資料，切換零重複請求）。'
      },
      {
        titleEn: 'Shared Brain TopBar Tabs & 2-Column Knowledge OS',
        titleZh: '共享大脑顶栏 5 标签与双栏知识库布局',
        titleZhHant: '共享大腦頂列 5 分頁與雙欄知識庫版面',
        summaryEn:
          'Promotes all 5 Shared Brain views (Memory, Company SOUL, Dept Memory, Defaults, Model Routing) into the unified top bar with a frameless 2-column layout, source/keyword memory filter pills, and a sticky real-data side rail for sparse inheritance switches, 3-tier model status, and 7-day routing ledger.',
        summaryZh:
          '将共享记忆、公司宪章、部门记忆、默认继承与模型路由 5 个标签提升至统一顶栏，正文采用去框双栏知识库布局；记忆页支持关键词搜索与来源胶囊筛选，右侧粘性栏实时展示默认继承开关、三级模型路由状态与 7 天路由账本。',
        summaryZhHant:
          '將共享記憶、公司憲章、部門記憶、預設繼承與模型路由 5 個分頁提升至統一頂列，主體採用無框雙欄知識庫版面；記憶頁支援關鍵字搜尋與來源膠囊篩選，右側黏性欄即時顯示預設繼承開關、三級模型路由狀態與 7 天路由帳本。'
      },
      {
        titleEn: 'Automations Visual Rule Flow Cards & Live Event Timeline',
        titleZh: '自动化可视化规则流卡片与实时事件时间线',
        titleZhHant: '自動化視覺化規則流卡片與即時事件時間線',
        summaryEn:
          'Redesigns event routing rules as Trigger -> Condition -> Action flow cards covering all 6 route actions, dynamic org selectors, and missing-employee warnings, paired with a sticky live event stream timeline for 1-click JSON inspection and replay.',
        summaryZh:
          '将事件路由规则重塑为「触发器 → 条件 → 动作」可视化流程卡片（完整覆盖 6 类路由动作、动态组织选择器与缺失员工告警），宽屏右侧配备粘性实时事件时间线，点击即可展开 JSON 返回值并一键重放。',
        summaryZhHant:
          '將事件路由規則重塑為「觸發器 → 條件 → 動作」視覺化流程卡片（完整涵蓋 6 類路由動作、動態組織選擇器與缺失員工告警），寬螢幕右側配備黏性即時事件時間線，點擊即可展開 JSON 回傳值並一鍵重放。'
      },
      {
        titleEn: '5-Group Settings Consolidation & Full Quota Search',
        titleZh: '设置页 5 语义分组与额度条全链路搜索',
        titleZhHant: '設定頁 5 語意分組與額度列全鏈路搜尋',
        summaryEn:
          'Maps all 40 static panes cleanly into 5 groups (29 shown, 10 relocated to their workspaces, 1 omitted), collapses 12 low-frequency IDE items behind a toggle while keeping deep links, warnings, and search visible, and indexes Quota Bar and shell appearance keywords across English, Simplified Chinese, and Traditional Chinese.',
        summaryZh:
          '梳理全部 40 个静态设置面板（29 项归入 5 个语义分组、10 项迁入对应工作区、1 项隐藏），默认折叠 12 项低频 IDE 选项（搜索、深链与告警自动显露），并打通额度条与壳层外观的中英繁端到端搜索。',
        summaryZhHant:
          '梳理全部 40 個靜態設定面板（29 項歸入 5 個語意分組、10 項遷入對應工作區、1 項隱藏），預設摺疊 12 項低頻 IDE 選項（搜尋、深層連結與告警自動顯露），並打通額度列與殼層外觀的中英繁端到端搜尋。'
      },
      {
        titleEn: 'Mobile Companion Polish & GitHub Issue Crash Reports',
        titleZh: '手机端协同浮岛美化与 GitHub Issue 崩溃上报',
        titleZhHant: '手機端協同浮島美化與 GitHub Issue 當機回報',
        summaryEn:
          'Frames desktop Mobile Companion inside an Atelier 2-column card with an E2EE v2 / direct-LAN status strip and pure-white QR quiet zone (zero changes to mobile/ or pairing protocol v3). Redirects crash reports to copy locally redacted diagnostics and open UCAS-ZTC/Pelago Issues with zero background telemetry.',
        summaryZh:
          '桌面端手机协同页升级为 Atelier 双栏卡片与 E2EE v2 / 免账号直连状态条，严格保留纯白 QR 留白、mobile/ 与配对协议 v3 零改动；崩溃弹窗改为一键复制本地脱敏诊断并跳转 Pelago GitHub Issue，继续保持主进程零外呼。',
        summaryZhHant:
          '桌面端手機協同頁升級為 Atelier 雙欄卡片與 E2EE v2 / 免帳號直連狀態列，嚴格保留純白 QR 留白、mobile/ 與配對協定 v3 零改動；當機彈窗改為一鍵複製本地脫敏診斷並跳轉 Pelago GitHub Issue，繼續保持主程序零外呼。'
      },
      {
        titleEn: 'Secondary Sub-Pages, Popover Polish & Trilingual Copy Sweep',
        titleZh: '其余子页统一、浮层细节打磨与三语术语收口',
        titleZhHant: '其餘子頁統一、浮層細節打磨與三語術語收口',
        summaryEn:
          'Collapses RailPage headers into the single 44px top bar across Schedules, Skills, Plugins, Tasks, and Artifacts; refreshes Stats (with Pelago Fleet Sails share card), Disk Space, Projects landing, Org list view, and 9 unpadded popovers; removes duplicate Settings/Defaults chrome, harmonizes Nebula Aura accent tokens, aligns GitHub Star to UCAS-ZTC/Pelago, and cleans up 170+ residual labels and mistranslations.',
        summaryZh:
          '将定时例程、技能库、插件、任务与产物的操作栏收拢至单层顶栏；升级统计（含 Pelago 帆标分享卡）、磁盘空间、项目空态（支持一键展开项目树）、组织列表视图与 9 处无内边距浮层；清除重复关闭按钮与嵌套边框、统一主题语义令牌与 GitHub Star 指向，并修复 Enter 键误译、AI 账户残留与 170+ 条三语覆盖。',
        summaryZhHant:
          '將排程例行、技能庫、外掛、任務與產物的操作列收攏至單層頂列；升級統計（含 Pelago 帆標分享卡）、磁碟空間、專案空態（支援一鍵展開專案樹）、組織清單檢視與 9 處無內邊距浮層；清除重複關閉按鈕與巢狀邊框、統一主題語意權杖與 GitHub Star 指向，並修正 Enter 鍵誤譯、AI 帳戶殘留與 170+ 條三語覆寫。'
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
