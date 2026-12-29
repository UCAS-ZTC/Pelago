// The message a rule sends an employee: the rule's request, what failed and when, then the event's data once.
// `pelago-work-notice.ts` reads it back for people; the two change together.
import { fenceQuotedText, inlineUntrusted } from '../quoted-text-fence'
import { pelagoSystemNoteText } from '../ztc-bots/pelago-system-note'
import { renderZtcSafePromptTemplate } from './ztc-event-matcher'
import {
  eventOutcomeText,
  eventReasonText,
  eventTextAt,
  type EventWordsLocale
} from './ztc-event-result-words'
import type { ZtcEventEnvelope, ZtcEventRule } from './ztc-event-types'

type Words = readonly [en: string, zh: string, zhHant: string]

const FAILURES: Readonly<Record<string, Words>> = {
  'automation.failed': ['A scheduled task failed', '定时任务失败', '定時任務失敗'],
  'bot.turn.failed': ['An employee reply failed', '员工回复失败', '員工回覆失敗'],
  'worker.failed': ['A background task failed', '后台任务失败', '背景任務失敗'],
  'delegation.failed': ['A delegated task failed', '下级任务失败', '下級任務失敗'],
  'delegation.stalled': ['A delegated task makes no progress', '下级任务没有进展', '下級任務沒有進展'],
  'delegation.escalated': ['An employee asks for help', '下级请求协助', '下級請求協助'],
  'pipeline.run.failed': ['A workflow failed', '工作流程运行失败', '工作流程執行失敗'],
  'local.pr.checks_finished': [
    'Pull request checks did not pass',
    '代码合并请求的检查没有通过',
    '程式碼合併請求的檢查沒有通過'
  ]
}
const OTHER_FAILURE: Words = ['Something failed', '有一件事失败了', '有一件事失敗了']
const DATA_BELOW: Words = ['see the data below', '见下面的数据', '見下面的資料']

const pick = (words: Words, locale: EventWordsLocale): string =>
  words[locale === 'zh' ? 1 : locale === 'zh-Hant' ? 2 : 0]

const MAX_REASON_CHARS = 300
const WHOLE_RESULT_RE = /\{\{\s*(?:result|payload)\s*\}\}/

/** The result in words, for a request that quotes the whole of it: the data itself follows below. */
function wholeResultWords(event: ZtcEventEnvelope, locale: EventWordsLocale): string {
  return inlineUntrusted(
    eventOutcomeText(event, locale) || pick(DATA_BELOW, locale),
    MAX_REASON_CHARS
  )
}

function whoFailed({ payload, subject, type }: ZtcEventEnvelope): string {
  return (
    eventTextAt(payload, 'automationName') ||
    eventTextAt(payload, 'pipelineName') ||
    eventTextAt(payload, 'title') ||
    eventTextAt(payload, 'actor', 'name') ||
    (type.startsWith('local.pr.') ? (subject ?? '') : '')
  )
}

/** What a failed scheduled task's event says about the task, for an employee who can't look it up. */
export type FailedTaskFacts = {
  doneBy?: string
  task?: string
  /** Newest first. */
  earlierRuns: { at: number; ok: boolean }[]
}

const MAX_TASK_CHARS = 400

function clock(at: number, locale: EventWordsLocale): string {
  return new Date(at).toLocaleString(
    locale === 'zh' ? 'zh-CN' : locale === 'zh-Hant' ? 'zh-TW' : 'en-US',
    { dateStyle: 'medium', timeStyle: 'short' }
  )
}

function earlierRunsText(payload: ZtcEventEnvelope['payload'], locale: EventWordsLocale): string {
  const runs: unknown = payload.earlierRuns
  if (!Array.isArray(runs)) {
    return ''
  }
  if (runs.length === 0) {
    return pick(['this was the first run', '这是第一次运行', '這是第一次執行'], locale)
  }
  return runs
    .flatMap((run: { at?: unknown; ok?: unknown } | null) =>
      typeof run?.at === 'number'
        ? [
            `${clock(run.at, locale)} ${pick(
              run.ok === true ? ['worked', '成功', '成功'] : ['failed', '失败', '失敗'],
              locale
            )}`
          ]
        : []
    )
    .join(locale === 'en' ? '; ' : '\uff1b')
}

function failureLines(event: ZtcEventEnvelope, locale: EventWordsLocale, request: string): string[] {
  const { type, result } = event
  const failed = /\.(?:failed|stalled|escalated)$/.test(type) || result.ok === false
  if (!failed) {
    return []
  }
  const who = inlineUntrusted(whoFailed(event))
  const reason = inlineUntrusted(
    eventReasonText(event, locale) || eventTextAt(result, 'summary'),
    MAX_REASON_CHARS
  )
  const what = pick(Object.hasOwn(FAILURES, type) ? FAILURES[type]! : OTHER_FAILURE, locale)
  const line = (label: Words, value: string): string =>
    `- ${pick(label, locale)}${locale === 'en' ? ': ' : '\uff1a'}${value}`
  const taskFacts: [Words, string][] = [
    [['Done by', '由谁做', '由誰做'], inlineUntrusted(eventTextAt(event.payload, 'doneBy'))],
    [['What it asks for', '任务内容', '任務內容'], inlineUntrusted(eventTextAt(event.payload, 'task'), MAX_TASK_CHARS)],
    [['Before that', '之前几次', '之前幾次'], earlierRunsText(event.payload, locale)]
  ]
  return [
    '',
    line(
      ['What failed', '出错的事', '出錯的事'],
      who ? (locale === 'en' ? `${what} (${who})` : `${what}（${who}）`) : what
    ),
    line(['When', '时间', '時間'], clock(event.occurredAt, locale)),
    ...(reason && !request.includes(reason.slice(0, 120)) ? [line(['Error', '错误', '錯誤'], reason)] : []),
    ...(type === 'automation.failed' ? taskFacts.flatMap(([label, value]) => (value ? [line(label, value)] : [])) : [])
  ]
}

export function buildEventWakeMessage(
  rule: Pick<ZtcEventRule, 'name'>,
  promptTemplate: string,
  event: ZtcEventEnvelope,
  locale: EventWordsLocale
): string {
  // Each part is rendered alone, so text from the event is never read as a template.
  const request = promptTemplate
    .split(WHOLE_RESULT_RE)
    .map((part) => renderZtcSafePromptTemplate(part, event))
    .join(wholeResultWords(event, locale))
  return [
    request,
    ...failureLines(event, locale, request),
    '',
    `[Event: ${inlineUntrusted(event.type)} \u00b7 rule: ${inlineUntrusted(rule.name)} \u00b7 correlation: ${inlineUntrusted(event.correlationId)} \u00b7 depth: ${event.depth}]`,
    fenceQuotedText(JSON.stringify({ payload: event.payload, result: event.result }, null, 2))
  ].join('\n')
}

/** The event as a card or a message to a person shows it: Pelago's own notes are in their language. */
export function eventForReaders(event: ZtcEventEnvelope, locale: EventWordsLocale): ZtcEventEnvelope {
  const result = { ...event.result }
  for (const field of ['error', 'reason'] as const) {
    if (typeof result[field] === 'string') {
      result[field] = pelagoSystemNoteText(result[field], locale)
    }
  }
  return { ...event, result }
}
