// The message that tells an employee about something they are responsible for, and how people read it back.
// `pelago-work-notice.ts` shows it; the two change together.
import { fenceQuotedText, inlineUntrusted } from '../quoted-text-fence'
import { nextFence, type PelagoNoticeText } from '../ztc-bots/pelago-notice-text'
import { eventReasonText, eventTextAt, type EventWordsLocale } from './ztc-event-result-words'
import type { ZtcEventEnvelope } from './ztc-event-types'

/** Host-only `memorySource` of these messages. */
export const DUTY_CALL_SOURCE = 'Duty call'
export const DUTY_RULE_ID = 'pelago-duty'
/** In the event history: nobody could deal with it yet, and it goes out again. */
export const DUTY_WAITS = 'duty_waits'

/** own: their own task did not run; people: something went wrong below them; unclaimed: nobody looks after it yet. */
export type DutyRole = 'own' | 'people' | 'unclaimed'

type Words = readonly [en: string, zh: string, zhHant: string]

const WHAT: Readonly<Record<string, Words>> = {
  'automation.missed': ['Scheduled task did not run', '定时任务没有执行', '定時任務沒有執行'],
  'automation.failed': ['Scheduled task failed', '定时任务失败', '定時任務失敗'],
  'automation.completed': ['Scheduled task needs help', '定时任务需要帮忙', '定時任務需要幫忙'],
  'bot.turn.failed': ['Work broke off', '工作中断了', '工作中斷了']
}
const MESSAGE_CAME_IN: Words = ['Something came in from outside', '外部传来一件事', '外部傳來一件事']
const PC_OFF: Words = [
  'the computer or Pelago was not running at that time',
  '当时电脑或 Pelago 没有开着',
  '當時電腦或 Pelago 沒有開著'
]
const RULE_NAME: Words = ['Whoever is responsible', '找负责的人', '找負責的人']

const pick = (words: Words, locale: EventWordsLocale): string =>
  words[locale === 'zh' ? 1 : locale === 'zh-Hant' ? 2 : 0]

export const dutyRuleName = (locale: EventWordsLocale): string => pick(RULE_NAME, locale)

const MAX_LINE_TEXT = 300
const MAX_TASK_TEXT = 400
/** More matters than this are counted, not listed. */
const MAX_LISTED = 8

function clock(at: unknown, locale: EventWordsLocale): string {
  return typeof at === 'number'
    ? new Date(at).toLocaleString(
        locale === 'zh' ? 'zh-CN' : locale === 'zh-Hant' ? 'zh-TW' : 'en-US',
        { dateStyle: 'medium', timeStyle: 'short' }
      )
    : ''
}

function matterLines(event: ZtcEventEnvelope, locale: EventWordsLocale): string[] {
  const { payload, type } = event
  const colon = locale === 'en' ? ': ' : '\uff1a'
  const field = (label: Words, value: string): string[] =>
    value ? [`  ${pick(label, locale)}${colon}${value}`] : []
  const name =
    eventTextAt(payload, 'automationName') ||
    eventTextAt(payload, 'title') ||
    (Object.hasOwn(WHAT, type) ? '' : type)
  const reason =
    // Its summary stands for the reason of what did not go wrong.
    type === 'automation.completed'
      ? eventTextAt(payload, 'outcomeSummary')
      : payload.missed === 'off' ? pick(PC_OFF, locale) : eventReasonText(event, locale)
  const said = Object.hasOwn(WHAT, type) ? '' : JSON.stringify({ ...payload, ...event.result })
  return [
    `- ${pick(Object.hasOwn(WHAT, type) ? WHAT[type]! : MESSAGE_CAME_IN, locale)}${name ? `${colon}${inlineUntrusted(name)}` : ''}`,
    ...field(['Done by', '由谁做', '由誰做'], inlineUntrusted(eventTextAt(payload, 'doneBy') || eventTextAt(payload, 'actor', 'name'))),
    ...field(['Was due', '原定时间', '原定時間'], clock(payload.dueAt, locale)),
    ...field(['Reason', '原因', '原因'], inlineUntrusted(reason, MAX_LINE_TEXT)),
    ...field(['What they need', '需要什么', '需要什麼'], inlineUntrusted(eventTextAt(payload, 'outcomeNeeds'), MAX_LINE_TEXT)),
    ...field(['Could not deal with it', '没能处理的人', '沒能處理的人'], inlineUntrusted(eventTextAt(payload, 'couldNotDeal'))),
    ...field(['What it asks for', '任务内容', '任務內容'], inlineUntrusted(eventTextAt(payload, 'task'), MAX_TASK_TEXT)),
    ...field(['What it says', '内容', '內容'], said === '{}' ? '' : inlineUntrusted(said, MAX_TASK_TEXT))
  ]
}

/** The one command that makes an employee responsible for this kind of event from now on. */
const claims = (events: readonly ZtcEventEnvelope[], cli: string): string =>
  [...new Set(events.map(({ type }) => type))]
    .filter((type) => /^[\w.-]+$/.test(type))
    .slice(0, MAX_LISTED)
    .map((type) => `\`${cli} event rules upsert --name "<short name>" --on ${type} --wake-bot "<employee>" --prompt "<one sentence>"\``)
    .join(', ')

/** Short on purpose: who they are, whom they report to and what they may do stands in their instructions already. */
function whatToDo(
  role: DutyRole,
  events: readonly ZtcEventEnvelope[],
  cli: string,
  internal: boolean
): string {
  const quiet = 'If nothing is left for anyone to know, end with NO_REPLY.'
  if (role === 'own') {
    const ids = [
      ...new Set(
        events
          .map(({ payload }) => eventTextAt(payload, 'automationId'))
          .filter((id) => /^[\w-]+$/.test(id))
      )
    ]
    return `These are your own tasks. Judge each one: if it is still of use now, start it with ${ids
      .slice(0, MAX_LISTED)
      .map((id) => `\`${cli} automations run ${id}\``)
      .join(', ')}; if its time has passed, leave it. ${quiet}`
  }
  return role === 'people'
    ? `You are responsible for the people named here. Judge what each matter needs and see that it gets done: hand it out again, give it to somebody else, or remove what stopped it. What is known is above; the schedule itself goes on as planned. ${
        internal
          ? 'What only the owner can decide, pass up to your own manager (`delegation_escalate`): the owner does not read this chat.'
          : 'Go to the owner only for what only they can decide.'
      } ${quiet}`
    : `Nobody looks after such events yet. Judge whether it matters. If it does, deal with it or hand it to whoever it suits. If more of the kind will come, say once who takes them: ${claims(events, cli)}. Put only what is special about this kind into the prompt, in one sentence: they get the event with it and know their own rules. ${quiet}`
}

export function dutyMessage(input: {
  role: DutyRole
  events: readonly ZtcEventEnvelope[]
  locale: EventWordsLocale
  cli: string
  now: number
  /** The one called answers to a manager: the end of their turn is no news for the owner. */
  internal?: boolean
}): string {
  const { role, events, locale, cli } = input
  const names = [
    ...new Set(
      role === 'people'
        ? events.map(({ payload }) =>
            // The reader splits the header at these two signs.
            inlineUntrusted((eventTextAt(payload, 'doneBy') || eventTextAt(payload, 'actor', 'name')).replace(/[\u00b7,]/g, ' '), 80)
          )
        : []
    )
  ].filter(Boolean)
  const more = events.length - MAX_LISTED
  const lines = [
    // Whether something is still of use depends on it; without it an employee wrote a script to find out.
    `${pick(['Now', '现在', '現在'], locale)}${locale === 'en' ? ': ' : '\uff1a'}${clock(input.now, locale)}`,
    ...events.slice(0, MAX_LISTED).flatMap((event) => matterLines(event, locale)),
    ...(more > 0 ? [pick([`- and ${more} more`, `- 另外还有 ${more} 件`, `- 另外還有 ${more} 件`], locale)] : [])
  ]
  return [
    `[Pelago Duty${input.internal ? ' \u00b7 Internal' : ''} \u00b7 ${role}${names.length > 0 ? ` \u00b7 ${names.join(', ')}` : ''}]`,
    fenceQuotedText(lines.join('\n')),
    '',
    whatToDo(role, events, cli, input.internal === true)
  ].join('\n')
}

const HEADER_RE = /^\[Pelago Duty(?: \u00b7 Internal)? \u00b7 (own|people|unclaimed)(?: \u00b7 ([^\]\n]*))?\]$/

/** For a person: what happened, without the words for the agent. */
export function readDutyNotice(text: string): PelagoNoticeText | null {
  const lines = text.split('\n')
  const header = HEADER_RE.exec(lines[0] ?? '')
  const body = header ? nextFence(lines, 1) : null
  return header && body
    ? {
        kind: header[1] === 'unclaimed' ? 'event' : 'unfinished',
        names: header[2] ? header[2].split(', ') : [],
        text: body.text
      }
    : null
}
