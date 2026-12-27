import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0136_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.36',
  tag: 'v0.1.36',
  titleZh: '上下文压缩清晰反馈、小窗口部门记忆保护与切模连续性全面修复',
  titleZhHant: '上下文壓縮清晰回饋、小視窗部門記憶保護與切換模型連續性全面修復',
  titleEn:
    'Clear Compaction Feedback, Small-Window Department Protection & Seamless Model Switching',
  descriptionZh:
    '补齐手动压缩上下文后的明确结果提示与占用环实时刷新，修复小窗口模型下部门章程与部门记忆可能被优先裁掉的问题，并一次性打通切模防重、重启记模、群聊同步、员工受控自主切模与外部引擎来回切的热更新连续性。',
  descriptionZhHant:
    '補齊手動壓縮上下文後的明確結果提示與佔用環即時重新整理，修復小視窗模型下部門章程與部門記憶可能被優先裁掉的問題，並一次打通切換模型防重、重啟記模、群聊同步、員工受控自主切換模型與外部引擎來回切換的熱更新連續性。',
  descriptionEn:
    'Adds clear completion toasts and instant context-ring refresh for manual compaction, protects department charters and shared memory on small-context models, persists auto-compaction checkpoints, and fixes cross-engine duplicate history, inline model restart persistence, group session model sync, governed autonomous model switching, and pooled handle hot-reload.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.36`,
  highlights: [
    {
      titleZh: '手动压缩明确播报结果，占用环即时刷新不再消失',
      titleZhHant: '手動壓縮明確播報結果，佔用環即時更新不再消失',
      titleEn: 'Clear compaction outcome notifications & instant context-ring refresh',
      summaryZh:
        '点击「立即压缩」后，不再只停在“已触发压缩”，完成后会明确弹出中文结果提示（压缩了多少条消息或工具输出、压缩前后 Token 估算与节省比例；对话够短则提示无需压缩，失败则明说原因），并立刻刷新输入框旁的上下文占用环，同时防止重复压缩把已有摘要压坏。',
      summaryZhHant:
        '點擊「立即壓縮」後，不再只停在「已觸發壓縮」，完成後會明確彈出結果提示（壓縮了多少則訊息或工具輸出、前後 Token 估算與節省比例；對話夠短則提示無需壓縮，失敗則明說原因），並立刻更新輸入框旁的上下文佔用環，同時防止重複壓縮破壞既有摘要。',
      summaryEn:
        'Clicking Compact now shows a localized completion toast with exact messages/tool outputs compacted, before/after token estimates, and savings percentage (or skipped/error status), refreshes the context ring immediately across Pelago Direct and external harnesses, and prevents repeated compaction from degrading existing checkpoints.'
    },
    {
      titleZh: '小窗口模型牢牢保住部门章程，自动压缩跨轮持久生效',
      titleZhHant: '小視窗模型牢牢保住部門章程，自動壓縮跨輪持久生效',
      titleEn: 'Small-window department charter protection & durable auto-compaction checkpoints',
      summaryZh:
        '修复 8K / 16K / 32K 等小窗口模型在系统提示词超长时误将组织定位、部门章程和部门共享记忆优先裁掉的隐患，将它们升至最高保护级；自动触发的深度摘要压缩也会安全落盘保存，下一轮和重启后直接续用不重复折损。',
      summaryZhHant:
        '修復 8K / 16K / 32K 等小視窗模型在系統提示詞過長時誤將組織定位、部門章程與部門共享記憶優先裁掉的隱患，將其升至最高保護級；自動觸發的深度摘要壓縮也會安全落盤保存，下一輪與重啟後直接續用不重複折損。',
      summaryEn:
        'Promotes Organization Position, Department Charter, Department Shared Memory, and Shared Instructions to highest-priority Tier 1 protection on <=32K models, and safely persists automatic L2 compaction checkpoints for seamless next-turn and post-restart replay.'
    },
    {
      titleZh: '切模更顺畅：不重吃历史、重启不回退、群聊同步且支持受控自主切模',
      titleZhHant: '切換模型更順暢：不重複載入歷史、重啟不回退、群聊同步且支援受控自主切換',
      titleEn: 'Deduplicated switching, restart persistence, group sync & governed bot model switch',
      summaryZh:
        '消除外部引擎切回内置直连引擎首轮重复塞入两份历史的问题；在直连对话里手动选的新模型重启后不再静默跳回默认模型（原模型被删时自动平稳兜底）；改员工模型可干净同步到所有群聊会话，外部引擎来回切也不再漏发共享大脑变更；同时放行直连员工在规则上限内自主切模并补齐主管配置下属模型的入口。',
      summaryZhHant:
        '消除外部引擎切回內建直連引擎首輪重複塞入兩份歷史的問題；在直連對話裡手動選的新模型重啟後不再靜默跳回預設模型（原模型被刪時自動平穩兜底）；改員工模型可乾淨同步至所有群聊工作階段，外部引擎來回切換也不再漏發共享大腦變更；同時放行直連員工於規則上限內自主切換模型並補齊主管設定下屬模型的入口。',
      summaryEn:
        'Eliminates duplicate history when switching into Pelago Direct, persists inline Pelago Direct model picks across restarts with deleted-model fallback, syncs bot model updates cleanly to group sessions, preserves shared/department diffs across pooled external resumes, and enables governed autonomous model switching plus supervisor model configuration.'
    }
  ]
}
