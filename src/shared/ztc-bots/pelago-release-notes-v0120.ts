// In-app trilingual release note entry for Pelago v0.1.20.
import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0120_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.20',
  tag: 'v0.1.20',
  titleEn: 'User-Journey Audit Remediation, Proxy & Grounding Hardening, and Full IDE Polish',
  titleZh: '用户视角全链路深度修复、代理与溯源加固及工程模式全面打磨',
  titleZhHant: '使用者視角全鏈路深度修復、代理與溯源加固及工程模式全面打磨',
  descriptionEn:
    'Closes every non-mobile defect found by a 7-agent user-perspective audit and two independent cross-reviews: unlocks local non-image attachments and Chinese governed delegation in Pelago Direct, fixes 429 failover, reasoning-model switches and per-turn Shared Brain refresh, wires system proxy across Model Routing Center/IM/A2A, restores packaged PDF CMaps and bidirectional grounding, repairs SOP parallel/resume/Eval, closes Engineering Mode zero-CLI and shortcut gaps, and completes 100% zh/zh-Hant coverage.',
  descriptionZh:
    '闭环修复 7 路用户视角深度审计及 2 路独立交叉审核发现的全部非移动端缺陷：打通 Pelago Direct 本机非图片附件与中文委派放行，修复 429 跨商容灾、推理切模与每轮共享大脑刷新，全链路接入系统代理，恢复打包版中文 PDF CMap 与双向溯源拦截，修复 SOP 并行/续跑/换模评估，补齐工程模式零 CLI 与快捷键闭环，并实现全仓简繁中文 100% 覆盖。',
  descriptionZhHant:
    '閉環修復 7 路使用者視角深度審計及 2 路獨立交叉審核發現的全部非行動端缺陷：打通 Pelago Direct 本機非圖片附件與中文委派放行，修復 429 跨商容災、推理切模與每輪共享大腦刷新，全鏈路接入系統代理，恢復打包版中文 PDF CMap 與雙向溯源攔截，修復 SOP 並行／續跑／換模評估，補齊工程模式零 CLI 與快捷鍵閉環，並實現全倉簡繁中文 100% 覆蓋。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.20`,
  highlights: [
    {
      titleEn: 'Pelago Direct, Model Routing Center, Proxy & FinOps Closure',
      titleZh: 'Pelago Direct、模型路由中心、系统代理与 FinOps 闭环',
      titleZhHant: 'Pelago Direct、模型路由中心、系統代理與 FinOps 閉環',
      summaryEn:
        'Owner-attached local PDF/Office/CSV files work read-only with strict sandbox & anti-escalation guards; Chinese bot report/delegation commands no longer deadlock; 429 failover, sticky effort cleanup, per-turn Shared Brain refresh, system proxy routing, 401/403 key rotation, aborted-stream billing, Model Hub overrides and cacheReadTokens stats are all fixed.',
      summaryZh:
        '本机工作区外 PDF/Office/CSV 附件安全可读且防摘要提权；中文汇报与受治理委派不再审批死锁；429 跨商容灾、推理切模清 effort、每轮共享大脑刷新、系统代理、401/403 切 Key、流式中断落账、Model Hub 计费覆盖与 cacheReadTokens 统计全面修复。',
      summaryZhHant:
        '本機工作區外 PDF／Office／CSV 附件安全可讀且防摘要提權；中文匯報與受治理委派不再審批死鎖；429 跨商容災、推理切模清 effort、每輪共享大腦刷新、系統代理、401／403 切 Key、串流中斷落帳、Model Hub 計費覆寫與 cacheReadTokens 統計全面修復。'
    },
    {
      titleEn: 'Company Governance, Group Chat Safety & Lossless Rollback',
      titleZh: '公司治理安全、群聊防循环与无损回滚闭环',
      titleZhHant: '公司治理安全、群聊防循環與無損回滾閉環',
      summaryEn:
        'Caps group-chat @mention handoffs (3 hops + cycle guard), enforces fail-closed _denied bot CLI isolation and cross-bot blocks on update/avatar/chat-reset, restores Ask Chief pause/resume, fixes inheritShared*/memory/department ACL rollback and atomic bot.create, and completes .pelago.json v2 replace resets & Chinese topic names.',
      summaryZh:
        '群聊多 Bot 互 @ 新增 3 跳与防回环上限；bot-cli 真正 fail-closed 并封堵跨 Bot 修改/重置；恢复直连幕僚长暂停与一键恢复；修复共享继承/记忆溯源/部门凭据 ACL 无损回滚与原子招人；补齐 .pelago.json v2 负责人/覆盖重置与中文专题名。',
      summaryZhHant:
        '群聊多 Bot 互 @ 新增 3 跳與防回環上限；bot-cli 真正 fail-closed 並封堵跨 Bot 修改／重置；恢復直連幕僚長暫停與一鍵恢復；修復共享繼承／記憶溯源／部門憑證 ACL 無損回滾與原子招人；補齊 .pelago.json v2 負責人／覆寫重置與中文專題名。'
    },
    {
      titleEn: 'SOP Parallel/Resume, Event Sandbox & Packaged PDF/Office Grounding',
      titleZh: 'SOP 并行续跑、事件沙箱与打包版 PDF/Office 溯源',
      titleZhHant: 'SOP 並行續跑、事件沙箱與打包版 PDF／Office 溯源',
      summaryEn:
        'Parallel branches preserve {{prev.*}} (fixing code-review-loop), steps honor requested model tiers, resume preserves parallel/subpipeline pause state without skipping rejected loops; grounding enforces bidirectional unit/currency checks, negative currency (-$18.50), Excel percentages and unpacked packaged PDF CMaps; Event Rule run_command uses quote-aware workspace sandboxing.',
      summaryZh:
        '并行分支保留上游 {{prev.*}}（修复 code-review-loop），步骤真实遵循模型档位，断点续跑完整保留并行与子产线暂停态且不跳过被拒循环；溯源实现量级/币种双向核对、负货币与 Excel 百分比还原及打包版 PDF CMap 恢复；事件规则 Shell 接入引号安全绑定与工作区沙箱。',
      summaryZhHant:
        '並行分支保留上游 {{prev.*}}（修復 code-review-loop），步驟真實遵循模型檔位，斷點續跑完整保留並行與子產線暫停態且不跳過被拒迴圈；溯源實現量級／幣別雙向核對、負貨幣與 Excel 百分比還原及打包版 PDF CMap 恢復；事件規則 Shell 接入引號安全綁定與工作區沙箱。'
    },
    {
      titleEn: 'Engineering IDE, IM/A2A Bridges, CLI, Skills & 100% Chinese Localization',
      titleZh: '工程模式、IM/A2A 桥接、CLI、技能与 100% 简繁本地化',
      titleZhHant: '工程模式、IM／A2A 橋接、CLI、技能與 100% 簡繁在地化',
      summaryEn:
        'Plugs zero-CLI leaks in New Workspace/Start Work/Commit-PR AI, keeps the editor alive in Zen mode with Ctrl+` terminal toggle, cold-start right-agent delivery and Vault sidebar mounting; persists IM approval handles with system proxy and retries; separates A2A read/write rate limits with SSE; fixes pelago bot create specs, live external-agent hooks/theme isolation, shared skill creation/editing, and 100% zh/zh-Hant coverage.',
      summaryZh:
        '封堵新建工作区/Start Work/Commit-PR AI 零 CLI 漏网，Zen 模式保活编辑器并补齐 Ctrl+` 终端快捷键、冷启动发代码与 Vault 侧栏唤出；IM 桥持久化审批与系统代理并支持晨报退避重试；A2A 读写限流分离与 SSE 优先；补全 pelago bot create 规格、实时隔离门、共享技能新建/编辑与全仓简繁中文 100% 覆盖。',
      summaryZhHant:
        '封堵新建工作區／Start Work／Commit-PR AI 零 CLI 漏網，Zen 模式保活編輯器並補齊 Ctrl+` 終端快捷鍵、冷啟動發程式碼與 Vault 側欄喚出；IM 橋持久化審批與系統代理並支援晨報退避重試；A2A 讀寫限流分離與 SSE 優先；補全 pelago bot create 規格、即時隔離門、共享技能新建／編輯與全倉簡繁中文 100% 覆蓋。'
    }
  ]
}
