// In-app trilingual release note entry for Pelago v0.1.22.
import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0122_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.22',
  tag: 'v0.1.22',
  titleEn:
    'Live Real-LLM Stress Hardening: Workspace Read-Only Access, A2A Frontier Policy, Clean FinOps & War Room Guests',
  titleZh: '多轮真模型全链路压测加固：项目工作区只读互通、A2A 前沿策略、纯净 FinOps 与特邀协作保护',
  titleZhHant:
    '多輪真模型全鏈路壓測加固：專案工作區唯讀互通、A2A 前沿策略、純淨 FinOps 與特邀協作保護',
  descriptionEn:
    'Hardens Pelago end-to-end across five live real-LLM stress rounds covering delegation supervision, multi-step SOP control flow, Model Fabric, A2A v0.2.5, and cross-sandbox snapshot migration: lets company bots safely read registered project workspaces (while blocking secrets & cross-bot homes), preserves active model order on syncModels, fixes SOP json_path condition symmetry & trilingual run errors, honors company externalMaxTier=frontier for A2A skills, stops budget-blocked turns from logging phantom FinOps calls, promotes delegations above audits in Org Rail, and preserves invited collaborators across department channel re-syncs.',
  descriptionZh:
    '通过五轮隔离态真实大模型全链路极限压测（覆盖零 Token 监管、复杂 SOP 产线与冷重启签核、Model Fabric、A2A v0.2.5 与跨沙箱快照迁移），系统性修复 8 项隐蔽实战缺陷：打通公司员工只读访问已注册项目工作区（严守 .env/密钥与跨员工隔离边界），syncModels 保留既有启用模型与首选顺位，修复 SOP json_path 门控路径对称性与三语错误提示，修复公司级 externalMaxTier=frontier 被静默压回 balanced 导致 A2A 前沿技能受阻的问题，消除预算拦截产生的幽灵 FinOps 调用，优化组织治理栏审批层级并在部门频道重同步时完整保留特邀协作成员。',
  descriptionZhHant:
    '透過五輪隔離態真實大模型全鏈路極限壓測（涵蓋零 Token 監管、複雜 SOP 產線與冷重啟簽核、Model Fabric、A2A v0.2.5 與跨沙盒快照遷移），系統性修復 8 項隱蔽實戰缺陷：打通公司員工唯讀存取已註冊專案工作區（嚴守 .env／金鑰與跨員工隔離邊界），syncModels 保留既有啟用模型與首選順位，修復 SOP json_path 門控路徑對稱性與三語錯誤提示，修復公司級 externalMaxTier=frontier 被靜默壓回 balanced 導致 A2A 前沿技能受阻的問題，消除預算攔截產生的幽靈 FinOps 呼叫，最佳化組織治理欄審批層級並於部門頻道重同步時完整保留特邀協作成員。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.22`,
  highlights: [
    {
      titleEn: 'Zero-Trust Read-Only Project Workspace Access & Model Sync Preservation',
      titleZh: '公司员工只读互通项目工作区（严防密钥泄露）与 syncModels 保序',
      titleZhHant: '公司員工唯讀互通專案工作區（嚴防金鑰外洩）與 syncModels 保序',
      summaryEn:
        'Company bots and delegated tasks can now safely read registered local project/folder workspaces via read_file, list_files, grep, and extract_grounded (auto-binding worktreeId provenance and surfacing Folder Workspaces in pelago repo list), while strictly blocking .env/credential/key/database files, cross-bot homes, and external writes/shell execution. Model Fabric syncModels now appends newly discovered models disabled when an active model is already enabled, preserving user model order.',
      summaryZh:
        '公司 AI 员工与委派任务现可通过 read_file / list_files / grep / extract_grounded 安全只读访问已注册的本地项目与目录工作区（自动回填 worktreeId 溯源归属，且 pelago repo list 完整列出目录工作区），同时零信任拦截 .env/密钥/证书/数据库、跨员工目录与外部写入/命令执行；Model Fabric 的 syncModels 在已有启用模型时以未启用状态追加新发现模型，不再覆盖首选顺位。',
      summaryZhHant:
        '公司 AI 員工與委派任務現可透過 read_file / list_files / grep / extract_grounded 安全唯讀存取已註冊的本機專案與目錄工作區（自動回填 worktreeId 溯源歸屬，且 pelago repo list 完整列出目錄工作區），同時零信任攔截 .env／金鑰／憑證／資料庫、跨員工目錄與外部寫入／命令執行；Model Fabric 的 syncModels 於已有啟用模型時以未啟用狀態追加新發現模型，不再覆寫首選順位。'
    },
    {
      titleEn: 'SOP Gate Condition Symmetry, A2A Frontier Policy & Zero-Phantom FinOps',
      titleZh: 'SOP 门控路径对称、A2A 前沿外部策略生效与零幽灵 FinOps 账本',
      titleZhHant: 'SOP 門控路徑對稱、A2A 前沿外部策略生效與零幽靈 FinOps 帳本',
      summaryEn:
        'Adds symmetric json_path evaluation across gate, branch, and loop nodes (stripping optional $. and falling back to prev.*/output.* with prototype-pollution guards); fixes resolveEffectiveModelPolicy so an owner setting company externalMaxTier=frontier is no longer clamped down to balanced (unblocking frontier A2A v0.2.5 skills); and prevents pre-flight budget-blocked pelago-direct turns from fabricating phantom balanced-tier FinOps calls.',
      summaryZh:
        '统一 gate / branch / loop 节点的 JSON 路径求值（剥离可选 $. 并对称回落 prev.*/output.* 且拦截原型链污染）；修复 resolveEffectiveModelPolicy 使公司级 externalMaxTier=frontier 真实生效（彻底打通前沿模型 A2A v0.2.5 技能，同时维持部门与员工子层只紧不松）；阻止被预算硬上限前置拦下的 0 输出回合向 FinOps 写入幽灵估算调用，保持调用次数与档位配比纯净准确。',
      summaryZhHant:
        '統一 gate / branch / loop 節點的 JSON 路徑求值（剝離可選 $. 並對稱回落 prev.*／output.* 且攔截原型鏈污染）；修復 resolveEffectiveModelPolicy 使公司級 externalMaxTier=frontier 真實生效（徹底打通前沿模型 A2A v0.2.5 技能，同時維持部門與員工子層只緊不鬆）；阻止被預算硬上限前置攔下的 0 輸出回合向 FinOps 寫入幽靈估算呼叫，保持呼叫次數與檔位配比純淨準確。'
    },
    {
      titleEn: 'Governance Rail Priority, Preserved Invited Guests & Trilingual Diagnostics',
      titleZh: '组织治理栏审批优先、频道特邀协作保留与全链路三语系统告警',
      titleZhHant: '組織治理欄審批優先、頻道特邀協作保留與全鏈路三語系統告警',
      summaryEn:
        'Collapses 0-proposal states into a compact strip and promotes active Delegations above read-only Audit logs in Org Governance Rail; tracks synced department bot IDs so manually invited cross-department collaborators survive channel re-syncs with an Invited badge; and localizes recurring delegation notices (paused, watchdog stall, fail-fast cancel) and pipeline tier/gate errors across Simplified Chinese, Traditional Chinese, and English.',
      summaryZh:
        '组织架构治理栏「审批」页签在 0 待审提案时折叠为紧凑单行条，将活跃与待处置委派置顶于审计流之上；部门同步频道新增同步成员追踪，人员变动重同步时完整保留手动邀请的跨部门成员并展示「特邀协作」徽章；全面中文化简报待办、委派行与 SOP 错误横幅中的暂停、看门狗超时、快速熔断与档位超限等系统告警文案。',
      summaryZhHant:
        '組織架構治理欄「審批」頁籤於 0 待審提案時摺疊為緊湊單行條，將活躍與待處置委派置頂於稽核流之上；部門同步頻道新增同步成員追蹤，人員變動重同步時完整保留手動邀請的跨部門成員並展示「特邀協作」徽章；全面中文化簡報待辦、委派列與 SOP 錯誤橫幅中的暫停、看門狗逾時、快速熔斷與檔位超限等系統告警文案。'
    }
  ]
}
