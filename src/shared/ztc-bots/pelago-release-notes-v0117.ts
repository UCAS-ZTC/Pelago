// In-app trilingual release note entry for Pelago v0.1.17.
import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0117_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.17',
  tag: 'v0.1.17',
  titleEn: 'Full Independence & Polish: Zero Dead Cloud Surfaces, P0 Fixes & Deep Brand Detachment',
  titleZh: '全面独立与深度打磨：清除云端死入口、打通 P0 核心断点与系统级去 Orca 化',
  titleZhHant: '全面獨立與深度打磨：清除雲端死入口、打通 P0 核心斷點與系統級去 Orca 化',
  descriptionEn:
    'Completes a full three-phase product independence overhaul: removes dead legacy cloud surfaces (replacing Artifacts with Pelago Local Verified Artifacts and Mobile with Feishu/Telegram IM Bridge + LAN/Tailscale pairing), unlocks governed CLI actions for Pelago Direct employees, fixes CJK @mentions and strict external IDE quota gating, closes P1 Company/Engineering/SOP/Snapshot/MCP bugs, completes 474/474 zh-Hant bot templates, and brings Pelago brand independence across prompts, OAuth pages, mobile companion, pelago:// protocol, and Windows identity with 100% lossless upgrades.',
  descriptionZh:
    '完成三阶段全产品独立化重构：彻底清除旧云端死入口（产物页切换至本地可信产物库、手机端聚焦飞书/Telegram 与局域网直连）、解锁 Pelago Direct 员工全部治理 CLI 并置顶默认引擎、修复群聊中文 @提及与外部 IDE 配额严格零偷跑；全面修补公司模式/组织架构/快照安全/工程模式 IDE/SOP 记忆输出/本地 MCP 等 P1 缺陷并补全 474/474 繁中模板；全链路净化 AI 提示词、OAuth 回调页、移动端与 Windows 身份/`pelago://` 双协议/`pelago` CLI，并保障老用户无损覆盖升级。',
  descriptionZhHant:
    '完成三階段全產品獨立化重構：徹底清除舊雲端死入口（產物頁切換至本機可信產物庫、行動端聚焦飛書／Telegram 與區域網路直連）、解鎖 Pelago Direct 員工全部治理 CLI 並置頂預設引擎、修復群聊中文 @提及與外部 IDE 配額嚴格零偷跑；全面修補公司模式／組織架構／快照安全／工程模式 IDE／SOP 記憶輸出／本機 MCP 等 P1 缺陷並補齊 474/474 繁中範本；全鏈路淨化 AI 提示詞、OAuth 回調頁、行動端與 Windows 身分／`pelago://` 雙協定／`pelago` CLI，並保障舊使用者無損覆蓋升級。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.17`,
  highlights: [
    {
      titleEn: 'Zero Dead Cloud Surfaces & Local Verified Artifacts',
      titleZh: '彻底清除云端死入口，产物页全面切换本地可信产物库',
      titleZhHant: '徹底清除雲端死入口，產物頁全面切換本機可信產物庫',
      summaryEn:
        'Quarantines legacy cloud auth, share links (app.orca.dev), cloud connectors, fake telemetry/support upload, and App Store redirects; rewires all 6 Artifacts entry points to Pelago Local Verified Artifacts and leads Mobile Companion with Feishu/Telegram IM Bridge and LAN/Tailscale pairing.',
      summaryZh:
        '硬隔离全部旧云端鉴权、链接分享、云连接器与失效遥测/商店卡片；全产品 6 处产物入口统一接入免登录的 Pelago 本地可信产物库，手机端聚焦已实测可用的飞书/Telegram 桥接与局域网直连。',
      summaryZhHant:
        '硬隔離全部舊雲端鑑權、連結分享、雲連線器與失效遙測／商店卡片；全產品 6 處產物入口統一接入免登入的 Pelago 本機可信產物庫，行動端聚焦已實測可用的飛書／Telegram 橋接與區域網路直連。'
    },
    {
      titleEn: 'Pelago Direct Governance Tools, CJK @Mentions & Strict External IDE Gating',
      titleZh: '解锁 Pelago Direct 治理能力、修复中文 @提及与配额栏零偷跑',
      titleZhHant: '解鎖 Pelago Direct 治理能力、修復中文 @提及與配額欄零偷跑',
      summaryEn:
        'Promotes pelago-direct to #1 default engine and mints fail-closed session tokens for governed bot CLI actions; fixes CJK punctuation and no-space @mentions in group rooms; enforces pelagoEnabledExternalAgents across all 12 background quota pollers and UI bars.',
      summaryZh:
        '将 Pelago Direct 升至默认引擎首位并签发受控会话令牌解锁共享记忆、委派与汇报等全部治理动作；修复群聊中文标点与紧邻汉字 @提及；全链路严格执行外部 IDE 默认关闭开关，杜绝后台静默采集未启用 IDE 额度。',
      summaryZhHant:
        '將 Pelago Direct 升至預設引擎首位並簽發受控工作階段權杖解鎖共享記憶、委派與彙報等全部治理動作；修復群聊中文標點與緊鄰漢字 @提及；全鏈路嚴格執行外部 IDE 預設關閉開關，杜絕背景靜默採集未啟用 IDE 額度。'
    },
    {
      titleEn: 'Company & Engineering Mode P1 Fixes, 474/474 zh-Hant Templates & Local MCP Check',
      titleZh: '双模式体验全闭环、474 套繁中模板补齐与本地 MCP 校验',
      titleZhHant: '雙模式體驗全閉環、474 套繁中範本補齊與本機 MCP 校驗',
      summaryEn:
        'Fixes onboarding starter-role deployment, Briefing Needs-You inbox visibility, bot.create audit rollback cleanup, snapshot head restoration & autonomous-escalation guard, Engineering Mode Checks/Explorer shortcuts/Quick Open/New Code File, SOP memory target selectors, pure-local MCP validation, and 474/474 zh-Hant template parity.',
      summaryZh:
        '修复新手蓝图部署、简报待处理收件箱隐藏、`bot.create` 完整安全回滚、公司快照部门负责人恢复与自治升级安全确认、工程模式 Checks/文件树快捷键/快搜与任意代码文件新建、SOP 记忆目标选择器、纯本地 MCP 校验，并补全全部 474/474 繁中模板与 38 条存量单测。',
      summaryZhHant:
        '修復新手藍圖部署、簡報待處理收件匣隱藏、`bot.create` 完整安全回滾、公司快照部門負責人恢復與自治升級安全確認、工程模式 Checks／檔案樹快捷鍵／快搜與任意程式碼檔案新建、SOP 記憶目標選擇器、純本機 MCP 校驗，並補齊全部 474/474 繁中範本與 38 條存量單測。'
    },
    {
      titleEn: 'Deep Brand Detachment, pelago:// Protocol & Native Windows pelago.exe CLI',
      titleZh: '深度品牌独立、`pelago://` 双协议与 Windows 原生 `pelago` CLI',
      titleZhHant: '深度品牌獨立、`pelago://` 雙協定與 Windows 原生 `pelago` CLI',
      summaryEn:
        'Purges residual Orca copy across bot prompts, preload/web/main errors, OAuth screens, and mobile companion (blocking upstream diagnostics POST); switches app identity to Pelago while keeping %APPDATA%\\Orca for lossless upgrades, registers pelago:// alongside orca://, and ships native bin/pelago.exe.',
      summaryZh:
        '全链路净化员工提示词、Chrome 商店按钮、主进程报错、OAuth 回调页与移动端（并阻断上游诊断回传）；应用身份全面切换为 Pelago 同时锁定既有用户目录保障 100% 无损覆盖升级，注册 `pelago://` 双协议并同步内置 Windows 原生 `pelago.exe` 启动器。',
      summaryZhHant:
        '全鏈路淨化員工提示詞、Chrome 商店按鈕、主行程報錯、OAuth 回調頁與行動端（並阻斷上游診斷回傳）；應用身分全面切換為 Pelago 同時鎖定既有使用者目錄保障 100% 無損覆蓋升級，註冊 `pelago://` 雙協定並同步內建 Windows 原生 `pelago.exe` 啟動器。'
    }
  ]
}
