// Why something failed, as its owner reads it: known reasons in their language, and for one written for machines a
// plain sentence, with the original kept for the details.
import { getIntlLocale } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { formatPelagoUiError } from '@/lib/pelago-user-error'
import { formatLocalizedDelegationNote } from './pelago-delegation-localized-messages'

export type PlainFailureReason = {
  text: string
  /** What was recorded, when `text` only says that there is more. */
  original: string | null
}

const HAN_RE = /\p{Script=Han}/u

export function plainFailureReason(t: Translate, recorded: string): PlainFailureReason {
  const note = formatLocalizedDelegationNote(t, recorded)
  if (note !== recorded || !getIntlLocale().startsWith('zh') || HAN_RE.test(recorded)) {
    return { text: note, original: null }
  }
  const known = formatPelagoUiError(recorded, t)
  return {
    text: HAN_RE.test(known)
      ? known
      : t('pelago.errors.seeDetails', 'It failed. The details hold the original message.'),
    original: recorded
  }
}
