// Trilingual ('en' | 'zh' | 'zh-Hant') copy helpers for IM Bridge cards, toasts, errors & progress updates.
import type { PelagoDigestLocale } from '../../shared/ztc-bots/pelago-operating-digest-rpc'

export type ImBridgeLocale = PelagoDigestLocale

export type ImCardCopy = {
  actor: string
  action: string
  summary: string
  pipelineRun: string
  cwd: string
  reason: string
  status: string
  employee: string
  step: string
  topic: string
  approve: string
  reject: string
  approveWithNote: string
  retryWithNote: string
  awaitingNoteBtn: string
  cancelNoteBtn: string
  cancel: string
  textReplyBtn: string
  awaitingTextBtn: string
  nextStep: (count: number) => string
  submitSelected: (count: number) => string
  irreversibleWarning: string
  desktopRequired: string
  desktopRequiredFooter: string
  awaitingNoteBody: (isHumanApproval: boolean) => string
  awaitingNoteFooter: string
  defaultGovFooter: string
  govTitle: (id: string, kind: 'resolved' | 'desktop' | 'irreversible' | 'normal') => string
  questionTitle: (who: string, step?: number, total?: number) => string
  awaitingTextBody: string
  multiSelectHint: (count: number) => string
  questionFooter: (mode: 'text' | 'multi' | 'singleWithText' | 'singleOnly') => string
  toastNoteArmed: (isHumanApproval: boolean) => string
  toastNoteDisarmed: string
  toastSelected: (label: string) => string
  toastDeselected: (label: string) => string
  toastSelectAtLeastOne: string
  toastReplyText: string
  toastNextStep: (step: number, total: number) => string
  toastNoFreeText: string
  toastSubmitted: (who: string) => string
  bannerResolvedDesktop: string
  bannerExpired: string
  stalePromptConflict409: string
  bannerCancelled: (ch: string) => string
  bannerSubmittedCount: (n: number, ch: string) => string
  bannerAnswered: (ch: string, snippet: string) => string
  bannerRetriedNote: (ch: string, snippet: string) => string
  attachmentDefaultPrompt: (hasDoc: boolean) => string
  attachmentPartialWarning: (botName: string, list: string) => string
  attachmentFailed: (list: string) => string
  unsupportedAttachmentNotice: string
  captionAttachmentIgnoredNotice: string
  progressHeartbeat: (safeBotName: string, elapsedMin: number) => string
  recoveryInterruptedFallback: string
  recoveryDoneFallback: string
}

const EN_COPY: ImCardCopy = {
  actor: 'Actor',
  action: 'Action',
  summary: 'Summary',
  pipelineRun: 'Pipeline Run',
  cwd: 'CWD',
  reason: 'Reason',
  status: 'Status',
  employee: 'Employee',
  step: 'Step',
  topic: 'Topic',
  approve: 'Approve',
  reject: 'Reject',
  approveWithNote: 'Approve w/ Note',
  retryWithNote: 'Retry w/ Note',
  awaitingNoteBtn: '✍️ Awaiting Note',
  cancelNoteBtn: 'Cancel Note',
  cancel: 'Cancel',
  textReplyBtn: 'Text Reply',
  awaitingTextBtn: '✍️ Awaiting Text',
  nextStep: (n) => `Next (${n})`,
  submitSelected: (n) => `Submit (${n})`,
  irreversibleWarning:
    '**⚠️ Warning**: Irreversible external, terminal, or pipeline gate action — cannot be automatically rolled back. Please double-check before approving.',
  desktopRequired:
    '**Desktop Required**: This high-privilege configuration change must be approved directly in Pelago Desktop.',
  desktopRequiredFooter: 'Open Pelago Desktop to review and approve.',
  awaitingNoteBody: (isHuman) =>
    isHuman
      ? '✍️ **Awaiting your note**: Reply directly to this card with your review note to approve and continue the pipeline.'
      : '✍️ **Awaiting revision note**: Reply directly to this card with feedback to re-run the pipeline step.',
  awaitingNoteFooter: 'Reply to this card with your note, or tap Approve / Reject / Cancel Note.',
  defaultGovFooter: 'Tap below or review inside Pelago Desktop.',
  govTitle: (id, kind) =>
    kind === 'resolved'
      ? `Governance Resolved · ${id}`
      : kind === 'desktop'
        ? `Desktop Approval Needed · ${id}`
        : kind === 'irreversible'
          ? `⚠️ Irreversible Approval · ${id}`
          : `Governance Approval · ${id}`,
  questionTitle: (who, step, total) =>
    total && total > 1 ? `Agent Question (${step}/${total}) · ${who}` : `Agent Question · ${who}`,
  awaitingTextBody:
    '✍️ **Awaiting text answer**: Reply directly to this message and your answer will be submitted to the employee.',
  multiSelectHint: (n) => `Selected **${n}** item(s) — tap options to toggle, then tap Submit.`,
  questionFooter: (m) =>
    m === 'text'
      ? 'Reply to this message with your text answer.'
      : m === 'multi'
        ? 'Tap options to toggle, then tap Submit.'
        : m === 'singleWithText'
          ? 'Select an option below or tap Text Reply.'
          : 'Select an option below.',
  toastNoteArmed: (isHuman) =>
    isHuman
      ? 'Reply to this card with your review note to approve & continue.'
      : 'Reply to this card with your revision note to re-run the pipeline.',
  toastNoteDisarmed: 'Note input cancelled.',
  toastSelected: (l) => `Selected: ${l}`,
  toastDeselected: (l) => `Deselected: ${l}`,
  toastSelectAtLeastOne: 'Select at least one option or tap Text Reply.',
  toastReplyText: 'Reply to this message with your text answer.',
  toastNextStep: (s, t) => `Recorded. Moving to question ${s}/${t}.`,
  toastNoFreeText: 'This question only accepts predefined options — please tap a button on the card.',
  toastSubmitted: (who) => `✅ Answer submitted to ${who}.`,
  bannerResolvedDesktop: 'Resolved in Pelago Desktop.',
  bannerExpired: 'Prompt expired or resolved.',
  stalePromptConflict409: 'Prompt changed or expired before approval (409 conflict) — refused to avoid approving the wrong command.',
  bannerCancelled: (ch) => `Cancelled via ${ch}.`,
  bannerSubmittedCount: (n, ch) => `Submitted (${n} selected) via ${ch}.`,
  bannerAnswered: (ch, s) => `Answered via ${ch}: ${s}`,
  bannerRetriedNote: (ch, s) => `Submitted with note via ${ch}: ${s}`,
  attachmentDefaultPrompt: (hasDoc) =>
    hasDoc
      ? 'Please review the attached document(s) and summarize the key points.'
      : 'Please inspect the attached image(s) and reply.',
  attachmentPartialWarning: (botName, list) =>
    `Some attachments could not be read (remaining content was forwarded to ${botName}):\n• ${list}`,
  attachmentFailed: (list) => `Could not read attachment(s): ${list}`,
  unsupportedAttachmentNotice:
    'IM Bridge supports text, voice messages, images (PNG/JPG/GIF/WebP), and documents (PDF/DOCX/XLSX/PPTX/CSV/MD/TXT). Video and stickers are not supported yet.',
  captionAttachmentIgnoredNotice:
    'Note: Unsupported media (video/sticker) was skipped; your text and supported attachments were forwarded.',
  progressHeartbeat: (who, min) =>
    `⏳ **${who}** is still working on your task (~${min} min elapsed). The final result will be sent here once finished.`,
  recoveryInterruptedFallback: '(Task was interrupted during desktop restart. Open Pelago Desktop for details.)',
  recoveryDoneFallback: '(Task completed.)'
}

const ZH_COPY: ImCardCopy = {
  actor: '发起员工',
  action: '操作类型',
  summary: '摘要',
  pipelineRun: '流水线运行',
  cwd: '工作目录',
  reason: '原因',
  status: '状态',
  employee: '员工',
  step: '进度',
  topic: '主题',
  approve: '批准',
  reject: '拒绝',
  approveWithNote: '附意见批准',
  retryWithNote: '附意见重跑',
  awaitingNoteBtn: '✍️ 等待意见',
  cancelNoteBtn: '取消输入',
  cancel: '取消',
  textReplyBtn: '文字回复',
  awaitingTextBtn: '✍️ 等待文字回复',
  nextStep: (n) => `下一步 (${n})`,
  submitSelected: (n) => `提交已选 (${n})`,
  irreversibleWarning: '**⚠️ 风险提示**：该操作涉及不可自动回滚的外部动作、终端执行或流水线门禁，请确认后再批准。',
  desktopRequired: '**需桌面端确认**：该高权限配置变更必须在 Pelago 桌面端直接审批。',
  desktopRequiredFooter: '请打开 Pelago 桌面端查看并审批。',
  awaitingNoteBody: (isHuman) =>
    isHuman
      ? '✍️ **等待你的审批意见**：请直接回复本条消息输入意见，将附意见批准并继续流水线。'
      : '✍️ **等待你的修改意见**：请直接回复本条消息输入意见，流水线将按你的意见重新执行当前步骤。',
  awaitingNoteFooter: '请回复本条卡片输入意见，或直接点击 批准 / 拒绝 / 取消输入。',
  defaultGovFooter: '点击下方按钮远程拍板，或在 Pelago 桌面端同步处理。',
  govTitle: (id, kind) =>
    kind === 'resolved' ? `审批已处理 · ${id}` : kind === 'desktop' ? `需桌面端审批 · ${id}` : kind === 'irreversible' ? `⚠️ 高风险审批 · ${id}` : `治理审批 · ${id}`,
  questionTitle: (who, step, total) => (total && total > 1 ? `员工提问 (${step}/${total}) · ${who}` : `员工提问 · ${who}`),
  awaitingTextBody: '✍️ **等待文字作答**：请直接回复本条消息，回答将自动提交给该员工。',
  multiSelectHint: (n) => `已勾选 **${n}** 项 — 可继续点选切换，完成后点击「提交已选」。`,
  questionFooter: (m) =>
    m === 'text' ? '请直接回复本条消息输入文字答案。' : m === 'multi' ? '点击选项多选切换，完成后点击「提交已选」。' : m === 'singleWithText' ? '请选择下方选项，或点击「文字回复」。' : '请点击下方按钮选择答案。',
  toastNoteArmed: (isHuman) =>
    isHuman ? '请直接回复本条卡片输入审批意见，将附意见通过并继续流水线。' : '请直接回复本条卡片输入修改意见，将按意见重跑流水线。',
  toastNoteDisarmed: '已取消意见输入。',
  toastSelected: (l) => `已选：${l}`,
  toastDeselected: (l) => `已取消：${l}`,
  toastSelectAtLeastOne: '请至少勾选一项或点击「文字回复」。',
  toastReplyText: '请直接回复本条消息输入文字答案。',
  toastNextStep: (s, t) => `已记录，进入第 ${s}/${t} 题。`,
  toastNoFreeText: '该问题仅支持从预设选项中选择，请直接点击卡片上的按钮。',
  toastSubmitted: (who) => `✅ 已将你的回答提交给 ${who}。`,
  bannerResolvedDesktop: '已在 Pelago 桌面端处理。',
  bannerExpired: '该交互请求已过期或已处理。',
  stalePromptConflict409: '审批内容已变化或过期（409 冲突），已拒绝本次点击以防误批错误命令。',
  bannerCancelled: (ch) => `已通过 ${ch} 取消。`,
  bannerSubmittedCount: (n, ch) => `已通过 ${ch} 提交（共选 ${n} 项）。`,
  bannerAnswered: (ch, s) => `已通过 ${ch} 作答：${s}`,
  bannerRetriedNote: (ch, s) => `已通过 ${ch} 附意见提交：${s}`,
  attachmentDefaultPrompt: (hasDoc) =>
    hasDoc ? '请查看并解析我通过手机端发来的附件内容，提炼核心要点并回复我。' : '请查看我通过手机端发来的图片并结合内容回复我。',
  attachmentPartialWarning: (botName, list) =>
    `部分附件未能读取（其余内容已转发给 ${botName}）：\n• ${list}`,
  attachmentFailed: (list) => `无法读取附件：${list}`,
  unsupportedAttachmentNotice:
    '当前 IM 桥接支持文字、语音、图片（PNG/JPG/GIF/WebP）与文档（PDF/Word/Excel/PPT/CSV/Markdown/TXT）；暂不支持视频或表情包，请改发支持的格式或在 Pelago 桌面端处理。',
  captionAttachmentIgnoredNotice:
    '提示：该消息包含暂不支持的媒体类型（如视频/表情包），已将文字说明与可读取的语音/图片/文档转发给员工。',
  progressHeartbeat: (who, min) =>
    `⏳ **${who}** 仍在处理你的任务（已进行约 ${min} 分钟），完成后会立即将最终结果发回此对话。`,
  recoveryInterruptedFallback: '（任务在桌面端重启期间中断或未成功完成，请打开 Pelago 桌面端查看详情。）',
  recoveryDoneFallback: '（任务已完成。）'
}

const ZH_HANT_COPY: ImCardCopy = {
  ...ZH_COPY,
  actor: '發起員工',
  action: '操作類型',
  pipelineRun: '流水線運行',
  cwd: '工作目錄',
  status: '狀態',
  employee: '員工',
  step: '進度',
  topic: '主題',
  reject: '拒絕',
  approveWithNote: '附意見批准',
  retryWithNote: '附意見重跑',
  awaitingNoteBtn: '✍️ 等待意見',
  cancelNoteBtn: '取消輸入',
  textReplyBtn: '文字回覆',
  awaitingTextBtn: '✍️ 等待文字回覆',
  submitSelected: (n) => `提交已選 (${n})`,
  irreversibleWarning: '**⚠️ 風險提示**：該操作涉及不可自動回滾的外部動作、終端執行或流水線門禁，請確認後再批准。',
  desktopRequired: '**需桌面端確認**：該高權限設定變更必須在 Pelago 桌面端直接審批。',
  desktopRequiredFooter: '請開啟 Pelago 桌面端查看並審批。',
  awaitingNoteBody: (isHuman) =>
    isHuman
      ? '✍️ **等待你的審批意見**：請直接回覆本則訊息輸入意見，將附意見批准並繼續流水線。'
      : '✍️ **等待你的修改意見**：請直接回覆本則訊息輸入意見，流水線將按你的意見重新執行目前步驟。',
  awaitingNoteFooter: '請回覆本張卡片輸入意見，或直接點擊 批准 / 拒絕 / 取消輸入。',
  defaultGovFooter: '點擊下方按鈕遠端拍板，或在 Pelago 桌面端同步處理。',
  govTitle: (id, kind) =>
    kind === 'resolved' ? `審批已處理 · ${id}` : kind === 'desktop' ? `需桌面端審批 · ${id}` : kind === 'irreversible' ? `⚠️ 高風險審批 · ${id}` : `治理審批 · ${id}`,
  questionTitle: (who, step, total) => (total && total > 1 ? `員工提問 (${step}/${total}) · ${who}` : `員工提問 · ${who}`),
  awaitingTextBody: '✍️ **等待文字作答**：請直接回覆本則訊息，回答將自動提交給該員工。',
  multiSelectHint: (n) => `已勾選 **${n}** 項 — 可繼續點選切換，完成後點擊「提交已選」。`,
  questionFooter: (m) =>
    m === 'text' ? '請直接回覆本則訊息輸入文字答案。' : m === 'multi' ? '點擊選項多選切換，完成後點擊「提交已選」。' : m === 'singleWithText' ? '請選擇下方選項，或點擊「文字回覆」。' : '請點擊下方按鈕選擇答案。',
  toastNoteArmed: (isHuman) =>
    isHuman ? '請直接回覆本張卡片輸入審批意見，將附意見通過並繼續流水線。' : '請直接回覆本張卡片輸入修改意見，將按意見重跑流水線。',
  toastNoteDisarmed: '已取消意見輸入。',
  toastSelected: (l) => `已選：${l}`,
  toastSelectAtLeastOne: '請至少勾選一項或點擊「文字回覆」。',
  toastReplyText: '請直接回覆本則訊息輸入文字答案。',
  toastNextStep: (s, t) => `已記錄，進入第 ${s}/${t} 題。`,
  toastNoFreeText: '該問題僅支援從預設選項中選擇，請直接點擊卡片上的按鈕。',
  toastSubmitted: (who) => `✅ 已將你的回答提交給 ${who}。`,
  bannerResolvedDesktop: '已在 Pelago 桌面端處理。',
  bannerExpired: '該互動請求已過期或已處理。',
  stalePromptConflict409: '審批內容已變更或過期（409 衝突），已拒絕本次點擊以防誤批錯誤命令。',
  bannerCancelled: (ch) => `已透過 ${ch} 取消。`,
  bannerSubmittedCount: (n, ch) => `已透過 ${ch} 提交（共選 ${n} 項）。`,
  bannerAnswered: (ch, s) => `已透過 ${ch} 作答：${s}`,
  bannerRetriedNote: (ch, s) => `已透過 ${ch} 附意見提交：${s}`,
  attachmentDefaultPrompt: (hasDoc) =>
    hasDoc ? '請查看並解析我透過手機端傳來的附件內容，提煉核心要點並回覆我。' : '請查看我透過手機端傳來的圖片並結合內容回覆我。',
  attachmentPartialWarning: (botName, list) =>
    `部分附件未能讀取（其餘內容已轉發給 ${botName}）：\n• ${list}`,
  attachmentFailed: (list) => `無法讀取附件：${list}`,
  unsupportedAttachmentNotice:
    '目前 IM 橋接支援文字、語音、圖片（PNG/JPG/GIF/WebP）與文件（PDF/Word/Excel/PPT/CSV/Markdown/TXT）；暫不支援影片或貼圖，請改傳支援的格式或在 Pelago 桌面端處理。',
  captionAttachmentIgnoredNotice:
    '提示：此訊息包含暫不支援的媒體類型（如影片/貼圖），已將文字說明與可讀取的語音/圖片/文件轉發給員工。',
  progressHeartbeat: (who, min) =>
    `⏳ **${who}** 仍在處理你的任務（已進行約 ${min} 分鐘），完成後會立即將最終結果發回此對話。`,
  recoveryInterruptedFallback: '（任務在桌面端重啟期間中斷或未成功完成，請開啟 Pelago 桌面端查看詳情。）',
  recoveryDoneFallback: '（任務已完成。）'
}

export function imCopy(locale: ImBridgeLocale = 'en'): ImCardCopy {
  if (locale === 'zh') {
    return ZH_COPY
  }
  if (locale === 'zh-Hant') {
    return ZH_HANT_COPY
  }
  return EN_COPY
}
