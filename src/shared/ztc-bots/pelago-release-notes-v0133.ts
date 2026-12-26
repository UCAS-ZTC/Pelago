import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0133_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.33',
  tag: 'v0.1.33',
  titleZh: '底座全面加固与核心 Agent 引擎战斗力跃迁（Wave 0 + Wave 1）',
  titleZhHant: '底座全面加固與核心 Agent 引擎戰鬥力躍遷（Wave 0 + Wave 1）',
  titleEn:
    'Platform Hardening & Core Agent Engine Leap (Wave 0 + Wave 1)',
  descriptionZh:
    '同步交付两大里程碑（共 18 项深度升级）：全面夯实安全防线、中文分词搜索、Windows OpenSSH 免卡顿、SQLite 空间回收与防误触体验（Wave 0）；重塑直连引擎三层上下文自校准压缩、弱模型工具容错与 16 KB 死循环熔断、双层流式看门狗、执行中安全插话转后台、Hashline 精准行锚编辑、Windows 阻塞式外部 CLI 审批闸门与 409 防误批、PR/CI 自动监督闭环与独立用量对账评估（Wave 1）。',
  descriptionZhHant:
    '同步交付兩大里程碑（共 18 項深度升級）：全面夯實安全防線、中文分詞搜尋、Windows OpenSSH 免卡頓、SQLite 空間回收與防誤觸體驗（Wave 0）；重塑直連引擎三層上下文自校準壓縮、弱模型工具容錯與 16 KB 死循環熔斷、雙層串流看門狗、執行中安全插話轉背景、Hashline 精準行錨編輯、Windows 阻塞式外部 CLI 審批閘門與 409 防誤批、PR/CI 自動監督閉環與獨立用量對帳評估（Wave 1）。',
  descriptionEn:
    'Delivers 18 major upgrades across Wave 0 and Wave 1: unified local HTTP/WS origin guards, fail-closed external ACP allowlists, CJK tokenization search, Windows OpenSSH stall bypass, SQLite auto-vacuum & disk reclaim, and update-quit recovery; plus 3-tier calibrated context compaction, weak-model tool recovery & 16 KB runaway circuit breaker, dual-layer stream watchdog, mid-step safe steering with lossless background promotion, Hashline anchor editing, blocking Windows/POSIX external CLI approval gates with ScreenAskID 409 anti-race, automated PR/CI supervision, and a 0%-drift usage audit proxy.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.33`,
  highlights: [
    {
      titleZh: '核心 Agent 引擎跃迁：三层自校准压缩、执行中安全插话与 Hashline 精准编辑',
      titleZhHant: '核心 Agent 引擎躍遷：三層自校準壓縮、執行中安全插話與 Hashline 精準編輯',
      titleEn: '3-tier calibrated compaction, mid-step safe steering & Hashline editing',
      summaryZh:
        '直连引擎上线真实用量校准与三层上下文压缩（旧工具归档裁剪 → 锚定结构化摘要 → 兜底裁剪），彻底隔离外部工具输出的提示词注入风险；任务执行中途插话可将长耗时命令与工具无损转入后台继续跑，当前对话优先响应新指令且配对零错位；新增带行号短哈希校验锚点的精准文件编辑与双层流式看门狗超时自动中止，消除长任务挂死与盲改。',
      summaryZhHant:
        '直連引擎上線真實用量校準與三層上下文壓縮（舊工具歸檔裁剪 → 錨定結構化摘要 → 兜底裁剪），徹底隔離外部工具輸出的提示詞注入風險；任務執行中途插話可將長耗時指令與工具無損轉入背景繼續跑，當前對話優先回應新指令且配對零錯位；新增帶行號短雜湊校驗錨點的精準檔案編輯與雙層串流看門狗逾時自動中止，消除長任務掛死與盲改。',
      summaryEn:
        'Adds usage-calibrated 3-tier context compaction with untrusted tool-output isolation; mid-step safe steering that losslessly promotes slow tools into background jobs without breaking tool-call pairing; Hashline content-hash anchor file edits; and a dual-layer stream watchdog that aborts stalled upstream sockets immediately while pausing cleanly during human approvals.'
    },
    {
      titleZh: '弱模型兼容、16 KB 死循环熔断与全通道阻塞式外部 CLI 审批闸门',
      titleZhHant: '弱模型相容、16 KB 死循環熔斷與全通道阻塞式外部 CLI 審批閘門',
      titleEn: 'Weak-model recovery, 16 KB runaway breaker & blocking external CLI gate',
      summaryZh:
        '自动识别并恢复开源/兼容模型的纯文本工具调用泄漏（严格跳过 Markdown 代码块），四大协议全面接上 16 KB 重复参数熔断并支持中英文限流重置解析，修复默认策略路由下粘贴截图的签名冲突并严格实施视觉能力门控；Windows 与类 Unix 外部 CLI 统一接通阻塞式审批闸门，待处理审批实时推送至首页与 IM，全部审批入口升级 409 快照冲突防误批。',
      summaryZhHant:
        '自動識別並恢復開源／相容模型的純文字工具呼叫洩漏（嚴格跳過 Markdown 程式碼區塊），四大協議全面接上 16 KB 重複參數熔斷並支援中英文限流重置解析，修復預設策略路由下貼上截圖的簽章衝突並嚴格實施視覺能力門控；Windows 與類 Unix 外部 CLI 統一接通阻塞式審批閘門，待處理審批即時推播至首頁與 IM，全部審批入口升級 409 快照衝突防誤批。',
      summaryEn:
        'Recovers bare-text tool calls while ignoring Markdown fences, wires the 16 KB runaway-argument circuit breaker across all 4 streaming protocols, fixes policy-mode clipboard screenshot sends with fail-closed vision gating, and ships true blocking Windows/POSIX external CLI approval gates with live Home push and 409 ScreenAskID anti-race guards.'
    },
    {
      titleZh: '底座安全、中文搜索、Windows 流畅度、PR/CI 闭环与磁盘空间回收',
      titleZhHant: '底座安全、中文搜尋、Windows 流暢度、PR/CI 閉環與磁碟空間回收',
      titleEn: 'Security ratchets, CJK search, Windows SSH speedup, PR/CI loop & disk reclaim',
      summaryZh:
        '全量本地服务统一收口来源与主机校验防线，外部 ACP 升级会话级默认拒绝授权与一键撤回；内置零依赖中文分词搜索、Windows OpenSSH 7.x 免 10 秒卡顿加速、文件资源管理器右键直开、更新退出防丢恢复、防误触保护与一键释放 SQLite 磁盘空间；上线受模型路由中心三档预算硬锁保护的 PR/CI 自动监督闭环、防消息消失墓碑对账与零偏差用量审计代理。',
      summaryZhHant:
        '全量本機服務統一收口來源與主機校驗防線，外部 ACP 升級工作階段級預設拒絕授權與一鍵撤回；內建零相依中文分詞搜尋、Windows OpenSSH 7.x 免 10 秒卡頓加速、檔案總管右鍵直開、更新結束防丟恢復、防誤觸保護與一鍵釋放 SQLite 磁碟空間；上線受模型路由中心三檔預算硬鎖保護的 PR/CI 自動監督閉環、防訊息消失墓碑對帳與零偏差用量審計代理。',
      summaryEn:
        'Enforces unified loopback origin+host guards and fail-closed external ACP session allowlists with revoke UI; adds zero-dep CJK search, 26x faster Windows OpenSSH checks, Windows Explorer context menu, update-quit recovery, micro-UX guards, SQLite incremental auto-vacuum & Reclaim Space UI, budget-locked PR/CI supervision, VanishGuard tombstone reconciliation, and a 0%-drift eval usage proxy.'
    }
  ]
}
