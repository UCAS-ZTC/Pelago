// How long a text is, counted one way for everybody: what the employee reads when it writes the file is what its
// manager reads when the file is handed in. Managers sent back five notices that were "within 100 characters" for one of
// them and not for the other: with the title or without, with punctuation or without.
import { countWordsInText } from '../pelago-grounding/pelago-docx-layout'

export type TextMeasure = {
  /** Every character of the text that can be seen, punctuation too: no spaces, no Markdown signs, not the title. */
  characters: number
  /** How many of them are Chinese. */
  han: number
  /** As Word counts: each Chinese character, each number or English word. */
  words: number
  /** The line the text stands under; null when it has none. */
  title: string | null
  titleCharacters: number
}

const HEADING = /^\s*#{1,6}[ \t]+/
const LINE_MARK = /^\s*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+)/
const IS_LINE = /^\s*(?:[-*_=][ \t]*){3,}$/
const IS_TABLE_LINE = /^[\s|:-]+$/
const BOLD = /\*\*|__|`/g
const WHOLE_BOLD = /^\s*(?:\*\*[^*]+\*\*|\u3010[^\u3011]+\u3011)\s*$/
/** "[Notice] The reading day ...": the title stands in front of the first sentence. */
const TITLE_IN_LINE = /^\s*(\u3010[^\u3011]{4,40}\u3011)(?=\s*\S)/
/** A line that says something is no title. */
const SAYS_SOMETHING = /[\u3002\uff01!\uff1f?\uff1b;\uff0c,\uff1a:]|\.(?:\s|$)|\d{4}|^\s*(?:[-*+]|\d+[.)\u3001])/
const LONGEST_TITLE = 30
const LONGEST_TITLE_WORDS = 12

const seen = (line: string): string =>
  IS_LINE.test(line) || (IS_TABLE_LINE.test(line) && line.includes('---'))
    ? ''
    : line.replace(LINE_MARK, '').replace(BOLD, '').replace(/(?:^|\s)\|(?=\s|$)/g, ' ')

const countOf = (text: string): number => [...text].filter((char) => char.trim()).length

/** Its letters and numbers alone. */
const bare = (line: string): string => line.replace(/[^\p{L}\p{N}]/gu, '')

function looksLikeTitle(line: string, next: string | undefined): boolean {
  if (HEADING.test(line) || WHOLE_BOLD.test(line)) {
    return true
  }
  const words = seen(line).trim()
  if (SAYS_SOMETHING.test(words)) {
    return false
  }
  return /\p{Script=Han}/u.test(words)
    ? countOf(words) <= LONGEST_TITLE
    : next?.trim() === '' && words.split(/\s+/).length <= LONGEST_TITLE_WORDS
}

/** The lines of the title and where the text itself begins. */
function splitTitle(text: string): { title: string | null; body: string } {
  const lines = text.split(/\r?\n/)
  const first = lines.findIndex((line) => seen(line).trim() !== '')
  if (first === -1) {
    return { title: null, body: '' }
  }
  const inLine = TITLE_IN_LINE.exec(lines[first]!)
  if (inLine) {
    return { title: inLine[1]!, body: [lines[first]!.slice(inLine[0].length), ...lines.slice(first + 1)].join('\n') }
  }
  let end = first
  if (looksLikeTitle(lines[first]!, lines[first + 1])) {
    end = first + 1
    const second = lines.findIndex((line, index) => index >= end && seen(line).trim() !== '')
    // The name of the file as heading, and below it the title of the piece; or the same title once more.
    if (second !== -1 && ((HEADING.test(lines[first]!) && WHOLE_BOLD.test(lines[second]!)) || bare(lines[second]!) === bare(lines[first]!))) {
      end = second + 1
    }
  }
  const body = lines.slice(end).join('\n')
  return end > first && body.split('\n').some((line) => seen(line).trim() !== '')
    ? { title: lines.slice(first, end).map((line) => seen(line).trim()).filter(Boolean).join(' '), body }
    : { title: null, body: text }
}

export function measureText(text: string): TextMeasure {
  const { title, body } = splitTitle(text)
  const words = body.split(/\r?\n/).map(seen).join('\n')
  const { cjk, latin } = countWordsInText(words)
  return {
    characters: countOf(words),
    han: words.match(/\p{Script=Han}/gu)?.length ?? 0,
    words: cjk + latin,
    title,
    titleCharacters: title === null ? 0 : countOf(title)
  }
}

/** The count in words, the same wherever it is said. */
export function textLengthWords({ characters, han, title, titleCharacters }: TextMeasure): string {
  const chinese = han > 0 ? `, ${han} of them Chinese` : ''
  return title === null
    ? `${characters} characters with punctuation, without spaces${chinese}`
    : `${characters} characters with punctuation, without spaces and without the title${chinese}; with the title ${characters + titleCharacters}`
}

/** Models often need the length of a text; without it they count with a shell command, which asks the owner. */
export function describeTextLength(text: string): string {
  return `counted exactly, no need to recount: ${textLengthWords(measureText(text))}`
}
