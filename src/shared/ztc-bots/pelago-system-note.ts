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
  stoppedWithAll: [
    'Stopped with all automatic runs.',
    '已随全部自动运行停止。',
    '已隨全部自動執行停止。'
  ],
  runTooLong: [
    'It did not finish within 6 hours.',
    '6 小时内没有做完。',
    '6 小時內沒有做完。'
  ]
} satisfies Record<string, NoteWords>

export type PelagoSystemNoteId = keyof typeof PELAGO_SYSTEM_NOTE_WORDS
export type PelagoSystemNote = { id: PelagoSystemNoteId; params: Record<string, string> }

export const PELAGO_SYSTEM_NOTE_KEY = 'ztc.org.delegation.systemError'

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
  ['stoppedWithAll', /^Stopped because all automatic runs were stopped\.$/],
  ['runTooLong', /^(?:Orca|Pelago) stopped watching this run after 6h without a completion signal\.$/]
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
  return null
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
