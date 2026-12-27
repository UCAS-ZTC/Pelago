import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0137_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.37',
  tag: 'v0.1.37',
  titleZh: '彻底修复命令行操作折叠、拉齐全局治理审批与补全幕僚长巡检闭环',
  titleZhHant: '徹底修復命令列操作摺疊、拉齊全域治理審批與補全幕僚長巡檢閉環',
  titleEn:
    'Antigravity Command Folding Fix, Unified Global Governance Approval & Chief Inspection Closure',
  descriptionZh:
    '彻底修复 Antigravity 等引擎的命令行操作记录未折叠问题；消除全局共享规范权限倒挂（平衡与审批模式统一走暂存对比审批），补齐全部组织与部门变更的审计快照与回滚，开放幕僚长对下属工具、连接器和自动化的只读巡检，并修复简介对比误报、直属上级展示、会话上下文识别、Webhook 友好提示与旧命令提示残留。',
  descriptionZhHant:
    '徹底修復 Antigravity 等引擎的命令列操作紀錄未摺疊問題；消除全域共享規範權限倒掛（平衡與審批模式統一走暫存對比審批），補齊全部組織與部門變更的審計快照與回滾，開放幕僚長對下屬工具、連線器與自動化的唯讀巡檢，並修復簡介對比誤報、直屬上級顯示、會話上下文辨識、Webhook 友善提示與舊命令提示殘留。',
  descriptionEn:
    'Fixes Antigravity settled command blocks leaking unfolded below the turn caret; stages Global Shared Instructions and Shared Defaults for approval with Before/After diff preview in Balanced & Approval modes; populates scrubbed before/after audit snapshots and rollback across org/department mutations; enables read-only subordinate tools/connectors/automations inspection; and fixes effective description/manager consistency, session context resolution, CRLF diff normalization, and friendly webhook guidance.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.37`,
  highlights: [
    {
      titleZh: '彻底修复 Antigravity 命令行操作未折叠问题',
      titleZhHant: '徹底修復 Antigravity 命令列操作未摺疊問題',
      titleEn: 'Complete folding for settled command task rows in Antigravity turns',
      summaryZh:
        '已结束的命令行操作块现已和普通工具调用一样默认折叠进左上角「工作了 XXs」小三角（有失败项会醒目标注异常数），点击可随时展开/收起；运行中的后台长任务和子代理依然保持常驻可见。',
      summaryZhHant:
        '已結束的命令列操作塊現已與一般工具呼叫一樣預設摺疊進左上角「工作了 XXs」小三角（有失敗項會醒目標註異常數），點擊可隨時展開／收合；執行中的背景長任務與子代理依然保持常駐可見。',
      summaryEn:
        'Settled command blocks now collapse cleanly behind the top-left Worked caret alongside normal tools (including failed-step badges on blocked commands), while active in-flight tasks and durable background agents stay visible.'
    },
    {
      titleZh: '消除全局权限倒挂，补齐组织与部门审计快照及回滚',
      titleZhHant: '消除全域權限倒掛，補齊組織與部門審計快照及回滾',
      titleEn: 'Staged approval for global shared rules & complete scrubbed org/dept audit snapshots',
      summaryZh:
        '平衡模式与审批模式下，修改全公司共享指令和全局默认设置现已与修改下属职责拉齐，统一先暂存并展示修改前后对比待你批准生效；部门创建、分配、角色调整与共享规范变更全部写入完整的脱敏前后快照，回滚有据可依。',
      summaryZhHant:
        '平衡模式與審批模式下，修改全公司共享指令與全域預設設定現已與修改下屬職責拉齊，統一先暫存並展示修改前後對比待你批准生效；部門建立、指派、角色調整與共享規範變更全部寫入完整的脫敏前後快照，回滾有據可依。',
      summaryEn:
        'Global Shared Instructions and Shared Defaults now stage for approval with side-by-side Before/After diffs and CAS checks in Balanced and Approval modes, and all org/department/shared mutations persist complete secret-scrubbed before/after snapshots for reliable rollback.'
    },
    {
      titleZh: '打通幕僚长只读巡检、简介/上级真相统一与 CLI 体验打磨',
      titleZhHant: '打通幕僚長唯讀巡檢、簡介／上級真相統一與 CLI 體驗打磨',
      titleEn: 'Read-only subordinate inspection, effective description/manager & CLI polish',
      summaryZh:
        '放开上级只读查看下属工具、连接器和自动化列表（修改仍严守本人/主人边界），自动化列表支持按员工筛选、显示归属并隐藏已禁用任务的过期下次运行时间；统一简介对比与实际生效上级展示，修复聊天/工作/事项三大查询的会话识别，替换裸错误码并清理残留旧命令提示，规范 Windows 换行对比且支持员工只读自查。',
      summaryZhHant:
        '放開上級唯讀檢視下屬工具、連線器與自動化清單（修改仍嚴守本人／主人邊界），自動化清單支援依員工篩選、顯示歸屬並隱藏已停用任務的過期下次執行時間；統一簡介對比與實際生效上級顯示，修復聊天／工作／事項三大查詢的會話辨識，替換裸錯誤碼並清理殘留舊命令提示，規範 Windows 換行對比且支援員工唯讀自查。',
      summaryEn:
        'Separates read-only inspection from mutations for subordinate tools, connectors, and automations (with bot filtering, owner attribution, and clean disabled status); unifies effective descriptions and managers; fixes Antigravity session context resolution for chats/work/items; replaces raw webhook errors; cleans legacy CLI copy; normalizes CRLF diffs; and enables self-inspection.'
    }
  ]
}
