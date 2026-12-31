// Shared labels and merged copy / read-aloud text builders for colleague-reply threads.
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { localizeDelegationNotesIn } from '@/components/pelago-org/pelago-delegation-localized-messages'
import type { ColleagueReplyBadgeKind } from '../../../../../../shared/ztc-bots/pelago-colleague-reply-parse'
import { withoutResultBlock } from '../../../../../../shared/ztc-events/ztc-result-block'
import { withoutNativeChatVisualDirectiveLines } from '../../../../../../shared/native-chat/visuals/native-chat-visual-directive'
import type { NativeChatColleagueThread } from '../../conversation/slots/native-chat-colleague-thread-types'
import { nativeChatAgentRowWords } from './native-chat-message-row-words'

export function colleagueQuoteBadgeLabel(
  badge: ColleagueReplyBadgeKind,
  t: Translate = translate
): string {
  switch (badge) {
    case 'reply':
      return t('pelago.colleagueReply.kind.reply', 'Reply')
    case 'help':
      return t('pelago.colleagueReply.kind.help', 'Needs help')
    case 'failed':
      return t('pelago.colleagueReply.kind.failed', 'Not completed')
    case 'corrected':
      return t('pelago.colleagueReply.kind.corrected', 'Correction')
  }
}

export function colleagueQuoteSpokenLabel(
  badge: ColleagueReplyBadgeKind,
  name: string,
  t: Translate = translate
): string {
  switch (badge) {
    case 'reply':
      return t('pelago.colleagueReply.spokenReply', 'Reply from {{name}}', { name })
    case 'help':
      return t('pelago.colleagueReply.spokenHelp', 'Help request from {{name}}', { name })
    case 'failed':
      return t('pelago.colleagueReply.spokenFailed', 'Unfinished update from {{name}}', { name })
    case 'corrected':
      return t('pelago.colleagueReply.spokenCorrected', 'Corrected report from {{name}}', { name })
  }
}

function cleanSection(text: string): string {
  return withoutNativeChatVisualDirectiveLines(withoutResultBlock(text)).trim()
}

function formatQuotedBlockForCopy(
  name: string,
  badge: ColleagueReplyBadgeKind,
  body: string,
  t: Translate
): string {
  const header = `${name} (${colleagueQuoteBadgeLabel(badge, t)}):`
  const localized = localizeDelegationNotesIn(t, body).trim()
  const lines = localized ? localized.split('\n').map((line) => `> ${line}`) : []
  return [`> ${header}`, ...lines].join('\n')
}

/** Whole-message clipboard text: initial words + colleague quote(s) + continuation words. */
export function formatColleagueMergedCopyText(
  initialWords: string,
  thread: NativeChatColleagueThread | undefined,
  t: Translate = translate
): string {
  if (!thread) {
    return initialWords
  }
  const parts: string[] = []
  const lead = cleanSection(initialWords)
  if (lead) {
    parts.push(lead)
  }
  for (const entry of thread.entries) {
    if (entry.kind === 'quote') {
      parts.push(
        formatQuotedBlockForCopy(
          entry.quote.colleagueName,
          entry.quote.badge,
          entry.quote.body,
          t
        )
      )
    } else if (entry.continuation.message) {
      const nextWords = cleanSection(nativeChatAgentRowWords(entry.continuation.message, t))
      if (nextWords) {
        parts.push(nextWords)
      }
    }
  }
  return parts.join('\n\n')
}

/** Whole-message natural speech text for Cloud TTS Read Aloud. */
export function formatColleagueMergedSpeechText(
  initialWords: string,
  thread: NativeChatColleagueThread | undefined,
  t: Translate = translate
): string {
  if (!thread) {
    return initialWords
  }
  const parts: string[] = []
  const lead = cleanSection(initialWords)
  if (lead) {
    parts.push(lead)
  }
  for (const entry of thread.entries) {
    if (entry.kind === 'quote') {
      const intro = colleagueQuoteSpokenLabel(entry.quote.badge, entry.quote.colleagueName, t)
      const localized = localizeDelegationNotesIn(t, entry.quote.body).trim()
      parts.push(localized ? `${intro}: ${localized}` : intro)
    } else if (entry.continuation.message) {
      const nextWords = cleanSection(nativeChatAgentRowWords(entry.continuation.message, t))
      if (nextWords) {
        parts.push(nextWords)
      }
    }
  }
  return parts.join('\n\n')
}
