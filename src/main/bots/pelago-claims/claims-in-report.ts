// What a report says was done: which files it names as made, changed or handed over, and whether it speaks of work
// that needs a tool. It reads part by part of each sentence; a part that denies, plans, asks or only quotes says nothing.
import {
  ATTACHED,
  CHANGED,
  DENIED,
  DESCRIBES_RUNS,
  ELSEWHERE,
  GONE,
  has,
  IS_DONE,
  MADE,
  NOT_YET,
  OPEN,
  RENAME_OPENS,
  RENAME_TO,
  RENAMED,
  simplified,
  SOURCE,
  withoutHarmless,
  workClaimIn,
  type WorkClaim
} from './claims-words'

export type FileClaimKind = 'made' | 'changed' | 'attached'
export type FileClaim = {
  /** As the report writes it. */
  name: string
  kind: FileClaimKind
  /** The words before it too, for a name that may have spaces in it: "notes of 1 May.txt". */
  wide?: string
  /** It is said to lie in Pelago's own folder for finished work, which only an employee speaks of. */
  isHandedOver?: true
}
export type ReportClaims = {
  files: FileClaim[]
  /** With the part of the sentence that says it. */
  work: { what: WorkClaim; words: string }[]
}

const EXTENSIONS =
  'txt|md|csv|tsv|jsonl?|ya?ml|xml|html?|css|docx?|xlsx?|xlsm|pptx?|pdf|png|jpe?g|gif|svg|webp|bmp|zip|log|py|ps1|sh|bat|cmd|sql|db|sqlite|tsx?|jsx?|mjs|ics|eml|rtf|epub|mp3|mp4|wav|srt|ini|toml'
/** Names of things that only look like files. */
const NO_FILE =
  /^(?:node|vue|react|next|nuxt|three|express|d3|chart|angular|ember|backbone|socket|p5|moment|day|alpine|electron|deno|bun|discord|web)\.(?:js|ts)$/i
// "name-of-today's-date.docx" and the like stand for a name that is made later.
const PLACEHOLDER =
  /[*?<>{}|\u2026]|\.\.\.|x{2,}|y{4}|\bn\.\w+$|\u5f53\u5929|\u65e5\u671f|\u5e74\u6708\u65e5|\u6587\u6863\u540d|\u6587\u4ef6\u540d|\u6a94\u6848\u540d|\u6a94\u540d/i

const NAME_IN_MARKS = new RegExp(
  `[\`"'\\u201c\\u2018\\u300c\\u300e\\u300a\\u3010\\[]([^\`"'\\u201c\\u201d\\u2018\\u2019\\u300c\\u300d\\u300e\\u300f\\u300a\\u300b\\u3010\\u3011\\[\\]\\n]{1,300}?\\.(?:${EXTENSIONS}))[\`"'\\u201d\\u2019\\u300d\\u300f\\u300b\\u3011\\]]`,
  'gi'
)
const BARE_NAME = new RegExp(
  `(?:[A-Za-z]:[\\\\/])?[^\\s\`"'\\u201c\\u201d\\u2018\\u2019\\u300c-\\u3011\\[\\]()\\uff08\\uff09<>|*?\\uff1f!\\uff01,\\uff0c;\\uff1b:\\uff1a\\u3001\\u3002=]+\\.(?:${EXTENSIONS})(?![\\w.-]*\\w)`,
  'gi'
)

const WORDS_BEFORE = /[^\n`"'\u201c\u201d\u300c-\u3011()\uff08\uff09,\uff0c;\uff1b:\uff1a\u3001\u3002]*\s$/

type Mention = { name: string; start: number; end: number; wide?: string }

/** Every file name of `text`, longest reading first; no two overlap. */
function mentionsIn(text: string): Mention[] {
  const found: Mention[] = []
  const add = (name: string, start: number): void => {
    const end = start + name.length
    if (!found.some((known) => start < known.end && end > known.start)) {
      found.push({ name, start, end })
    }
  }
  for (const match of text.matchAll(NAME_IN_MARKS)) {
    const name = match[1]!
    // A command in marks names its file last: `python make.py`.
    const isCommand = /^[a-z][\w.-]*\s/i.test(name) && !/^[A-Za-z]:[\\/]/.test(name)
    const from = isCommand ? name.search(/\S+$/) : 0
    add(name.slice(from), match.index + 1 + from)
  }
  for (const match of text.matchAll(BARE_NAME)) {
    add(match[0], match.index)
    const added = found.find(({ start }) => start === match.index)
    const before = WORDS_BEFORE.exec(text.slice(Math.max(0, match.index - 120), match.index))?.[0]
    if (added && before?.trim()) {
      added.wide = before.trimStart() + match[0]
    }
  }
  return found.toSorted((a, b) => a.start - b.start)
}

const blank = (text: string): string => text.replace(/[^\n]/g, ' ')
const MARKED = new RegExp('`[^`\\n]*`|\\u201c[^\\u201d\\n]*\\u201d|\\u300c[^\\u300d\\n]*\\u300d|\\u300a[^\\u300b\\n]*\\u300b|"[^"\\n]*"', 'g')

/** Code, quotes and web addresses are not the report's own words. Lengths stay. */
function ownWords(report: string): string {
  return report
    .replace(/```[\s\S]*?(?:```|$)/g, blank)
    .replace(/^>.*$/gm, blank)
    .replace(/\]\(([^)\s]+)\)/g, (link) => blank(link))
    .replace(/\b(?:https?|wss?|ftp):\/\/[^\s)\]\uff0c\u3002\uff1b]+/gi, blank)
    .replace(/\*\*|__/g, '  ')
}

/** The text with a gap for each file name: "notice.docx" asks for no notice. */
export const withoutNames = (text: string): string =>
  mentionsIn(text).reduce((kept, { start, end }) => kept.slice(0, start) + ' '.repeat(end - start) + kept.slice(end), text)

type Part = { start: number; end: number; sentence: number }

/** Sentences and their parts. A dot ends one only before a space, so that `a.txt` stays whole. */
function partsOf(text: string): Part[] {
  const parts: Part[] = []
  let start = 0
  let sentence = 0
  const close = (end: number): void => {
    if (text.slice(start, end).trim()) {
      parts.push({ start, end, sentence })
    }
  }
  const stops = /\n|[\u3002\uff01!\uff1b;]|[?\uff1f]|\.(?=\s|$)|[\uff0c,]|(?:\s(?:and then|then|but|while)\s)/g
  for (const match of text.matchAll(stops)) {
    const mark = match[0]
    const keep = /[?\uff1f]/.test(mark) ? 1 : 0
    close(match.index + keep)
    start = match.index + mark.length
    if (mark === '\n' || !/^[\uff0c,\s]/.test(mark)) {
      sentence += 1
    }
  }
  close(text.length)
  return parts
}

type Word = { kind: 'made' | 'changed' | 'attached' | 'renamed' | 'gone' | 'source' | 'opens'; start: number; end: number }

function wordsIn(text: string): Word[] {
  const found: Word[] = []
  const collect = (pattern: RegExp, kind: Word['kind']): void => {
    for (const match of text.matchAll(pattern)) {
      found.push({ kind, start: match.index, end: match.index + match[0].length })
    }
  }
  collect(RENAMED, 'renamed')
  collect(RENAME_OPENS, 'opens')
  collect(MADE, 'made')
  collect(CHANGED, 'changed')
  collect(ATTACHED, 'attached')
  collect(GONE, 'gone')
  collect(SOURCE, 'source')
  // The longer word of two at one place is the one that is meant.
  return found
    .filter((word) => !found.some((other) => other !== word && other.start <= word.start && other.end >= word.end && other.end - other.start > word.end - word.start))
    .toSorted((a, b) => a.start - b.start)
}

const LEADING = /^(?:\u4e86|\u4e3a|\u5230|\u81f3|\u6210|\u8fdb|\u5728|\u7684|\u540d\u4e3a|\u6587\u4ef6|\u6863\u6848|\u4e00\u4efd|\u4e00\u4e2a|\u628a|\u5c06|\u548c|\u4e0e|\u53ca|\u5e76|\u6709|\u662f|[-\u2013\u2014\u00b7\u2022#]|\s)+/

/** Chinese runs words and names together: "已生成指南.md" names 指南.md. */
function splitRunOn(mention: Mention, plain: string): Mention {
  const token = plain.slice(mention.start, mention.end)
  if (/[\\/]/.test(token) || !/^[\u4e00-\u9fff]/.test(token)) {
    return mention
  }
  const dot = token.lastIndexOf('.')
  let cut = wordsIn(token).find(({ end }) => end < dot)?.end ?? 0
  for (let moved = true; moved; ) {
    const rest = token.slice(cut)
    const step = LEADING.exec(rest)?.[0].length ?? wordsIn(rest).find(({ start }) => start === 0)?.end ?? 0
    moved = step > 0 && cut + step < dot
    cut += moved ? step : 0
  }
  return cut > 0
    ? { ...mention, name: mention.name.slice(cut), start: mention.start + cut }
    : mention
}

const CALLED = /^(?:\u540d\u4e3a|\u53eb\u505a|named|called)$/i
const ONLY_BETWEEN = /^(?:\u4e86|\u4e00|\u65b0|\u7684|[\u4e2a\u4efd\u5f20\u5957]|\u6587\u4ef6|\u6587\u6863|\u8868\u683c|[a-z]+|\s)*$/i

/** "Made a file named a.xlsx": the name is introduced by "named", but what was done to it stands before that. */
function wordBefore(mention: Mention, words: readonly Word[], plain: string): Word | 'named' | undefined {
  const near = words.filter((word) => word.end <= mention.start)
  const last = near.at(-1)
  if (!last || !CALLED.test(plain.slice(last.start, last.end))) {
    return last
  }
  const verb = near.at(-2)
  return verb && ONLY_BETWEEN.test(plain.slice(verb.end, last.start)) ? verb : plain.slice(0, last.start).trim() ? last : 'named'
}

type Said = FileClaimKind | 'gone' | 'denied' | 'nothing'

/** What a part says of one file in it: the nearest word before it counts, else the nearest after it. */
function saidOf(mention: Mention, words: readonly Word[], plain: string, others: readonly Mention[]): Said | null {
  const before = wordBefore(mention, words, plain)
  const after = words.find((word) => word.start >= mention.end)
  const first = words.some((word) => word.kind === 'renamed' && word.start >= mention.end)
  if (first) {
    return 'gone'
  }
  // "An Excel file, named a.xlsx": the part before says what became of it.
  if (before === 'named') {
    return null
  }
  if (before?.kind === 'opens') {
    const between = plain.slice(before.end, mention.start)
    return others.some((other) => other.start >= before.end && other.end <= mention.start) && has(RENAME_TO, between)
      ? 'made'
      : 'gone'
  }
  const word = before ?? after
  if (!word) {
    return null
  }
  return word.kind === 'renamed' ? 'made' : word.kind === 'source' || word.kind === 'opens' ? 'nothing' : word.kind
}

/** Japanese and Korean share words with Chinese, but deny in their own way: nothing is read out of them. */
export const isReadable = (report: string): boolean => !/[\u3040-\u30ff\uac00-\ud7af]/.test(report)

/** "Shared deliverables folder", as employees call it, or its path. */
const HANDED_OVER = /\u5171\u4eab\u4ea4\u4ed8|\u4ea4\u4ed8(?:\u6587\u4ef6\u5939|\u8d44\u6599\u5939|\u76ee\u5f55)|deliverables?[\s\\/]|deliverable (?:folder|workspace)/i

const CONTRAST = /\u4f46|\u4e0d\u8fc7|\u7136\u800c|\u53ef\u60dc|\bbut\b|\bhowever\b|\balthough\b/i
const LIST_MARK = /^\s*(?:[-*\u2022\u00b7]|\d+[.)\u3001])\s*/

/** `isOrder`: the text is the task, whose "please make a.txt" asks for the file. */
export function claimsIn(report: string, isOrder = false): ReportClaims {
  if (!isReadable(report)) {
    return { files: [], work: [] }
  }
  const text = ownWords(report)
  const plain = simplified(text)
  const mentions = mentionsIn(text).map((mention) => splitRunOn(mention, plain))
  const masked = [...mentions].reduce(
    (kept, { start, end }) => kept.slice(0, start) + ' '.repeat(end - start) + kept.slice(end),
    plain.replace(MARKED, (quoted) => ' '.repeat(quoted.length))
  )
  const parts = partsOf(masked)
  const said = new Map<string, { name: string; wide?: string; isHandedOver?: true; all: Said[] }>()
  const note = ({ name, wide }: Mention, what: Said, isHandedOver: boolean): void => {
    const key = name.toLowerCase().split(/[\\/]/).at(-1)!
    const known = said.get(key) ?? { name, all: [] }
    known.wide ??= wide
    known.all.push(what)
    if (isHandedOver) {
      known.isHandedOver = true
    }
    said.set(key, known)
  }
  const work: ReportClaims['work'] = []
  const describesRuns = has(DESCRIBES_RUNS, masked)
  let notYet = -1
  let heading = ''
  /** What a heading or an earlier part of the same sentence said, for names that stand alone. */
  let carried: { said: Said | null; sentence: number; isHeading: boolean } = { said: null, sentence: -1, isHeading: false }

  for (const [index, part] of parts.entries()) {
    const words = withoutHarmless(masked.slice(part.start, part.end))
    if (!isOrder && has(NOT_YET, words)) {
      notYet = part.sentence
    }
    const isAhead = notYet === part.sentence
    const here = mentions.filter(({ start }) => start >= part.start && start < part.end)
    const next = parts[index + 1]
    const nextWords = next?.sentence === part.sentence ? masked.slice(next.start, next.end) : ''
    const isTakenBack = CONTRAST.test(nextWords) && has(DENIED, nextWords)
    const claim = isOrder || isAhead || isTakenBack ? null : workClaimIn(words)
    if (claim) {
      work.push({ what: claim, words: text.slice(part.start, part.end) })
    }
    const isSilent =
      has(DENIED, words) ||
      isAhead ||
      isTakenBack ||
      (!isOrder && (has(OPEN, words) || (describesRuns && !has(IS_DONE, words)))) ||
      has(ELSEWHERE, words)
    const local = wordsIn(words)
    const inPart = here.map((mention) => ({ ...mention, start: mention.start - part.start, end: mention.end - part.start }))
    const isHeading = /[:\uff1a]\s*$/.test(words)
    const whole = plain.slice(part.start, part.end)
    if (here.length === 0) {
      heading = isHeading || words.trim() ? whole : heading
      const last = local.at(-1)
      const keeps = carried.isHeading && !isHeading && words.trim() === ''
      if (!keeps) {
        carried = {
          said: isSilent || !last ? (isSilent ? 'nothing' : null) : last.kind === 'renamed' ? 'made' : last.kind === 'source' || last.kind === 'opens' ? 'nothing' : last.kind,
          sentence: part.sentence,
          isHeading
        }
      }
      continue
    }
    const isListed = LIST_MARK.test(text.slice(part.start, part.end)) || carried.isHeading
    for (const mention of inPart) {
      const direct = isSilent ? 'nothing' : saidOf(mention, local, words, inPart)
      const inherited = carried.sentence === part.sentence || (carried.isHeading && isListed) ? carried.said : null
      note(mention, has(DENIED, words) ? 'denied' : (direct ?? inherited ?? 'nothing'), HANDED_OVER.test(whole) || (carried.isHeading && HANDED_OVER.test(heading)))
    }
    if (local.length > 0 && !carried.isHeading) {
      const last = saidOf(inPart.at(-1)!, local, words, inPart)
      carried = { said: isSilent ? 'nothing' : last, sentence: part.sentence, isHeading: false }
    }
  }

  const files = [...said.values()].flatMap(({ name, wide, isHandedOver, all }): FileClaim[] => {
    const kind = all.findLast((what): what is FileClaimKind => what === 'made' || what === 'changed' || what === 'attached')
    return !kind || all.includes('gone') || all.includes('denied') || NO_FILE.test(name) || PLACEHOLDER.test(name) ? [] : [{ name: name.trim(), kind, ...(wide ? { wide } : {}), ...(isHandedOver ? { isHandedOver } : {}) }]
  })
  return { files, work }
}

/** The whole Chinese name that ends a run of words, as "x 1 月 10 日.txt"; null when it is not certain where it starts. */
export function nameIn(run: string): string | null {
  const plain = simplified(run)
  const cut = wordsIn(plain).findLast(({ end }) => end < plain.lastIndexOf('.'))?.end ?? 0
  const rest = run.slice(cut)
  const name = rest.slice(LEADING.exec(rest)?.[0].length ?? 0).trim()
  return /^[\u4e00-\u9fff]/.test(name) && name.length <= 60 ? name : null
}
