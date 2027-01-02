// "Sixty people now, in six groups": the owner changes a number, and a file that was made before still says forty. Here
// the changed number is read from the owner's words, and the old one from the files. It is told as a fact; an old number
// may be right where it stands.
import { simplified } from './claims-words'

export type ChangedNumber = {
  /** Money is left out: a total beside a new budget is no old number. */
  what: 'people' | 'groups'
  now: number
  /** When the owner names the old one too: "from 40 to 60". */
  was?: number
}

const CHANGES = new RegExp(
  '改[成为到]|改(?=\\s*\\d)|变(?:成|为|更为)|调整?[成为到]|换成|增加?到|加到|减少?到|缩减?到|放宽到|扩大?到|\\b(?:chang(?:e|ed) (?:it )?to|make (?:it|that)|is now|are now|now|instead|increased? to|reduced? to|raised? to)\\b',
  'i'
)
const N = '(\\d{1,6})'
/** How each is counted, and how a table or a form names it in front of the number. */
const COUNTED: Readonly<Record<ChangedNumber['what'], RegExp>> = {
  people: new RegExp(`${N}\\s*个?(?:人(?!次|民|工)|位(?!置|数)|名(?!额|单|称)|people\\b|persons?\\b|participants\\b|attendees\\b|guests\\b)|(?:人数|名额)[^\\d\\n限]{0,8}${N}`, 'gi'),
  groups: new RegExp(`${N}\\s*个?(?:小?组(?![长员织合件成装])|groups?\\b)|组数[^\\d\\n限]{0,8}${N}`, 'gi')
}
/** A number of something else: of each, of one among them, of helpers. */
const OF_ANOTHER_KIND = new RegExp('(?:每|各|第|另|其中|备用|多出|剩余?|工作人员|志愿者|员工|讲师|主持|负责|\\b(?:each|per|every|staff|of them))[^\\uff0c,。；;\\n\\d]{0,6}$', 'i')
const PER_GROUP = /^\s*(?:[/\uff0f]\s*\u7ec4|\u4e00\u7ec4|\u6bcf\u7ec4|(?:per|each|in each)\b)/i
const AROUND = 5

type Mention = { value: number; words: string; index: number }

/** Every number of this kind that stands for the whole. */
function mentionsOf(what: ChangedNumber['what'], written: string): Mention[] {
  const text = simplified(written)
  return [...text.matchAll(COUNTED[what])].flatMap((match) => {
    const end = match.index + match[0].length
    if (OF_ANOTHER_KIND.test(text.slice(Math.max(0, match.index - 14), match.index)) || PER_GROUP.test(text.slice(end, end + 8))) {
      return []
    }
    const before = written.slice(Math.max(0, match.index - AROUND), match.index).split(/[\s\uff0c,\u3002\uff1b;\uff1a:\u3001(\uff08|]/).at(-1) ?? ''
    const after = written.slice(end, end + AROUND).split(/[\s\uff0c,\u3002\uff1b;\uff1a:\u3001)\uff09|]/)[0] ?? ''
    return [{ value: Number(match[1] ?? match[2]), words: `${before}${written.slice(match.index, end)}${after}`.replace(/\s+/g, ' ').trim(), index: match.index }]
  })
}

/** What the owner changed in these words; the last word on each counts. */
export function changedNumbersIn(words: string): ChangedNumber[] {
  const found = new Map<ChangedNumber['what'], ChangedNumber>()
  for (const sentence of words.split(/\n|[\u3002\uff1b;!\uff01]/)) {
    const change = CHANGES.exec(simplified(sentence))
    if (!change) {
      continue
    }
    for (const what of ['people', 'groups'] as const) {
      const mentions = mentionsOf(what, sentence)
      const now = mentions.at(-1)
      const first = mentions.length > 1 ? mentions[0] : undefined
      // "From 40 to 60": the first number need not say again what it counts.
      const bare = new RegExp(`${N}\\s*$`).exec(simplified(sentence).slice(0, change.index))
      const was = first && first.index < change.index ? first.value : bare && mentions.length === 1 ? Number(bare[1]) : undefined
      if (now && (now.index > change.index || was === undefined) && now.value !== was) {
        found.set(what, { what, now: now.value, ...(was === undefined ? {} : { was }) })
      }
    }
  }
  return [...found.values()]
}

export type StaleNumber = { name: string; words: string; has: number; wants: number }

/** Files that still hold the old number in the same meaning. What was the old one is known when the owner named it, or
 *  when the files that were not touched agree on it. */
export function staleNumbers(
  changes: readonly ChangedNumber[],
  files: readonly { name: string; text: string }[]
): StaleNumber[] {
  return changes.flatMap(({ what, now, was }) => {
    const read = files.map(({ name, text }) => ({ name, mentions: mentionsOf(what, text) }))
    const untouched = read.filter(({ mentions }) => mentions.length > 0 && !mentions.some(({ value }) => value === now))
    const before = was === undefined ? new Set(untouched.flatMap(({ mentions }) => mentions.map(({ value }) => value))) : new Set([was])
    if (before.size !== 1) {
      return []
    }
    const [old = 0] = before
    return read.flatMap(({ name, mentions }) => {
      const stale = mentions.find(({ value }) => value === old)
      return stale ? [{ name, words: stale.words, has: old, wants: now }] : []
    })
  })
}

const PIECES = new RegExp('([两二三四五六2-6])\\s*(?:样|份|个|件|种)\\s*(?:东西|文件|材料|资料|成品|交付物|文档)', 'g')
const PIECE_NUMBERS: Readonly<Record<string, number>> = { 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 }

/** "Three things I can use directly": how many files the owner waits for, in the owner's words. */
export function piecesAskedFor(words: string): { count: number; words: string } | null {
  const found = [...simplified(words).matchAll(PIECES)]
  const counts = new Set(found.map(([, said = '']) => PIECE_NUMBERS[said] ?? Number(said)))
  const [count] = counts
  return counts.size === 1 && count && found[0] ? { count, words: found[0][0] } : null
}
