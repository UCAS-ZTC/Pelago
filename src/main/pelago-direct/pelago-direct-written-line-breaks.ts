// A model now and then writes its line breaks as the two signs `\n`, and the owner then reads them in the card.

/** The long texts of the collaboration tools and of the Word tool. */
const TEXT_FIELDS = ['markdown', 'body', 'summary', 'text', 'acceptance_criteria', 'feedback', 'reason'] as const
/** Two in a row, or one in front of a list, a heading or a table: no folder is written like that. */
const WRITTEN_BREAKS_RE = /(?:\\r)?\\n(?:(?:\\r)?\\n)+|(?:\\r)?\\n(?=(?:[-*>|] |#{1,6} |\d{1,2}[.)] |\|))/g
/** Behind the end of a sentence, never behind a letter: `D:\new` stays as it is. */
const BREAK_AFTER_SENTENCE_RE = /(?<=[.!?:;)\]*|\u3002\uff01\uff1f\uff1a\uff1b\uff09])(?:\\r)?\\n(?=[^\w\\])/g

/** The text with real line breaks, when it has none of its own and shows them as signs. */
export function withRealLineBreaks(text: string): string {
  if (text.includes('\n') || !text.includes('\\n')) {
    return text
  }
  const broken = text.replace(WRITTEN_BREAKS_RE, (signs) => '\n'.repeat(signs.split('\\n').length - 1))
  return broken === text ? text : broken.replace(BREAK_AFTER_SENTENCE_RE, '\n')
}

export function withRealLineBreaksIn(args: Record<string, unknown>): Record<string, unknown> {
  const changed = TEXT_FIELDS.flatMap((field) => {
    const value = args[field]
    const fixed = typeof value === 'string' ? withRealLineBreaks(value) : value
    return fixed === value ? [] : [[field, fixed] as const]
  })
  return changed.length === 0 ? args : { ...args, ...Object.fromEntries(changed) }
}
