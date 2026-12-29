// The short notice after an approval is answered, in the reader's language. The bridge's own code keeps the
// English sentences, which other checks compare; they are put into words only where a person reads them.
import type { ImCallbackTapOutcome } from './im-bridge-approval-executor'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'

type Words = readonly [en: string, zh: string, zhHant: string]

const pick = (words: Words, locale: ImBridgeLocale): string =>
  words[locale === 'zh' ? 1 : locale === 'zh-Hant' ? 2 : 0]

const APPS: Readonly<Record<string, Words>> = {
  feishu: ['Feishu', '飞书', '飛書'],
  telegram: ['Telegram', 'Telegram', 'Telegram']
}
const ANSWERS: Readonly<Record<string, Words>> = {
  Approved: ['Approved', '已批准', '已核准'],
  Allowed: ['Approved', '已批准', '已核准'],
  Rejected: ['Rejected', '已拒绝', '已拒絕'],
  Denied: ['Rejected', '已拒绝', '已拒絕']
}
const SENTENCES: Readonly<Record<string, Words>> = {
  'Session closed.': ['This chat has been closed.', '这个聊天已经关闭。', '這個聊天已經關閉。'],
  'Unsupported action.': [
    'This button no longer works.',
    '这个按钮已经不能用了。',
    '這個按鈕已經不能用了。'
  ],
  'Proposal apply failed.': [
    'It was approved but could not be carried out. Open Pelago to see why.',
    '已经批准，但没有执行成功。请打开 Pelago 查看原因。',
    '已經核准，但沒有執行成功。請開啟 Pelago 查看原因。'
  ]
}
const CHAT_NOT_RUNNING: Words = [
  'This chat is not running. Open it in Pelago on your computer and try again.',
  '这个聊天现在没有在运行。请在电脑上的 Pelago 里打开它，再试一次。',
  '這個聊天現在沒有在執行。請在電腦上的 Pelago 裡開啟它，再試一次。'
]

function appName(channel: string, locale: ImBridgeLocale): string {
  return Object.hasOwn(APPS, channel) ? pick(APPS[channel]!, locale) : channel
}

function answer(label: string, locale: ImBridgeLocale): string {
  return Object.hasOwn(ANSWERS, label) ? pick(ANSWERS[label]!, locale) : label
}

/** What a notice says to its reader; a sentence nobody wrote words for stays as it is. */
export function approvalNoticeInWords(notice: string, locale: ImBridgeLocale = 'en'): string {
  if (Object.hasOwn(SENTENCES, notice)) {
    return pick(SENTENCES[notice]!, locale)
  }
  if (/^(?:Already resolved|Resolved)(?: in Pelago Desktop)?\.$/.test(notice)) {
    return imCopy(locale).bannerResolvedDesktop
  }
  if (/already resolved or expired|no longer pending|^Resolved or expired/.test(notice)) {
    return imCopy(locale).bannerExpired
  }
  if (/^Session (?:host )?is (?:not|no longer) active\.$/.test(notice)) {
    return pick(CHAT_NOT_RUNNING, locale)
  }
  const answeredHere = /^(.+) via (feishu|telegram)\.$/.exec(notice)
  if (answeredHere) {
    const [what, app] = [answer(answeredHere[1]!, locale), appName(answeredHere[2]!, locale)]
    return locale === 'en' ? `${what} in ${app}.` : `${what}\uff08${app}\uff09`
  }
  const answeredWithNote = /^(Approved|Rejected) \((.*)\)\.$/.exec(notice)
  if (answeredWithNote) {
    const what = answer(answeredWithNote[1]!, locale)
    const note = answeredWithNote[2] === 'Desktop/IM' ? '' : approvalNoteInWords(answeredWithNote[2]!, locale)
    return note === '' ? what : locale === 'en' ? `${what} (${note}).` : `${what}\uff08${note}\uff09`
  }
  return locale === 'en'
    ? notice
    : notice.replace(/([\u8fc7\u904e]) (feishu|telegram) /, (_, before: string, app: string) => `${before}${appName(app, locale)}`)
}

/** Pelago's own note on an answer from a phone; a person's note is theirs. */
function approvalNoteInWords(note: string, locale: ImBridgeLocale): string {
  const remote = /^Decided remotely via (feishu|telegram)$/.exec(note)
  return remote ? appName(remote[1]!, locale) : note
}

/** "Unauthorized action." stays: it is never shown, and the channels compare it. */
export function approvalOutcomeInWords(
  outcome: ImCallbackTapOutcome,
  locale: ImBridgeLocale | undefined
): ImCallbackTapOutcome {
  return { ...outcome, toastText: approvalNoticeInWords(outcome.toastText, locale) }
}
