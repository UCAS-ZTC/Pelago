import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V018_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.8',
  tag: 'v0.1.8',
  titleEn:
    'Verified Agent Pipeline (Phase 3): Scheduled & Composable SOPs + Zero-Trust Cross-Team A2A v0.2.5',
  titleZh: '生产级 SOP 定时/分支/子产线编排与零信任跨团队 A2A 互联（Phase 3）',
  titleZhHant: '生產級 SOP 排程/分支/子產線編排與零信任跨團隊 A2A 互聯（Phase 3）',
  descriptionEn:
    'Upgrades SOP Pipelines with a zero-idle Cron scheduler, 0-token conditional branching, composable subpipelines, and 1-click Model-Swap Eval Apply backed by real FinOps ledger spend. Adds standard A2A v0.2.5 interoperability — an opt-in, default-OFF local HTTP/SSE server with minimal Agent Cards, a DNS-pinned SSRF-guarded peer client, and a zero-trust remote_agent_step that verifies external results locally at zero token cost.',
  descriptionZh:
    '将 SOP 产线升级为支持零空闲 Cron 定时调度、0-Token 条件分支、子产线复用与一键换模落盘的生产级流水线，并接入真实 FinOps 账本花费回填。新增标准 A2A v0.2.5 跨团队互联：默认关闭的本地入站 HTTP/SSE 服务与最小暴露 Agent Card、DNS 锁定防 SSRF 出站客户端，以及支持本地 0-Token 原文校验的零信任 remote_agent_step。',
  descriptionZhHant:
    '將 SOP 產線升級為支援零閒置 Cron 排程、0-Token 條件分支、子產線複用與一鍵換模套用的生產級流水線，並串接真實 FinOps 帳本花費回填。新增標準 A2A v0.2.5 跨團隊互聯：預設關閉的本機入站 HTTP/SSE 服務與最小暴露 Agent Card、DNS 鎖定防 SSRF 出站用戶端，以及支援本機 0-Token 原文校驗的零信任 remote_agent_step。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.8`,
  highlights: [
    {
      titleEn: 'Zero-Idle Cron, 0-Token Branch, Subpipelines & 1-Click Eval Apply',
      titleZh: '零空闲 Cron 调度、0-Token 条件分支、子产线组合与一键换模落盘',
      titleZhHant: '零閒置 Cron 排程、0-Token 條件分支、子產線組合與一鍵換模套用',
      summaryEn:
        'Adds a DST-safe single-timer Cron scheduler (zero timers when idle), 0-token branch routing, cycle-guarded subpipeline composition with transitive security checks, real SQLite ledger spend backfill, and owner-gated 1-click Model-Swap Eval Apply directly onto the pipeline AST.',
      summaryZh:
        '新增零依赖 DST 安全单定时器 Cron 调度（闲置时 0 定时器）、0-Token branch 条件路由、带深度与环路防护及传递安全边界检查的 subpipeline 复用、SQLite 真实账本花费回填，以及仅限人类创始人操作的评估最优模型一键写回原产线。',
      summaryZhHant:
        '新增零相依 DST 安全單計時器 Cron 排程（閒置時 0 計時器）、0-Token branch 條件路由、具備深度與迴圈防護及傳遞安全邊界檢查的 subpipeline 複用、SQLite 真實帳本花費回填，以及僅限人類創始人操作的評估最優模型一鍵寫回原產線。'
    },
    {
      titleEn: 'Standard A2A v0.2.5 Local Server (Default OFF) & SSRF-Guarded Client',
      titleZh: '标准 A2A v0.2.5 本地服务（默认关闭）与防 SSRF 出站客户端',
      titleZhHant: '標準 A2A v0.2.5 本機服務（預設關閉）與防 SSRF 出站用戶端',
      summaryEn:
        'Exposes strictly read-only pipelines via /.well-known/agent.json and JSON-RPC/SSE with OS-keyring Bearer tokens, constant-time auth, per-IP rate limiting, IDOR task isolation, actsForOwner: false, and outbound secret/path scrubbing. Outbound peer calls enforce same-origin endpoints, block private/loopback networks by default, and cascade tasks/cancel.',
      summaryZh:
        '按严格只读白名单对外暴露标准 Agent Card 与 JSON-RPC/SSE 接口，内置系统钥匙串令牌、恒定时间鉴权、IP 限流、任务 IDOR 隔离、actsForOwner: false 权限墙与出站密钥/路径脱敏；出站客户端默认拦截内网与回环地址、校验同源并在超时或取消时级联发送 tasks/cancel。',
      summaryZhHant:
        '依嚴格唯讀白名單對外暴露標準 Agent Card 與 JSON-RPC/SSE 介面，內建系統鑰匙圈權杖、恆定時間鑑權、IP 限流、任務 IDOR 隔離、actsForOwner: false 權限牆與出站金鑰/路徑脫敏；出站用戶端預設攔截內網與迴環位址、校驗同源並於逾時或取消時級聯發送 tasks/cancel。'
    },
    {
      titleEn: 'Zero-Trust remote_agent_step, Cross-Team UI, CLI, Snapshots & PR CI',
      titleZh: '零信任远程步骤、跨团队 A2A 面板、CLI、脱敏快照与轻量 PR CI',
      titleZhHant: '零信任遠端步驟、跨團隊 A2A 面板、CLI、脫敏快照與輕量 PR CI',
      summaryEn:
        'Dispatch external tasks with remote_agent_step and verify returned claims locally using 0-token source grounding without leaking Shared Brain data. Manage server, tokens, and peers under Automations -> Integrations -> Cross-Team A2A, automate via bot pipeline schedule/eval-apply/compare CLI, keep .pelago.json imports safe (disarmed schedules, stripped local paths, plg_a2a_ redaction), and enforce quality via lightweight PR CI.',
      summaryZh:
        '在 SOP 产线中通过 remote_agent_step 调用外部 A2A 代理并在本地执行 0-Token 原文核验，不泄露共享大脑；可在「自动化 → 集成 → 跨团队 A2A」一站管理服务、令牌与对端，配套 bot pipeline schedule/eval-apply/compare 命令、导入自动解除定时并剥离本地路径的脱敏快照，以及最小权限 PR CI。',
      summaryZhHant:
        '於 SOP 產線中透過 remote_agent_step 呼叫外部 A2A 代理並於本機執行 0-Token 原文核驗，不洩漏共享大腦；可於「自動化 → 整合 → 跨團隊 A2A」一站管理服務、權杖與對端，配套 bot pipeline schedule/eval-apply/compare 指令、匯入自動解除排程並剝離本機路徑的脫敏快照，以及最小權限 PR CI。'
    }
  ]
}
