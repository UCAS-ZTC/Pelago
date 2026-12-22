import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0127_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.27',
  tag: 'v0.1.27',
  titleZh: '公司模式第二阶段全部闭环：场景自动分层、真回滚治理、实战记忆沉淀与可信事件熔断',
  titleZhHant: '公司模式第二階段全部閉環：場景自動分層、真回滾治理、實戰記憶沉澱與可信事件熔斷',
  titleEn:
    'Company Mode Phase 2 complete: Auto-Tier Routing, Real Execution Rollback, Combat Memory & Trusted Event Breakers',
  descriptionZh:
    '全面落地公司模式第二阶段 4 大实战引擎：蓝图即战力与 AI 经营日报/周报、按任务场景自动分层选模与四维透明账本、执行层真审批与文件/分支一键回滚，以及实战记忆自动沉淀队列与可信本地事件流及异步失败熔断。',
  descriptionZhHant:
    '全面落地公司模式第二階段 4 大實戰引擎：藍圖即戰力與 AI 經營日報／週報、按任務場景自動分層選模與四維透明帳本、執行層真審批與檔案／分支一鍵回滾，以及實戰記憶自動沉澱佇列與可信本機事件流及非同步失敗熔斷。',
  descriptionEn:
    'Delivers all four Phase 2 Company Mode engines: instant-value Blueprint starter workflows & AI Executive Digests, scenario-driven 3-tier auto-routing & 4-basis transparent cost ledger, execution-layer A/B/C governance with real file & Git branch rollback, plus combat memory auto-distillation and trusted local event streams with persistent guards & async circuit breakers.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.27`,
  highlights: [
    {
      titleZh: '蓝图即战力、AI 经营日报/周报与场景自动分层降本',
      titleZhHant: '藍圖即戰力、AI 經營日報／週報與場景自動分層降本',
      titleEn: 'Instant-value blueprints, Executive AI Digests & scenario-based 3-tier routing',
      summaryZh:
        '一键部署公司蓝图自动配齐员工、部门作战室与开箱 SOP 示范产线，首页支持按日/周生成综合经营简报并可按需推送飞书/Telegram；模型路由中心按任务轻重自动在经济/均衡/前沿三档切换，返工或门控失败自动升档，账本清晰拆分为实测 API、估算 API、外部原生未计费与本机免费四栏并附真实路由溯源。',
      summaryZhHant:
        '一鍵部署公司藍圖自動配齊員工、部門作戰室與開箱 SOP 示範產線，首頁支援按日／週產生綜合經營簡報並可按需推播飛書／Telegram；模型路由中心按任務輕重自動在經濟／均衡／前沿三檔切換，返工或門控失敗自動升檔，帳本清晰拆分為實測 API、估算 API、外部原生未計費與本機免費四欄並附真實路由溯源。',
      summaryEn:
        'Deploying a blueprint provisions employees, War Rooms, and ready-to-run starter workflows alongside daily/weekly Executive Digests (Desktop + IM). Model Routing Center automatically tiers tasks across Economy/Balanced/Frontier with failure escalation and splits costs transparently into Measured API, Estimated API, Native Account Unmetered, and Local Free with full routing traces.'
    },
    {
      titleZh: '执行层真治理档位、统一审批收件箱与文件/Git 分支真回滚',
      titleZhHant: '執行層真治理檔位、統一審批收件匣與檔案／Git 分支真回滾',
      titleEn: 'Execution-layer A/B/C governance, unified approval inbox & real file/Git rollback',
      summaryZh:
        '治理档位（模式 A 平衡 / 模式 B 自治 / 模式 C 逐项审批）真实接入文件写入删除、终端命令、隔离分支提交与外部 MCP 工具：严格模式先暂停在桌面与 IM 统一审批队列，放行后继续执行并自动保存内容快照与分支锚点，支持一键真恢复磁盘文件或安全撤销隔离分支提交，不可逆操作显式标注预警。',
      summaryZhHant:
        '治理檔位（模式 A 平衡／模式 B 自治／模式 C 逐項審批）真實接入檔案寫入刪除、終端機指令、隔離分支提交與外部 MCP 工具：嚴格模式先暫停在桌面與 IM 統一審批佇列，放行後繼續執行並自動儲存內容快照與分支錨點，支援一鍵真恢復磁碟檔案或安全撤銷隔離分支提交，不可逆操作顯式標註預警。',
      summaryEn:
        'Governance modes (Balanced / Autonomous / Owner Approval First) now gate real file writes/deletes, shell commands, isolated Git commits, and external MCP tools: Mode C pauses execution in the unified Desktop & IM inbox before any side effect, snapshots files and Git HEAD anchors, enables one-click real disk restore or non-destructive branch revert, and clearly flags irreversible actions.'
    },
    {
      titleZh: '实战记忆自动沉淀队列、可信本地事件流与异步熔断加固',
      titleZhHant: '實戰記憶自動沉澱佇列、可信本機事件流與非同步熔斷加固',
      titleEn: 'Combat memory auto-distillation, trusted local events & async failure circuit breakers',
      summaryZh:
        '打通飞书/Telegram 业主私聊、已验收委派、完工产线与作战室终态汇总的记忆提炼，自动去重脱敏并进入共享大脑待确认队列一键入库；支持显式开启本地 Git/PR/自动化受信任事件运行带工具产线（外部与员工事件保持严格零信任隔离），持久化事件冷却与去重状态并在异步产线连续 3 次失败后自动熔断，同步完成全阶段三路独立代码审核加固。',
      summaryZhHant:
        '打通飛書／Telegram 擁有者私聊、已驗收委派、完工產線與作戰室終態彙總的記憶提煉，自動去重脫敏並進入共享大腦待確認佇列一鍵入庫；支援顯式開啟本機 Git／PR／自動化受信任事件執行帶工具產線（外部與員工事件維持嚴格零信任隔離），持久化事件冷卻與去重狀態並在非同步產線連續 3 次失敗後自動熔斷，同步完成全階段三路獨立程式碼審核加固。',
      summaryEn:
        'Distills verified Feishu/Telegram owner DMs, accepted delegations, completed owner pipelines, and war-room conclusions into deduplicated, secret-scrubbed one-click memory suggestions. Adds explicit owner opt-in for trusted local Git/PR/automation events to run tool-enabled workflows while keeping external/bot events strictly isolated, persists cooldown & dedup guards across restarts, auto-trips circuit breakers after 3 async pipeline failures, and ships full Phase 2 three-track security, concurrency & UI audit hardening.'
    }
  ]
}
