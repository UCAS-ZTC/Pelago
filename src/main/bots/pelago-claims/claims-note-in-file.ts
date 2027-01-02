// What the maker of a piece wrote to its manager and left in the file: "Word count: body 89, title 4", "The following is no
// part of the text". A notice was right, and the owner could not use the file, because such words stood under it. Only
// what is plain counts: words that say themselves that they are no part of the piece, or that state its own length.
import { measureText } from '../../pelago-direct/pelago-direct-text-length'

export type PieceOfFile = {
  /** The text without the note. */
  piece: string
  /** How the note begins; null when there is none. */
  note: string | null
}

const DIVIDER = /^\s*(?:-{3,}|\*{3,}|_{3,}|={3,})\s*$/
const NO_PART_OF_IT = new RegExp(
  '(?:不属于|不计入|不算|不是|非)(?:通知|本文)?(?:正文|成品|文稿)|以下(?:内容)?(?:为|是)说明(?![^\\s，,：:。）)])|(?:正文|字数)不含本|\\bnot (?:a )?part of the (?:text|notice|piece|document|article)\\b',
  'i'
)
/** Such a line speaks of the length of the text it stands under. */
const SPEAKS_OF_LENGTH = new RegExp('字数|正文|全文|全篇|标点|\\b(?:word|character) count\\b|\\bcharacters\\b', 'i')
/** "89 characters", "word count: 90"; not "within 100 characters", which is a rule and no count. */
const COUNTS = new RegExp(
  '(\\d{1,6})\\s*个?(?:字符?|characters?|words?)(?!\\s*(?:以内|之内|以下|以上|左右|内|起|/))|(?:字数|(?:word|character) count)[^\\d\\n]{0,12}(\\d{1,6})(?!\\d)(?!\\s*个?(?:字符?)?\\s*(?:以内|之内|以下|以上|左右|内|[-~]))',
  'gi'
)
const SHOWN = 40

/** Whether `words` state how long `piece` is: a number that is not far from its real length. */
function statesLengthOf(words: string, piece: string): boolean {
  if (!SPEAKS_OF_LENGTH.test(words)) {
    return false
  }
  const { characters, titleCharacters, words: asWordCounts } = measureText(piece)
  const real = [characters, characters + titleCharacters, piece.replace(/\n/g, '').length, asWordCounts]
  return [...words.matchAll(COUNTS)].some((found) => {
    const said = Number(found[1] ?? found[2])
    return said >= 10 && real.some((length) => Math.abs(said - length) <= Math.max(3, length * 0.1))
  })
}

const firstWords = (lines: readonly string[]): string => {
  const line = lines.find((entry) => entry.trim() !== '' && !DIVIDER.test(entry))?.replace(/^[\s#>*-]+/, '').trim() ?? ''
  return line.length > SHOWN ? `${line.slice(0, SHOWN)}\u2026` : line
}

/** Looks for a note at the end of the text, and in brackets in its title. */
export function pieceOfFile(text: string): PieceOfFile {
  const lines = text.split(/\r?\n/)
  const starts = lines.flatMap((line, index) =>
    index > 0 && (DIVIDER.test(line) || NO_PART_OF_IT.test(line) || (SPEAKS_OF_LENGTH.test(line) && /^[\s#>*([\uff08\u3010-]*(?:\p{Script=Han}{0,2}\u5b57\u6570|word count|character count)/iu.test(line)))
      ? [index]
      : []
  )
  for (const start of starts) {
    const piece = lines.slice(0, start).join('\n')
    const tail = lines.slice(DIVIDER.test(lines[start]!) ? start + 1 : start)
    const head = tail.filter((line) => line.trim() !== '').slice(0, 2).join('\n')
    const words = tail.join('\n')
    // A note is shorter than a second part of the piece would be, or says itself what it is.
    if (piece.trim() && (NO_PART_OF_IT.test(head) || (statesLengthOf(words, piece) && !tail.some((line) => DIVIDER.test(line))))) {
      return { piece, note: firstWords(tail) }
    }
  }
  const top = lines.findIndex((line) => line.trim() !== '')
  const inTitle = top === -1 ? null : /[(\uff08]([^()\uff08\uff09]{3,40})[)\uff09]\s*$/.exec(lines[top]!)
  const rest = lines.slice(top + 1).join('\n')
  if (inTitle && rest.trim() && (NO_PART_OF_IT.test(inTitle[1]!) || statesLengthOf(inTitle[1]!.replace(/(\d)\s*\u5b57$/, '$1 \u5b57, \u5168\u6587'), rest))) {
    return { piece: [...lines.slice(0, top), lines[top]!.slice(0, inTitle.index), ...lines.slice(top + 1)].join('\n'), note: inTitle[1]! }
  }
  return { piece: text, note: null }
}
