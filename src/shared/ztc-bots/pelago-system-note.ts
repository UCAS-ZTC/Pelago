// The short English notes Pelago writes about its own work (a task without progress, an employee without a
// result). They are stored and read by agents in this form; people read them through the words below.

type NoteWords = readonly [en: string, zh: string, zhHant: string]

/** What each note says. The catalogs hold the same words under `PELAGO_SYSTEM_NOTE_KEY`. */
export const PELAGO_SYSTEM_NOTE_WORDS = {
  botPaused: ['{{bot}} was paused.', '{{bot}} 已被暂停。', '{{bot}} 已被暫停。'],
  stalled: [
    'No progress for {{elapsed}} min (alert after {{timeout}} min).',
    '已经 {{elapsed}} 分钟没有进展（提醒时间为 {{timeout}} 分钟）。',
    '已經 {{elapsed}} 分鐘沒有進展（提醒時間為 {{timeout}} 分鐘）。'
  ],
  failFastCanceled: [
    'Canceled because another task in the batch failed: {{reason}}',
    '同一批任务中有一个失败，这个任务已取消：{{reason}}',
    '同一批任務中有一個失敗，這個任務已取消：{{reason}}'
  ],
  tooManyRevisions: [
    'Sent back {{max}} times and still not accepted.',
    '已经返工 {{max}} 次，仍然没有通过。',
    '已經返工 {{max}} 次，仍然沒有通過。'
  ],
  notStarted: [
    'The task could not be started: {{reason}}',
    '任务没能开始：{{reason}}',
    '任務沒能開始：{{reason}}'
  ],
  reworkNotSent: [
    'The request for changes could not be sent: {{reason}}',
    '返工要求没有送到：{{reason}}',
    '返工要求沒有送到：{{reason}}'
  ],
  reworkRequested: ['Please do it again.', '请重新做一遍。', '請重新做一遍。'],
  noOutput: [
    'The work ended without a written result.',
    '工作结束了，但没有留下文字结果。',
    '工作結束了，但沒有留下文字結果。'
  ],
  emptyAnswer: [
    'Only thought about it this time, without writing an answer.',
    '这次只想了想，没有写出回答。',
    '這次只想了想，沒有寫出回答。'
  ],
  noReason: [
    'It failed, and no reason was recorded. Open the chat to see where it stopped.',
    '失败了，没有记录原因。打开对话可以看到停在哪里。',
    '失敗了，沒有記錄原因。開啟對話可以看到停在哪裡。'
  ],
  workerFailed: ['A background task failed.', '一个后台任务失败了。', '一個背景任務失敗了。'],
  runNotStarted: [
    'The employee did not start on it. Try to run it again.',
    '员工没有开始做。可以再运行一次试试。',
    '員工沒有開始做。可以再執行一次試試。'
  ],
  runInterrupted: [
    'It was interrupted before it finished, for example because Pelago was closed.',
    '还没做完就中断了，例如 Pelago 被关闭。',
    '還沒做完就中斷了，例如 Pelago 被關閉。'
  ],
  notResumed: [
    'It was cut off when Pelago closed and was not resumed.',
    'Pelago 关闭时中断，未恢复。',
    'Pelago 關閉時中斷，未恢復。'
  ],
  stoppedWithAll: [
    'Stopped with all automatic runs.',
    '已随全部自动运行停止。',
    '已隨全部自動執行停止。'
  ],
  recordsBusy: [
    'Pelago could not read its records just now. Try again in a moment.',
    '暂时无法读取记录，请稍后重试。',
    '暫時無法讀取記錄，請稍後重試。'
  ],
  usageLimit: ['{{agent}} has no quota left.', '{{agent}} 的额度已用完。', '{{agent}} 的額度已用完。'],
  usageLimitUnnamed: ['The account has no quota left.', '账号额度已用完。', '帳號額度已用完。'],
  quotaNoOther: [
    '{{agent}} has no quota left. No other allowed model is available; add one in Model Routing Center.',
    '{{agent}} 的额度已用完。没有其他可用的模型，可在模型路由中心添加。',
    '{{agent}} 的額度已用完。沒有其他可用的模型，可在模型路由中心新增。'
  ],
  quotaNoOtherUntil: [
    '{{agent}} has no quota left until {{until}}. No other allowed model is available; add one in Model Routing Center.',
    '{{agent}} 的额度已用完，{{until}} 恢复。没有其他可用的模型，可在模型路由中心添加。',
    '{{agent}} 的額度已用完，{{until}} 恢復。沒有其他可用的模型，可在模型路由中心新增。'
  ],
  quotaFixed: [
    "{{agent}} has no quota left. The settings keep its model fixed; change them in Model Routing Center or in the employee's settings.",
    '{{agent}} 的额度已用完。按设置不更换模型，可在模型路由中心或员工设置中修改。',
    '{{agent}} 的額度已用完。依設定不更換模型，可在模型路由中心或員工設定中修改。'
  ],
  quotaFixedUntil: [
    "{{agent}} has no quota left until {{until}}. The settings keep its model fixed; change them in Model Routing Center or in the employee's settings.",
    '{{agent}} 的额度已用完，{{until}} 恢复。按设置不更换模型，可在模型路由中心或员工设置中修改。',
    '{{agent}} 的額度已用完，{{until}} 恢復。依設定不更換模型，可在模型路由中心或員工設定中修改。'
  ],
  quotaStep: [
    '{{agent}} has no quota left. This workflow step names its model; change it in the workflow.',
    '{{agent}} 的额度已用完。这个工作流步骤指定了模型，可在工作流中修改。',
    '{{agent}} 的額度已用完。這個工作流步驟指定了模型，可在工作流中修改。'
  ],
  quotaStepUntil: [
    '{{agent}} has no quota left until {{until}}. This workflow step names its model; change it in the workflow.',
    '{{agent}} 的额度已用完，{{until}} 恢复。这个工作流步骤指定了模型，可在工作流中修改。',
    '{{agent}} 的額度已用完，{{until}} 恢復。這個工作流步驟指定了模型，可在工作流中修改。'
  ],
  quotaBudget: [
    '{{agent}} has no quota left. The budget is used up, so no other model is started; change it in Model Routing Center.',
    '{{agent}} 的额度已用完。预算已用完，不再换用其他模型，可在模型路由中心修改。',
    '{{agent}} 的額度已用完。預算已用完，不再換用其他模型，可在模型路由中心修改。'
  ],
  quotaBudgetUntil: [
    '{{agent}} has no quota left until {{until}}. The budget is used up, so no other model is started; change it in Model Routing Center.',
    '{{agent}} 的额度已用完，{{until}} 恢复。预算已用完，不再换用其他模型，可在模型路由中心修改。',
    '{{agent}} 的額度已用完，{{until}} 恢復。預算已用完，不再換用其他模型，可在模型路由中心修改。'
  ],
  runTooLong: [
    'It did not finish within 6 hours.',
    '6 小时内没有做完。',
    '6 小時內沒有做完。'
  ]
} satisfies Record<string, NoteWords>

export type PelagoSystemNoteId = keyof typeof PELAGO_SYSTEM_NOTE_WORDS
export type PelagoSystemNote = { id: PelagoSystemNoteId; params: Record<string, string> }

/** Main and shared code writes it out in the call: the build keeps only the translations it finds named there. */
export const PELAGO_SYSTEM_NOTE_KEY = 'ztc.org.delegation.systemError'

/** Why an account without quota was not followed by another model. */
export const PELAGO_QUOTA_ENDS = {
  noOther: ['quotaNoOther', 'No other model that is allowed can take over. One can be added in Model Routing Center.'],
  fixed: [
    'quotaFixed',
    "The settings keep the model fixed. They are in Model Routing Center and in the employee's settings."
  ],
  step: ['quotaStep', 'This workflow step names its model. It can be changed in the workflow.'],
  budget: [
    'quotaBudget',
    'The budget is used up, so no other model was started. It can be changed in Model Routing Center.'
  ]
} as const satisfies Record<string, readonly [PelagoSystemNoteId, string]>

export type PelagoQuotaEnd = keyof typeof PELAGO_QUOTA_ENDS

const twoDigits = (value: number): string => String(value).padStart(2, '0')

/** What is stored when work ends because an account has no quota left and nothing else may do it. The time is the one
 *  on this computer's clock, written the same in every language. */
export function pelagoQuotaEndText(agent: string, end: PelagoQuotaEnd, resetsAt?: number): string {
  const at = resetsAt === undefined ? null : new Date(resetsAt)
  const until = at
    ? ` until ${at.getFullYear()}-${twoDigits(at.getMonth() + 1)}-${twoDigits(at.getDate())} ${twoDigits(at.getHours())}:${twoDigits(at.getMinutes())}`
    : ''
  return `${agent} hit its usage limit${until}. ${PELAGO_QUOTA_ENDS[end][1]}`
}

const QUOTA_END_RE = /^([^\r\n]{1,80}?) hit its usage limit(?: until (\d{4}-\d{2}-\d{2} \d{2}:\d{2}))?\. ([^\r\n]+)$/

function readQuotaEnd(text: string): PelagoSystemNote | null {
  const [, agent, until, why] = QUOTA_END_RE.exec(text) ?? []
  const end = Object.values(PELAGO_QUOTA_ENDS).find(([, words]) => words === why)
  if (!agent || !end) {
    return null
  }
  return until ? { id: `${end[0]}Until`, params: { agent, until } } : { id: end[0], params: { agent } }
}

const READERS: readonly (readonly [PelagoSystemNoteId, RegExp, ...string[]])[] = [
  ['botPaused', /^(?:Subordinate |Bot )?([^\r\n]+?) was paused\.$/, 'bot'],
  ['stalled', /^No progress for (\d+) minutes? \(timeout (\d+)m\)\.$/, 'elapsed', 'timeout'],
  ['failFastCanceled', /^Batch fail-fast circuit-breaker triggered by [^:]+:\s*([\s\S]*)$/, 'reason'],
  ['tooManyRevisions', /^Exceeded maximum rework revisions \((\d+)\)\.$/, 'max'],
  ['notStarted', /^(?:Session start failed|Recording the started session failed): ([\s\S]+)$/, 'reason'],
  ['reworkNotSent', /^Failed to deliver rework prompt: ([\s\S]+)$/, 'reason'],
  ['reworkRequested', /^Rework requested\.$/],
  ['noOutput', /^\(Subordinate finished its turn without producing text output\.\)$/],
  ['emptyAnswer', /^Only thought about it this time, without writing an answer\.$/],
  ['emptyAnswer', /^reasoning_only_empty_response:/i],
  ['noReason', /^(?:Subordinate|Bot) turn ended with outcome "[^"]*"\.$/],
  ['noReason', /^The turn failed and no reason was recorded\. Open chat \S+ to see how it ended\.$/],
  ['noReason', /^Agent [\w.-]+ failure\.$/],
  ['runInterrupted', /^Agent [\w.-]+ interruption\.$/],
  ['workerFailed', /^Background worker \S+ failed \([^)]*\)\.$/],
  ['noReason', /^The bot's turn ended without finishing \([a-z]+\)\.$/],
  ['noReason', /^.{1,60} did not complete this run\. Open the chat and try again\.$/],
  ['runNotStarted', /^Automation agent never started after the prompt was submitted\.$/],
  ['runNotStarted', /^(?:Orca|Pelago) stopped before this run (?:could launch|reported that its agent started)\.$/],
  ['runInterrupted', /^The agent was interrupted before it finished this run\.$/],
  ['runInterrupted', /^.{1,60} was Interrupted\. Open the chat or run the automation again\.$/],
  ['runInterrupted', /^(?:Orca|Pelago) stopped watching this run before it reported completion\.$/],
  ['notResumed', /^Cut off when Pelago closed and not resumed\.$/],
  ['stoppedWithAll', /^Stopped because all automatic runs were stopped\.$/],
  ['runTooLong', /^(?:Orca|Pelago) stopped watching this run after 6h without a completion signal\.$/],
  ['recordsBusy', /^(?:The bots DB worker|Items) didn't answer\b[\s\S]*$/],
  ['usageLimitUnnamed', /^The agent hit its (?:[a-z ]{1,30} )?limit\.(?: It resets at [^\r\n]{1,60})?$/],
  ['usageLimit', /^([^\r\n]{1,80}?) hit its (?:[a-z ]{1,30} )?limit\.(?: It resets at [^\r\n]{1,60})?$/, 'agent']
]

/** Null for everything Pelago did not write itself: an employee's or a person's own words stay as they are. */
export function readPelagoSystemNote(text: string): PelagoSystemNote | null {
  const trimmed = text.trim()
  for (const [id, pattern, ...names] of READERS) {
    const match = pattern.exec(trimmed)
    if (match) {
      return {
        id,
        params: Object.fromEntries(names.map((name, index) => [name, match[index + 1]!.trim()]))
      }
    }
  }
  return readQuotaEnd(trimmed)
}

/** The note in the language of `locale`; other text is returned unchanged. */
export function pelagoSystemNoteText(text: string, locale: 'en' | 'zh' | 'zh-Hant'): string {
  const note = readPelagoSystemNote(text)
  if (!note) {
    return text
  }
  const words = PELAGO_SYSTEM_NOTE_WORDS[note.id][locale === 'zh' ? 1 : locale === 'zh-Hant' ? 2 : 0]
  return words.replace(/\{\{(\w+)\}\}/g, (_slot, name: string) =>
    name === 'reason' ? pelagoSystemNoteText(note.params.reason ?? '', locale) : (note.params[name] ?? '')
  )
}
