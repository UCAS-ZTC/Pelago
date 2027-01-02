// What an order says of its piece in words nobody can read two ways: "within 100 characters", "one page", "with formulas".
// Anything else stays unread: then the length or the pages are told as a fact, and nobody says whether they fit.
import { simplified } from './claims-words'

export type OrderWords = { title: string; body: string; acceptanceCriteria?: string | null }

export type LengthLimit = {
  atMost: number
  unit: 'characters' | 'words'
  /** The order says itself that the title counts. */
  withTitle: boolean
  /** As the order writes it. */
  words: string
}
export type PageLimit = { atMost: number; words: string }

const CHINESE_NUMBERS: Readonly<Record<string, number>> = {
  一百: 100, 两百: 200, 二百: 200, 三百: 300, 四百: 400, 五百: 500, 六百: 600, 八百: 800, 一千: 1_000, 两千: 2_000,
  一: 1, 单: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5
}
const numberOf = (words: string): number => CHINESE_NUMBERS[words] ?? Number(words.replace(/,/g, ''))

const AT_MOST = '不超过|不多于|不得超过|不能超过|不可超过|别超过|不要超过|最多|至多|控制在|限制在|限|(?<!不)少于|\\u2264|<=|within|at most|no more than|not more than|up to|under|a maximum of|maximum'
const OR_LESS = '以内|之内|以下|内(?!容|部)|or (?:less|fewer)|max(?:imum)?\\b'
const ABOUT = '左右|上下|以上|起|或更多'
const N = '(\\d{1,3}(?:,\\d{3})+|\\d{1,6}|[一两二三四五六八]百|[一两]千)'
const UNIT = '个?(字符?|characters?|chars|words?)(?!符|数|体|号|段|典|幕)'
const LENGTH = new RegExp(`(?:(${AT_MOST})\\s*${N}[\\s-]*${UNIT}(?!\\s*(?:${ABOUT}))|${N}[\\s-]*${UNIT}\\s*(?:${OR_LESS}))`, 'gi')
const SMALL = '(\\d{1,3}|[一单两二三四五]|one|single|two|three)'
const ENGLISH: Readonly<Record<string, number>> = { one: 1, single: 1, two: 2, three: 3 }
const PAGES = new RegExp(
  `(?<![第每各下上前另后同翻首这那哪几分\\d.\\-~到至])(?:(${AT_MOST})\\s*)?${SMALL}[\\s-]*(?:个)?(?:页(?!码|眉|脚|边|数|面|半)|张\\s*A4|pages?\\b|slides?\\b)(\\s*纸)?\\s*(${OR_LESS})?`,
  'gi'
)
/** A limit for a part of the piece, for each of many, or for what the employee tells its manager. */
const FOR_A_PART = new RegExp(
  '每|各[条段项组]|标题[：:（(]|(?<!含|括|连|同|上|加)标题(?:要|应|需)?\\s*@|题目|摘要|简介|导语|开头|结尾|开场|页眉|备注|回报|汇报|报告里|回复|封面|目录|附件|附录|口号|昵称|主题词|单元格|\\b(?:each|per|every|title|headline|summary|abstract|caption|reply|cover|appendix|bullet|paragraph)\\b',
  'i'
)
/** What may stand around a limit without saying whose it is. */
const SAYS_NOT_WHOSE = new RegExp(
  '正文|全文|全篇|通篇|篇幅|总?字数|页数|总长|长度|严格|控制|限制|要求|务必|必须|仍然?|确认|保持|排版后?|实际|正好|只有|就|共|总|计|在|为|是|要|含|包括|不|标点|符号|空格|标题|数字|格式|输出|文档|文件|成品|纸|的|和|与|也|都|以|请|把|压到|之|内|文字|一份|一则|一条|一篇|也算|形成|做成|写成|制成|交付|word|excel|docx?|xlsx?|pdf|ppt',
  'gi'
)

const sentencesOf = (text: string): string[] => text.split(/\n|[\u3002\uff1b;]|\.(?=\s|$)/).filter((part) => part.trim())

type Found<Limit> = {
  limit: Limit
  /** With the heading it stands under. */
  sentence: string
  /** The limit as it is written there. */
  words: string
  /** It can only mean the piece as a whole. */
  isWhole: boolean
  /** The other headings of the order: what they name is another piece. */
  besides: readonly string[]
}

/** The piece of the sentence between two commas that holds the place; a colon or bracket belongs to what stands before.
 *  A sign stands for the limit itself. */
function clauseAt(sentence: string, at: number, end: number): string {
  const before = sentence.slice(0, at).split(/[\uff0c,\u3001]/).at(-1) ?? ''
  const after = sentence.slice(end).split(/[\uff0c,\u3001]/, 1)[0] ?? ''
  return `${before}@${after}`
}

/** How many words are left once the limit and all that says not whose it is are gone. */
const wordsLeft = (sentence: string): number =>
  sentence.replace(LENGTH, '').replace(PAGES, '').replace(SAYS_NOT_WHOSE, '').match(/\p{Script=Han}|[a-z]{3,}/giu)?.length ?? 0
const saysNotWhose = (sentence: string): boolean => wordsLeft(sentence) <= 2

const IS_HEADING = new RegExp('^\\s*(?:\\d+[.)、]|#{1,6}\\s|[一二三四五六七八九十]+、|[（(]\\d+[）)])|[：:]\\s*$')
const IS_POINT = /^\s*[-*\u2022\u00b7]/

function limitsIn<Limit>(
  text: string,
  isTitle: boolean,
  pattern: RegExp,
  read: (match: RegExpExecArray, sentence: string) => Limit | null
): Found<Limit>[] {
  const found: Found<Limit>[] = []
  const lines = simplified(text).split('\n')
  const headings = lines.filter((line) => IS_HEADING.test(line) && !IS_POINT.test(line) && !saysNotWhose(line))
  // "1. Script ... 2. Notice - length: within 100": the second point is not about the script.
  let heading = ''
  for (const line of lines) {
    if (headings.includes(line)) {
      heading = line
    }
    for (const sentence of sentencesOf(line)) {
      for (const match of sentence.matchAll(pattern)) {
        const limit = FOR_A_PART.test(clauseAt(sentence, match.index, match.index + match[0].length)) ? null : read(match, sentence)
        const under = heading !== line && IS_POINT.test(line) ? heading : ''
        if (limit) {
          found.push({
            limit,
            words: match[0],
            sentence: under ? `${under}\n${sentence}` : sentence,
            isWhole: isTitle || (under === '' && saysNotWhose(sentence)),
            besides: under ? headings.filter((other) => other !== under) : []
          })
        }
      }
    }
  }
  return found
}

const TITLE_COUNTS = new RegExp('(?:含|包括|连同?|算上|加上?)标题|标题(?:也|都)?(?:算|计)(?:入|在|进)?', 'i')
const TITLE_DOES_NOT = new RegExp('(?:不含|不包括|不算|不计|除)标题|标题(?:不|除外)', 'i')

function readLength(match: RegExpExecArray, sentence: string): LengthLimit | null {
  const atMost = numberOf(match[2] ?? match[4] ?? '')
  const unit = (match[3] ?? match[5] ?? '').toLowerCase().startsWith('word') ? 'words' : 'characters'
  return atMost >= 5
    ? { atMost, unit, withTitle: TITLE_COUNTS.test(sentence) && !TITLE_DOES_NOT.test(sentence), words: match[0].trim() }
    : null
}

function readPages(match: RegExpExecArray): PageLimit | null {
  const said = match[2]!.toLowerCase()
  const atMost = ENGLISH[said] ?? numberOf(said)
  // "One page" is a limit by itself; "ten slides" may be a wish for ten.
  return atMost >= 1 && (atMost === 1 || match[1] || match[4]) ? { atMost, words: match[0].trim() } : null
}

const partsOf = ({ title, body, acceptanceCriteria }: OrderWords): { text: string; isTitle: boolean }[] => [
  { text: title, isTitle: true },
  { text: acceptanceCriteria ?? '', isTitle: false },
  { text: body, isTitle: false }
]

/** Two characters in a row that the name of the file and the sentence share, other than those every name has. */
function namesFile(sentence: string, name: string, others: readonly string[]): boolean {
  const pairsOf = (text: string): Set<string> => {
    const chars = [...simplified(text)]
    return new Set(chars.flatMap((char, index) => (/\p{Script=Han}/u.test(char) && /\p{Script=Han}/u.test(chars[index + 1] ?? '') ? [char + chars[index + 1]] : [])))
  }
  const shared = pairsOf(others.join('\n'))
  const inSentence = pairsOf(sentence)
  return [...pairsOf(name.replace(/\.\w+$/, ''))].some((pair) => inSentence.has(pair) && !shared.has(pair))
}

/** The parts of a sentence that each speak of one thing: "the schedule (Word, one page), a notice within 100 characters". */
function phrasesOf(sentence: string): string[] {
  const phrases = ['']
  let depth = 0
  for (const char of sentence) {
    depth += /[(\uff08]/.test(char) ? 1 : /[)\uff09]/.test(char) ? -1 : 0
    if (depth <= 0 && /[\uff0c,\u3001\uff1b;\uff1a:\n]/.test(char)) {
      phrases.push('')
    } else {
      phrases[phrases.length - 1] += char
    }
  }
  return phrases
}

/** Whether the limit is for this file: the phrase that holds it names the file, or the nearest one before it that names
 *  anything does. */
function isMeantFor(found: Pick<Found<unknown>, 'sentence' | 'words'>, name: string, others: readonly string[]): boolean {
  const phrases = phrasesOf(found.sentence)
  for (let index = phrases.findIndex((phrase) => phrase.includes(found.words)); index >= 0; index -= 1) {
    if (wordsLeft(phrases[index]!) > 0) {
      return namesFile(phrases[index]!, name, others)
    }
  }
  return false
}

/** The one limit the order sets for this file, null when there is none or more than one reading. `names` are all files of
 *  this kind that were handed in, each with the title it bears. */
function limitFor<Limit extends { atMost: number }>(
  found: readonly Found<Limit>[],
  name: string,
  names: readonly string[]
): Limit | null {
  const others = names.filter((other) => other !== name)
  const meant = found.filter(
    (one) => (one.isWhole && others.length === 0) || isMeantFor(one, name, [...others, ...one.besides])
  )
  return meant.length > 0 && meant.every(({ limit }) => limit.atMost === meant[0]!.limit.atMost)
    ? (meant.find(({ limit }) => 'withTitle' in limit && limit.withTitle) ?? meant[0]!).limit
    : null
}

export const lengthLimitFor = (order: OrderWords, name: string, names: readonly string[]): LengthLimit | null =>
  limitFor(partsOf(order).flatMap(({ text, isTitle }) => limitsIn(text, isTitle, LENGTH, readLength)), name, names)

export const pageLimitFor = (order: OrderWords, name: string, names: readonly string[]): PageLimit | null =>
  limitFor(partsOf(order).flatMap(({ text, isTitle }) => limitsIn(text, isTitle, PAGES, readPages)), name, names)

/** A criterion that asks for nothing but a length, so that the count answers it. */
export function onlyLengthLimit(criterion: string): LengthLimit | null {
  const [one, ...more] = limitsIn(criterion, false, LENGTH, readLength)
  return one && more.length === 0 && one.isWhole ? one.limit : null
}

const WITH_FORMULAS = new RegExp(
  '(?<!不|别|无需|不必|不要)(?:用|使用|写成|带|含|都是|均为|保留)(?:\\s*Excel\\s*|\\s*SUM\\s*|必须)?(?:的)?公式|公式(?:计算|联动|自动)|\\b(?:use|using|with|as|by) (?:\\w+ )?formulas?\\b',
  'i'
)
const NO_FORMULAS = new RegExp('(?:不|别|无需|不必|不要)(?:要|能|必)?(?:用|使用|写|带|含)?\\s*公式|\\bno formulas?\\b|\\bwithout formulas?\\b', 'i')

/** The sentence in which the order asks for formulas in the table. */
export function formulasAskedFor({ title, body, acceptanceCriteria }: OrderWords): string | null {
  const text = simplified([title, body, acceptanceCriteria ?? ''].join('\n'))
  return NO_FORMULAS.test(text) ? null : (WITH_FORMULAS.exec(text)?.[0] ?? null)
}

/** The order wants the count in the file itself: then it is no note of the maker. */
export const wantsCountInFile = ({ title, body, acceptanceCriteria }: OrderWords): boolean =>
  new RegExp('(?:文末|末尾|文尾|文件里|文件中|文内|文后|稿末)[^。\\n]{0,12}(?:字数|说明)|(?:字数|说明)[^。\\n]{0,8}(?:写|标|注|附|放)在(?:文末|末尾|文件|文后|稿)').test(
    simplified([title, body, acceptanceCriteria ?? ''].join('\n'))
  )

/** What the order speaks of at all; facts about anything else would only be read for nothing. */
export type OrderAsksFor = { length: boolean; formulas: boolean }

export function orderAsksFor({ title, body, acceptanceCriteria }: OrderWords): OrderAsksFor {
  const text = simplified([title, body, acceptanceCriteria ?? ''].join('\n'))
  return {
    length: new RegExp('字数|\\d\\s*个?字|百字|千字|篇幅|\\b(?:words|characters|word count|length)\\b', 'i').test(text),
    formulas: new RegExp('公式|\\bformulas?\\b', 'i').test(text)
  }
}
