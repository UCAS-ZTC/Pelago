// What a MEMORY.md is about: the subjects of its notes, taken from the notes themselves. A subject says whom to ask; what
// stands in the note is read with a search. People write these files as they like: with headings, as dated lines, as
// prose or as tables, in Chinese, English or both.
import { containsCjk, segmentCjkRun } from '../text/cjk-tokenizer'

/** Far beyond what a department notes down. Past it the notes under a heading are named by the heading alone, and of
 *  the others the newest stay; `left` says how many are not named. */
const MAX_SUBJECTS = 60
const MAX_LATIN = 72
const MAX_CJK = 28

const HEADING = /^(#{1,6})\s+(.*?)\s*#*$/
const BULLET = /^(?:[-*+]|\d{1,3}[.)\u3001])\s+/
const TASK_BOX = /^\[[ xX]\]\s*/
const DATE =
  /^[[(\uff08\u3010]?(?:\d{4}\s?[-/.\u5e74]\s?\d{1,2}\s?[-/.\u6708]\s?\d{1,2}\s?\u65e5?|\d{1,2}[-/]\d{1,2})[\])\uff09\u3011]?(?:\s+\d{1,2}:\d{2})?[:\uff1a,\uff0c\s-]*/
const FENCE = /^(?:`{3,}|~{3,})/
const TABLE_RULE = /^\|?[\s:|-]+\|?$/
const LABEL_END = /[:\uff1a]/
const CLAUSE_END = /[,;!?|\uff0c\u3002\uff1b\uff01\uff1f\u2026\u201c\u201d"\u300c\u300d\u3001\n]|\.(?=\s|$)|[(\uff08]/
const TRAILING = /[\s\u7684\u91cc:\uff1a-]+$/
const PIECES = /[\u3400-\u9fff]+|[^\s\u3400-\u9fff]+|\s+/g

/** Labels that say nothing about the subject: what stands behind them does. */
const EMPTY_LABELS = new Set(['注意', '重要', '备注', '提醒', '说明', '记录', 'note', 'notes', 'important', 'todo', 'nb'])

/** In Chinese the subject comes first and then what is said about it. From one of these on, it is what is said. */
const SAYS_ABOUT = new Set([
  '是', '为', '在', '放', '放在', '存放', '存放在', '位于', '写', '写成', '写作', '用', '使用', '采用', '只', '只能', '只有',
  '只用', '一律', '统一', '都', '必须', '要', '需', '需要', '须', '应', '应该', '应当', '不', '不能', '不要', '不用', '不得',
  '由', '归', '按', '按照', '从', '到', '已', '已经', '有', '共', '共有', '含', '包含', '包括', '改', '改为', '改成', '每',
  '每天', '每周', '每月', '上午', '下午', '晚上', '目前', '现在', '暂时'
])
const WEEKDAY = /^(?:\u5468|\u661f\u671f|\u793c\u62dc)[\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u65e5\u5929\u672b]?$/
const LATIN_SAYS_ABOUT =
  /^(?:is|are|was|were|has|have|had|must|should|shall|can|cannot|may|will|uses?|goes|go|gets?|costs?|stands?|needs?|stays?|takes?|runs?)$/i

const lengthLimit = (text: string): number => (containsCjk(text) ? MAX_CJK : MAX_LATIN)

function shortened(text: string): string {
  const chars = [...text]
  const limit = lengthLimit(text)
  return chars.length > limit ? `${chars.slice(0, limit).join('').trimEnd()}\u2026` : text
}

const plain = (line: string): string =>
  line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*`_~]+/g, '')
    .trim()

/** Enough of a name to stop there. */
const isNamed = (text: string): boolean =>
  (text.match(/[\u3400-\u9fff]/g)?.length ?? 0) >= 2 || /[A-Za-z]{3}/.test(text)

/** The clause up to where something begins to be said about its subject. */
function beforeWhatIsSaid(clause: string): string {
  let out = ''
  for (const piece of clause.match(PIECES) ?? []) {
    const words = containsCjk(piece) ? segmentCjkRun(piece) : [piece]
    for (const [index, word] of words.entries()) {
      const isBelonging = words[index + 1] === '的'
      const isAbout =
        SAYS_ABOUT.has(word) || /^\u53ea./.test(word) || WEEKDAY.test(word) || LATIN_SAYS_ABOUT.test(word) || /^[$\u00a5\uffe5]?\d/.test(word)
      if (isAbout && !isBelonging && isNamed(out)) {
        return out
      }
      out += word
    }
  }
  return out
}

function subjectOf(note: string): string | null {
  const text = plain(note.replace(BULLET, '').replace(TASK_BOX, '')).replace(DATE, '')
  const label = text.split(LABEL_END, 1)[0]!.trim()
  if (label.length < text.length) {
    if (EMPTY_LABELS.has(label.toLowerCase())) {
      return subjectOf(text.slice(text.search(LABEL_END) + 1))
    }
    if (isNamed(label) && label.search(CLAUSE_END) === -1 && [...label].length <= lengthLimit(label)) {
      return label
    }
  }
  const clause = text.split(CLAUSE_END).find((part) => isNamed(part))
  if (!clause) {
    return null
  }
  return shortened(beforeWhatIsSaid(clause.trim()).replace(TRAILING, '').trim()) || null
}

type Part = { heading: string | null; subjects: string[] }

function partsOf(text: string): Part[] {
  const parts: Part[] = [{ heading: null, subjects: [] }]
  let isFenced = false
  let isNewBlock = true
  let isInTable = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (FENCE.test(line)) {
      isFenced = !isFenced
      continue
    }
    if (isFenced || line.startsWith('<!--')) {
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      parts.push({ heading: shortened(plain(heading[2]!)) || null, subjects: [] })
      isNewBlock = true
      continue
    }
    const { subjects } = parts.at(-1)!
    if (line.startsWith('|')) {
      // A table: its head names what it lists.
      if (!isInTable && !TABLE_RULE.test(line)) {
        subjects.push(shortened(plain(line).split('|').map((cell) => cell.trim()).filter(Boolean).join(' / ')))
      }
      isInTable = true
      continue
    }
    isInTable = false
    // Lines set in below a note, and the further lines of a paragraph, belong to what stands above them.
    if (line && /^\S/.test(raw) && (isNewBlock || BULLET.test(line) || DATE.test(line))) {
      const subject = subjectOf(line)
      if (subject) {
        subjects.push(subject)
      }
    }
    isNewBlock = line === ''
  }
  return parts
}

const unique = (names: readonly string[]): string[] => [...new Set(names)]

export type MemorySubjects = { subjects: string[]; /** Notes that are not named. */ left: number }

/** The subjects in the order of the file. `title` is the file's own heading, which names nothing. */
export function memorySubjects(text: string): MemorySubjects {
  const parts = partsOf(text)
  const hasOwnTitle = parts.length > 1 && /^#\s/.test(text.trimStart()) && parts.slice(1).some((part) => part.subjects.length > 0)
  const named = parts.map((part, index) => ({
    ...part,
    heading: hasOwnTitle && index === 1 ? null : part.heading
  }))
  const all = unique(named.flatMap(({ heading, subjects }) => [...(heading ? [heading] : []), ...subjects]))
  if (all.length <= MAX_SUBJECTS) {
    return { subjects: all, left: 0 }
  }
  const headings = unique(named.flatMap(({ heading }) => (heading ? [heading] : [])))
  const loose = unique(named.flatMap(({ heading, subjects }) => (heading ? [] : subjects)))
  const shownHeadings = headings.slice(0, MAX_SUBJECTS)
  const room = Math.max(0, MAX_SUBJECTS - shownHeadings.length)
  const newest = room > 0 ? loose.slice(-room) : []
  return {
    subjects: [...shownHeadings, ...newest],
    left: headings.length - shownHeadings.length + loose.length - newest.length
  }
}
