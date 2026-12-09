import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V009_RELEASE_NOTE: PelagoReleaseNoteEntry = {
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
}
