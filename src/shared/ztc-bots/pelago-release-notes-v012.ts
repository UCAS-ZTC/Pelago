import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V012_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.2',
  tag: 'v0.1.2',
  titleEn: 'Pelago Direct: Zero-CLI Built-In HTTP Agent & 5-Layer Provider Routing',
  titleZh: 'Pelago Direct：零 CLI 内置 HTTP 智能体与 5 层供应商路由',
  titleZhHant: 'Pelago Direct：零 CLI 內建 HTTP 智慧體與 5 層供應商路由',
  descriptionEn:
    'Introduces Pelago Direct (pelago-direct), a pure-TypeScript zero-CLI built-in HTTP agent backed by in-process streamIr/completeIrText with zero loopback ports bound, 8 sandboxed Tier-B tools, journal-replay crash recovery, and unblocked zero-CLI onboarding. Adds first-class 5-layer providerId routing, a zero-CLI --no-tools HTTP subrun & handoff fast path, and 6 Model Routing Center v2 hardening fixes.',
  descriptionZh:
    '正式推出纯 TypeScript、零外部 CLI 依赖的内置 HTTP 智能体 Pelago Direct（pelago-direct）：进程内直连 streamIr/completeIrText（零回环端口占用）、内置 8 个沙箱 Tier-B 工具、基于会话日志回放的零句柄恢复与零 CLI 新装畅通体验；同步升级 5 层 providerId 模型路由、零 CLI --no-tools HTTP 子任务与摘要快通道，并完成 6 项 模型路由中心 v2 加固。',
  descriptionZhHant:
    '正式推出純 TypeScript、零外部 CLI 相依的內建 HTTP 智慧體 Pelago Direct（pelago-direct）：行程內直連 streamIr/completeIrText（零迴路連接埠佔用）、內建 8 個沙箱 Tier-B 工具、基於工作階段日誌回放的零控制代碼還原與零 CLI 新裝暢通體驗；同步升級 5 層 providerId 模型路由、零 CLI --no-tools HTTP 子任務與摘要快通道，並完成 6 項 模型路由中心 v2 加固。',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.2`,
  highlights: [
    {
      titleEn: 'Pelago Direct Zero-CLI Built-In HTTP Agent (0 Ports Bound)',
      titleZh: 'Pelago Direct 零 CLI 内置 HTTP 智能体（零端口占用）',
      titleZhHant: 'Pelago Direct 零 CLI 內建 HTTP 智慧體（零連接埠佔用）',
      summaryEn:
        'Chat-only 24th agent running directly over in-process streamIr/completeIrText without scanning PATH, launching PTYs, or binding loopback ports. Shares Model Routing Center 4x4 IR, rate-limit cooldowns, cache affinity, Gemini thought signatures, DNS-pinned SSRF protection, and CLI-free generateText chat naming.',
      summaryZh:
        '第 24 类纯聊天内置执行底座，不扫描 PATH、不启动 PTY、不监听回环端口；进程内共享 模型路由中心 4×4 协议 IR、限流冷却、缓存亲和、Gemini 思考签名、DNS 固定 SSRF 防护与免 CLI 自动对话命名，新装只需填入 API Key 或连接 Ollama 即可开箱使用。',
      summaryZhHant:
        '第 24 類純聊天內建執行底座，不掃描 PATH、不啟動 PTY、不監聽迴路連接埠；行程內共享 模型路由中心 4×4 協定 IR、限流冷卻、快取親和、Gemini 思考簽章、DNS 固定 SSRF 防護與免 CLI 自動對話命名，新裝只需填入 API Key 或連線 Ollama 即可開箱使用。'
    },
    {
      titleEn: '8 Sandboxed Tier-B Tools, CAS Approvals & Journal-Replay Recovery',
      titleZh: '8 个 Tier-B 沙箱工具、CAS 审批与日志回放恢复',
      titleZhHant: '8 個 Tier-B 沙箱工具、CAS 審批與日誌回放還原',
      summaryEn:
        'Ships read_file, list_files, grep, write_file, edit_file (with unified diff cards), delete_file, run_shell (with terminationBarrier and sealed env stripping all vendor and vault keys including disabled keys), and ask_user_question. Strict launchDirectory confinement (O_NOFOLLOW, Windows ADS/reserved name guards), dual-layer secret scrubbing, merged Company/Dept/Bot budget caps, and zero-handle journal replay recovery.',
      summaryZh:
        '内置 read_file、list_files、grep、write_file、edit_file（生成统一 Diff 卡片）、delete_file、run_shell（进程树回收 + 剥离全部供应商及密钥库明文含已禁用密钥）与 ask_user_question；严格限制 launchDirectory 路径边界与双层密钥脱敏，支持 ask/accept-edits/full-access/plan 与只读模式、三层合并预算硬锁及无外部句柄日志回放恢复。',
      summaryZhHant:
        '內建 read_file、list_files、grep、write_file、edit_file（產生統一 Diff 卡片）、delete_file、run_shell（行程樹回收 + 剝離全部供應商及金鑰庫明文含已停用金鑰）與 ask_user_question；嚴格限制 launchDirectory 路徑邊界與雙層金鑰去識別化，支援 ask/accept-edits/full-access/plan 與唯讀模式、三層合併預算硬鎖及無外部控制代碼日誌回放還原。'
    },
    {
      titleEn: '5-Layer providerId Routing & Zero-CLI --no-tools HTTP Fast Path',
      titleZh: '5 层 providerId 路由与零 CLI --no-tools HTTP 快通道',
      titleZhHant: '5 層 providerId 路由與零 CLI --no-tools HTTP 快通道',
      summaryEn:
        'Projects ready Model Routing Center providers and Route Groups (max effective tier across healthy targets) into the routing catalog, supports providerId@model scoped overrides, CLI --provider, same-harness cross-provider 429 failover, diff-gated governance rollbacks, BYOK/Group badges on policy slots, and in-process completeIrText execution for --no-tools subruns and handoff checkpoints.',
      summaryZh:
        '将就绪的供应商与路由组（按健康目标取最高档位）投影进路由目录，支持 providerId@model 作用域覆盖、CLI --provider、同底座跨供应商 429 故障切换、治理回滚 diff 门控与策略槽位徽章；无工具隔离子任务与 Tier 3 语义检查点摘要直走进程内 HTTP 快通道。',
      summaryZhHant:
        '將就緒的供應商與路由群組（依健康目標取最高檔位）投影進路由目錄，支援 providerId@model 作用域覆寫、CLI --provider、同底座跨供應商 429 容錯移轉、治理回滾 diff 閘門與策略槽位徽章；無工具隔離子任務與 Tier 3 語意檢查點摘要直走行程內 HTTP 快通道。'
    },
    {
      titleEn: 'Six Model Routing Center v2 Hardening & Stability Fixes',
      titleZh: '六项 模型路由中心 v2 安全与稳定性加固',
      titleZhHant: '六項 模型路由中心 v2 安全與穩定性加固',
      summaryEn:
        'Defaults .pelago.json private-network provider import to opt-in off, preserves Model Routing Center bindings on next-turn restore, keeps zero circular imports, replaces CRUD CLI version probe storms with targeted provider-change events, refines Route Group Pace tie-breaking with X-Should-Retry: false on exhausted 429, blocks disabled models, and wires Model Routing Center into the continuation picker.',
      summaryZh:
        '.pelago.json 导入私有网络端点默认关闭并需显式勾选；next-turn 恢复保留模型路由中心绑定；保持零循环导入并以定向事件刷新目录避免外部 CLI 探测风暴；优化路由组 Pace 决胜并在耗尽 429 附带 X-Should-Retry: false；严格拦截禁用模型并补全续聊弹窗 模型路由中心 接线。',
      summaryZhHant:
        '.pelago.json 匯入私人網路端點預設關閉並需明確勾選；next-turn 還原保留模型路由中心綁定；保持零循環匯入並以定向事件重新整理目錄避免外部 CLI 探測風暴；最佳化路由群組 Pace 決勝並於耗盡 429 附帶 X-Should-Retry: false；嚴格攔截停用模型並補全續聊彈窗 模型路由中心 接線。'
    }
  ]
}
