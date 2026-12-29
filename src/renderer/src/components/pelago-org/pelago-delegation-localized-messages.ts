// Shows the notes Pelago writes about delegated work in the reader's language.
import type { Translate } from '@/i18n/use-translate'
import {
  PELAGO_SYSTEM_NOTE_KEY,
  PELAGO_SYSTEM_NOTE_WORDS,
  readPelagoSystemNote
} from '../../../../shared/ztc-bots/pelago-system-note'

export function formatLocalizedDelegationNote(
  t: Translate,
  message: string | null | undefined
): string {
  if (!message) {
    return ''
  }
  const note = readPelagoSystemNote(message)
  if (!note) {
    return message
  }
  const { reason } = note.params
  return t(`${PELAGO_SYSTEM_NOTE_KEY}.${note.id}`, PELAGO_SYSTEM_NOTE_WORDS[note.id][0], {
    ...note.params,
    ...(reason === undefined ? {} : { reason: formatLocalizedDelegationNote(t, reason) })
  })
}

/** A bold label before a note, as Home cards write it: "**Problem**: No progress for \u2026". */
const LABEL_RE = /^\*\*[^*\n]+\*\*(?:: |\uff1a)/

/** A report or a card: each paragraph that is one of Pelago's notes is translated, the rest stays as it is. */
export function localizeDelegationNotesIn(t: Translate, text: string): string {
  return text
    .split('\n\n')
    .map((part) => {
      const label = LABEL_RE.exec(part)?.[0] ?? ''
      return label + formatLocalizedDelegationNote(t, part.slice(label.length))
    })
    .join('\n\n')
}
