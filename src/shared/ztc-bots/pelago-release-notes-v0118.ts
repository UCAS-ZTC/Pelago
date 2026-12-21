// In-app trilingual release note entry for Pelago v0.1.18.
import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0118_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.18',
  tag: 'v0.1.18',
  titleEn: 'Core Parity, Dead-Surface Purge & Deep UI Brand Cleanup',
  titleZh: '核心能力闭环、假/死入口清零与 UI 深度去 Orca 化',
  titleZhHant: '核心能力閉環、假／死入口清零與 UI 深度去 Orca 化',
  descriptionEn:
    'Delivers native Pelago Direct skills, session-claimed non-image attachments, enforced model tier policies, Look Around, zero-token /help, and real FinOps Stats; eliminates Plugins bypasses, dead standalone mobile QR traps, blank Linear pages, broken SOP blueprints, and PowerShell webhook escaping failures; switches CLI registration & help to pelago and purges remaining visible UI Orca residuals and whale icons.',
  descriptionZh:
    '全面打通 Pelago Direct 共享/自有/项目技能、非图片附件只读与溯源、常规对话模型层级硬管控、主动巡检、零 Token /help 与实时 FinOps 统计页；清零 Plugins 漏网入口、独立版手机页失效二维码、Linear 空白页、必败 SOP 模板与 Windows PowerShell Webhook 语法错误；CLI 注册与帮助切换为 pelago 并移除外观鲸鱼图标、幽灵搜索项与残余 Orca 界面文案。',
  descriptionZhHant:
    '全面打通 Pelago Direct 共享／自有／專案技能、非圖片附件唯讀與溯源、常規對話模型層級硬管控、主動巡檢、零 Token /help 與即時 FinOps 統計頁；清零 Plugins 漏網入口、獨立版手機頁失效 QR Code、Linear 空白頁、必敗 SOP 範本與 Windows PowerShell Webhook 語法錯誤；CLI 註冊與說明切換為 pelago 並移除外觀鯨魚圖示、幽靈搜尋項與殘餘 Orca 介面文案。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.18`,
  highlights: [
    {
      titleEn: 'Primary pelago CLI, Whale-Free App Icons & UI Brand Sweep',
      titleZh: '默认 pelago CLI、清除鲸鱼图标与界面 Orca 残留清扫',
      titleZhHant: '預設 pelago CLI、清除鯨魚圖示與介面 Orca 殘留清掃',
      summaryEn:
        'Switches Settings → Command line and CLI --help to pelago (with hardened Windows bin/pelago.cmd), hides external-CLI skill rows for Pelago Direct users, removes Orca whale icon presets in renderer and main process, deletes ghost settings search entries, corrects Voice cloud provider copy, and cleans visible Orca/orca://pair leaks across desktop and mobile.',
      summaryZh:
        '将「设置 → 命令行」与 CLI 帮助切换为 pelago（内置加固版 Windows pelago.cmd），未启用外置 CLI 时隐藏冗余技能行；前后端同步移除鲸鱼图标预设，清理幽灵设置搜索项与语音虚假供应商说明，全面净化桌面端与移动端残余 Orca 文案。',
      summaryZhHant:
        '將「設定 → 命令列」與 CLI 說明切換為 pelago（內建加固版 Windows pelago.cmd），未啟用外置 CLI 時隱藏冗餘技能行；前後端同步移除鯨魚圖示預設，清理幽靈設定搜尋項與語音虛假供應商說明，全面淨化桌面端與行動端殘餘 Orca 文案。'
    },
    {
      titleEn: 'Pelago Direct Skills, Non-Image Attachments & Real Model Policy Enforcement',
      titleZh: 'Pelago Direct 技能闭环、非图片附件读取与模型策略真拦截',
      titleZhHant: 'Pelago Direct 技能閉環、非圖片附件讀取與模型策略真攔截',
      summaryEn:
        'Loads shared, bot-own, and linked project skills via a strict symlink- and 8.3-safe read-only allowlist; enables session-claimed PDF/DOCX/CSV/TXT reading; enforces maxTier/allowedTiers/excluded policies on normal chat turns with live department budget checks; unlocks Look Around, zero-token /help, workspace Auto edits (clamped to ask for non-owners), and polite IM Bridge attachment notices.',
      summaryZh:
        '通过防符号链接与 Windows 8.3 绕过的只读白名单打通共享技能、员工技能与关联项目技能；支持基于会话归属校验的 PDF/DOCX/CSV/TXT 附件读取；在常规对话中真正拦截超层级/禁用模型并接入实时部门预算；解锁主动巡检、本地 /help、Auto 权限与 IM 附件友好提示。',
      summaryZhHant:
        '透過防符號連結與 Windows 8.3 繞過的唯讀白名單打通共享技能、員工技能與關聯專案技能；支援基於工作階段歸屬校驗的 PDF／DOCX／CSV／TXT 附件讀取；在常規對話中真正攔截超層級／停用模型並接入即時部門預算；解鎖主動巡檢、本機 /help、Auto 權限與 IM 附件友善提示。'
    },
    {
      titleEn: 'Dead Surfaces Purged, Manual Artifact Verify & Live FinOps Stats',
      titleZh: '清零假/死入口、本地产物手工核验与真实 FinOps 统计页',
      titleZhHant: '清零假／死入口、本機產物手工核驗與真實 FinOps 統計頁',
      summaryEn:
        'Closes all 4 Plugins bypasses, gates cloud Share-as-Artifact buttons while adding a full Manual Verify/Extract Local File dialog to Verified Artifacts, replaces the dead standalone mobile QR trap with live Feishu/Telegram IM status, aligns Accounts/Agents/Chat/Session History with Plan A, and wires Stats directly to Pelago Model Routing Center FinOps.',
      summaryZh:
        '封堵 4 处 Plugins 绕过入口，隐藏云端「分享为产物」并在本地可信产物页补齐手工提取/0-Token 核验文件功能；独立版手机页移除失效二维码全面聚焦飞书/Telegram 实时状态；对齐账户/代理/聊天/会话历史设置并让统计页直连真实 FinOps 账本。',
      summaryZhHant:
        '封堵 4 處 Plugins 繞過入口，隱藏雲端「分享為產物」並於本機可信產物頁補齊手工提取／0-Token 核驗檔案功能；獨立版手機頁移除失效 QR Code 全面聚焦飛書／Telegram 即時狀態；對齊帳號／代理／聊天／工作階段歷史設定並讓統計頁直連真實 FinOps 帳本。'
    },
    {
      titleEn: 'SOP Pipelines, Windows PowerShell Webhooks, Skills & IDE Hardening',
      titleZh: 'SOP 蓝图、PowerShell Webhook、技能页与工程 IDE 全面修补',
      titleZhHant: 'SOP 藍圖、PowerShell Webhook、技能頁與工程 IDE 全面修補',
      summaryEn:
        'Fixes a2a-readonly-brief json_path gates, makes unpaired notify_im non-fatal across agent & remote steps, adds requiredKeys/modelSpec/workspace selection to the Pipeline Composer, unifies Webhook port 47831 with native PowerShell Invoke-RestMethod commands, fixes blank Linear setup and cloud Schedule targets, surfaces Pelago Shared Skills on SkillsPage, and adds IDE WSL guards, 2-step chat reset confirmation, and active-file @path copy.',
      summaryZh:
        '修复 a2a-readonly-brief 门禁必败、未配对 IM 降级警告、编排器 requiredKeys/固定模型/工作区选择；统一本地 Webhook 端口 47831 与 Windows 原生 PowerShell 命令；修复 Linear 空白页、定时任务云端死目标与技能页共享技能展示；IDE 排除 WSL 误选并补齐防误删确认与当前文件 @路径 复制。',
      summaryZhHant:
        '修復 a2a-readonly-brief 門禁必敗、未配對 IM 降級警告、編排器 requiredKeys／固定模型／工作區選擇；統一本機 Webhook 埠 47831 與 Windows 原生 PowerShell 命令；修復 Linear 空白頁、排程任務雲端死目標與技能頁共享技能展示；IDE 排除 WSL 誤選並補齊防誤刪確認與目前檔案 @路徑 複製。'
    }
  ]
}
