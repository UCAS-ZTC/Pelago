import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0138_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.38',
  tag: 'v0.1.38',
  titleZh: '根除委派重复唤醒、支持无主管部门派单与返工对话无缝续接',
  titleZhHant: '根除委派重複喚醒、支援無主管部門派單與返工對話無縫續接',
  titleEn:
    'Delegation Wake Deduplication, Headless Department Dispatch & Continuous Rework Threads',
  descriptionZh:
    '根除上级忙碌时委派汇报被双倍推送且在关单后仍继续唤醒的问题；修复向未设置负责人的部门派单时误派给幕僚长自己的缺陷；返工打回保留完整历次修订记录并在同引擎升档时直接续接原对话不再多开孤儿聊天；同步修正路由降级与返工升档说明、派单会话真实标题及命令行帮助文档。',
  descriptionZhHant:
    '根除上級忙碌時委派回報被雙倍推送且在關單後仍繼續喚醒的問題；修復向未設定負責人的部門派單時誤派給幕僚長自己的缺陷；返工打回保留完整歷次修訂紀錄並在同引擎升檔時直接續接原對話不再多開孤兒聊天；同步修正路由降級與返工升檔說明、派單會話真實標題及命令列說明文件。',
  descriptionEn:
    'Eliminates duplicate delegation wakeups when the superior session is busy and withdraws stale/terminal queued wakes on settlement; fixes downward dispatch to departments without a head; preserves full rework revision history and reuses the live subordinate session on same-agent escalation; and polishes fallback/rework routing labels, delegation chat titles, and CLI help copy.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.38`,
  highlights: [
    {
      titleZh: '根除委派回调双倍推送，关单或换轮次自动撤回过期排队消息',
      titleZhHant: '根除委派回調雙倍推送，關單或換輪次自動撤回過期排隊訊息',
      titleEn: 'Single-delivery delegation wakes with stale/terminal queue withdrawal',
      summaryZh:
        '正确将忙碌会话的排队投递视为已送达，不再重复兜底重发第二条相同汇报；为每次汇报绑定按委派与轮次生成的幂等键，并在验收、打回或取消时自动撤回队列中尚未发送的旧轮次提醒。',
      summaryZhHant:
        '正確將忙碌會話的排隊投遞視為已送達，不再重複兜底重發第二條相同回報；為每次回報綁定依委派與輪次生成的冪等鍵，並在驗收、打回或取消時自動撤回佇列中尚未傳送的舊輪次提醒。',
      summaryEn:
        'Treats busy-session queued turns as delivered instead of falling back to duplicate Home Chat sends, attaches deterministic per-revision idempotency keys, and withdraws obsolete queued wakeups when a delegation is accepted, rejected, or canceled.'
    },
    {
      titleZh: '修复无主管部门派单与返工链路上下文完整性',
      titleZhHant: '修復無主管部門派單與返工鏈路上下文完整性',
      titleEn: 'Headless department dispatch & full rework history without orphan chats',
      summaryZh:
        '向未设置负责人的部门派单不再错误兜底给幕僚长自己：单人部门自动直达该成员，多人部门给出清晰提示并列出成员名；打回返工自动归档上一轮摘要与意见，验收不清空历史意见，同引擎升档直接续接原对话。',
      summaryZhHant:
        '向未設定負責人的部門派單不再錯誤兜底給幕僚長自己：單人部門自動直達該成員，多人部門給出清晰提示並列出成員名；打回返工自動歸檔上一輪摘要與意見，驗收不清空歷史意見，同引擎升檔直接續接原對話。',
      summaryEn:
        'Routes single-member headless departments directly to that member and lists candidate members clearly when multiple specialists exist; archives prior summaries and feedback into revision history across reject/accept and continues rework in-place on same-agent escalation.'
    },
    {
      titleZh: '补齐路由降级与返工升档原因、派单真实标题与命令行帮助打磨',
      titleZhHant: '補齊路由降級與返工升檔原因、派單真實標題與命令列說明打磨',
      titleEn: 'Accurate routing/escalation reasons, real delegation chat titles & CLI help polish',
      summaryZh:
        '前沿档回退平衡档明确标出降级原因，返工升档准确记录为“打回返工后自动升档”；派单新建会话直接提取真实任务名作为标题不再截成固定前缀；区分下属主对话标签并修正派单帮助文档中的参数说明与旧名残留。',
      summaryZhHant:
        '前沿檔回退平衡檔明確標出降級原因，返工升檔準確記錄為「打回返工後自動升檔」；派單新建會話直接擷取真實任務名作為標題不再截成固定前綴；區分下屬主對話標籤並修正派單說明文件中的參數說明與舊名殘留。',
      summaryEn:
        'Records explicit tier fallback downgrade reasons and distinguishes rework rejections from failures; seeds delegation chat titles from the actual directive title; labels other bots’ home chats as primary; and cleans up bot dispatch flag help and legacy CLI usage.'
    }
  ]
}
