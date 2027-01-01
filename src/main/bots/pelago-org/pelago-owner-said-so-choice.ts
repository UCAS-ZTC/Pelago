// Reads the owner's answer to "which one do you want to keep?". The whole answer has to be one of a few plain forms:
// keep N; only N; N alone; keep N and delete the others; delete N; N keep, M delete. One word more than that, whatever
// it is, and there is no yes: a wrong yes loses a file, a missing one costs a click.

const NUMBERS = [
  '\u4e00 one first',
  '\u4e8c \u4e24 \u5169 two second',
  '\u4e09 three third',
  '\u56db four fourth',
  '\u4e94 five fifth',
  '\u516d six sixth',
  '\u4e03 seven seventh',
  '\u516b eight eighth',
  '\u4e5d nine ninth',
  '\u5341 ten tenth'
].map((words) => words.split(' '))
const numberOf = (word: string): number =>
  NUMBERS.findIndex((words) => words.includes(word)) + 1 || Number.parseInt(word, 10)

const UNIT = '(?:\\u4e2a|\\u500b|\\u4efd|\\u5f20|\\u5f35|\\u6761|\\u689d|\\u7248|\\u6b3e)'
const ZH_COUNT =
  '\\d+|[\\u4e00\\u4e8c\\u4e24\\u5169\\u4e09\\u56db\\u4e94\\u516d\\u4e03\\u516b\\u4e5d\\u5341]'
const EN_COUNT = 'one|two|three|four|five|six|seven|eight|nine|ten'
const ORDINAL =
  'first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\\d+(?:st|nd|rd|th)'
const ZH_DELETE = '(?:\\u5220|\\u522a)(?:\\u6389|\\u9664|\\u4e86)?|\\u6e05\\u6389|\\u6e05\\u9664'
const ZH_KEEP = '\\u4fdd\\u7559|\\u7559(?:\\u4e0b|\\u7740|\\u8457)?'
const ALL = '(?:\\u90fd|\\u5168\\u90e8|\\u5168)?\\s*'

/**
 * The words that may stand in an answer, longest first. K keep, D delete, O the others, B "take", N a file, `,` and
 * `&` what separates them; an empty sign is politeness.
 */
const WORDS: readonly (readonly [sign: string, word: RegExp])[] = (
  [
    [
      '',
      '[^\\S\\n]+|["\\u201c\\u201d\\u300c\\u300d`]|(?:\\u8bf7|\\u8acb|\\u9ebb\\u70e6|\\u9ebb\\u7169)\\u4f60?|\\u591a?(?:\\u8c22\\u8c22|\\u8b1d\\u8b1d)|\\u597d\\u7684?(?=[\\s,\\uff0c\\u3002]|$)|\\u5427|(?:please|thanks|thank you|okay|ok|yes)\\b'
    ],
    [',', '[\\n,\\uff0c;\\uff1b\\u3002!\\uff01]|\\.(?!\\w)|\\u7136\\u540e|\\u7136\\u5f8c|then\\b'],
    ['&', '\\u3001|\\u548c|\\u4e0e|\\u8207|\\u8ddf|and\\b|&'],
    [
      'O',
      `(?:\\u53e6\\u5916|\\u5176\\u4f59|\\u5176\\u9918|\\u5269\\u4e0b|\\u5269\\u4f59|\\u5269\\u9918|\\u5176\\u4ed6|\\u5176\\u5b83|\\u522b\\u7684|\\u5225\\u7684)\\u7684?(?:\\s*(${ZH_COUNT})\\s*${UNIT})?`
    ],
    [
      'O',
      `(?:the\\s+)?(?:others|rest(?:\\s+of\\s+them)?|(?:other|remaining)(?:\\s+(${EN_COUNT}|\\d+))?(?:\\s+(?:files|ones))?)\\b`
    ],
    [
      'D',
      `(?:\\u53ea|\\u5c31|${ALL})(?:${ZH_DELETE})|(?:only\\s+|just\\s+)?(?:delete|remove)(?:\\s+(?:only|just))?\\b`
    ],
    [
      'K',
      `(?:\\u53ea|\\u5c31|${ALL})(?:${ZH_KEEP})|\\u53ea\\u8981|(?:only\\s+|just\\s+)?(?:keep|retain)(?:\\s+(?:only|just))?\\b|(?:only|just)\\b`
    ],
    ['B', '\\u628a|\\u5c06|\\u5c07'],
    ['N', `\\u7b2c\\s*(${ZH_COUNT})\\s*${UNIT}?(?![\\d\\u5341])`],
    ['N', `(?:the\\s+)?(${ORDINAL})(?:\\s+(?:one|file))?\\b`],
    ['N', `\\u6700(?:\\u540e|\\u5f8c)\\u4e00${UNIT}()|(?:the\\s+)?last(?:\\s+(?:one|file))?\\b()`],
    [
      'N',
      '(?:#|no\\.\\s*|number\\s+)(\\d+)(?![\\w.])|(\\d+)\\s*(?:\\u53f7|\\u865f)(?!\\u7801|\\u78bc)'
    ],
    // A number alone; "keep 2" may also mean two of them.
    ['n', '(\\d+)(?!\\w|\\.\\w)']
  ] as const
).map(([sign, word]) => [sign, new RegExp(word, 'iy')] as const)

const LIST = '[Nn](?:&?[Nn])*'
const LONG_LIST = '[Nn](?:[,&]*[Nn])*'
const OTHERS_GO = 'B?OD|DO'
/** "1 keep, 2 3 delete": a comma always ends a part. */
const PART = `${OTHERS_GO}|([KD])(${LIST})|B?(${LIST})([KD])`
/** "keep 1, 2 and 3; delete the others": each part starts with its verb, so a comma may stand inside a list. */
const VERB_FIRST_PART = `${OTHERS_GO}|([KD])(${LONG_LIST})`
const inParts = (part: string): RegExp =>
  new RegExp(`^(?:(?:${part})(?:${part === PART ? ',' : '[,&]'}+|$))+$`)
const ALONE_RE = new RegExp(`^${LONG_LIST}$`)

type Read = { signs: string; files: string[]; others: number | null }

/** The answer as a row of signs; null as soon as one word is not known, or a number is not on the list. */
function readAnswer(answer: string, files: readonly string[]): Read | null {
  const byLength = [...files].sort((a, b) => b.length - a.length)
  const read: Read = { signs: '', files: [], others: null }
  const text = answer.trim()
  for (let at = 0; at < text.length;) {
    const name = byLength
      .flatMap((file) => [
        { file, said: file },
        { file, said: file.split(/[\\/]/).at(-1)! }
      ])
      .find(
        ({ said }) =>
          text.slice(at, at + said.length).toLowerCase() === said.toLowerCase() &&
          !/^(?:[\w-]|\.\w)/.test(text.slice(at + said.length))
      )
    if (name) {
      read.signs += 'N'
      read.files.push(name.file)
      at += name.said.length
      continue
    }
    let found: { sign: string; match: RegExpExecArray } | null = null
    for (const [sign, word] of WORDS) {
      word.lastIndex = at
      const match = word.exec(text)
      if (match) {
        found = { sign, match }
        break
      }
    }
    if (!found) {
      return null
    }
    const said = found.match
      .slice(1)
      .find((group) => group !== undefined)
      ?.toLowerCase()
    if (/n/i.test(found.sign)) {
      const file = said ? files[numberOf(said) - 1] : files.at(-1)
      if (!file || (said && isNumberedOtherwise(files, numberOf(said)))) {
        return null
      }
      read.files.push(file)
    } else if (found.sign === 'O' && said) {
      read.others = numberOf(said)
    }
    read.signs += found.sign
    at = found.match.index + found.match[0].length
  }
  read.signs = read.signs.replace(/^,+|[,&]+$/g, '').replace(/(?<=N)&?(?=B?OD|DO)/gi, ',')
  return read
}

/** With `v3.txt, v1.txt` nobody can tell which one "1" is. */
function isNumberedOtherwise(files: readonly string[], place: number): boolean {
  const numbers = files.map((file) => /(\d+)(?=\D*$)/.exec(file.replace(/\.\w+$/, ''))?.[1])
  // A number that all of them carry (`plan2-a.txt, plan2-b.txt`) numbers nothing.
  if (numbers.every((number) => number === numbers[0])) {
    return false
  }
  const named = numbers.findIndex((number) => number !== undefined && Number(number) === place)
  return named !== -1 && named !== place - 1
}

const ASKS_RE =
  /\u54ea[^\n\u3002\uff1f?]{0,24}?(\u4e0d[\u4e00-\u9fff]{0,3}?|\u522b|\u5225)?\s*(\u7559|\u4fdd\u7559|\u5220|\u522a|\u4e0d\u8981|\u6e05)|(\u4e0d[\u4e00-\u9fff]{0,3}?|\u522b|\u5225)?(\u7559|\u4fdd\u7559|\u5220|\u522a|\u6e05)(?:(?![\u7559\u5220\u522a\u6e05\uff0c,\uff1b;])[^\n\u3002\uff1f?]){0,24}\u54ea|\bwhich\b([^.?!\n]{0,60}?)\b(keep|retain|delete|remove|drop|discard)\b|\b(keep|delete|remove)\s+which\b/gi

/** The employee asked which of the files to keep, and nothing else, so that a number alone is one to keep. */
function asksWhichToKeep(question: string): boolean {
  const asked = [...question.matchAll(ASKS_RE)]
  return (
    asked.length > 0 &&
    asked.every(
      ([, not, zh, notBefore, zhBefore, between, en, enBefore]) =>
        !notBefore &&
        !not &&
        !/\bnot\b|n't\b/i.test(between ?? '') &&
        /^(?:\u7559|\u4fdd\u7559|keep|retain)$/i.test(zh ?? zhBefore ?? en ?? enBefore ?? '')
    )
  )
}

/** The files the owner's answer lets go, out of those the question lists; null when it is not plainly said. */
export function filesLetGoBy(
  answer: string,
  files: readonly string[],
  question: string
): string[] | null {
  const read = files.length > 1 ? readAnswer(answer, files) : null
  if (!read) {
    return null
  }
  const { signs, others } = read
  if (ALONE_RE.test(signs)) {
    return asksWhichToKeep(question) ? files.filter((file) => !read.files.includes(file)) : null
  }
  const part = [PART, VERB_FIRST_PART].find((one) => inParts(one).test(signs))
  if (part === undefined) {
    return null
  }
  const kept = new Set<string>()
  const deleted = new Set<string>()
  let othersGo = false
  let next = 0
  for (const [, before, listBehind, listBefore, behind] of signs.matchAll(new RegExp(part, 'g'))) {
    const count = (listBehind ?? listBefore ?? '').replace(/[,&]/g, '').length
    const named = read.files.slice(next, (next += count))
    named.forEach((file) => ((before ?? behind) === 'K' ? kept : deleted).add(file))
    othersGo ||= count === 0
  }
  const rest = files.filter((file) => !kept.has(file))
  // "keep 2": number 2, or two of them? Only an answer that says it of every file leaves no doubt.
  const mayBeACount = /[A-Za-z]/.test(answer.replace(/[\w.-]+\.\w+/g, '')) && signs.includes('n')
  if (
    [...deleted].some((file) => kept.has(file)) ||
    (mayBeACount && kept.size + deleted.size !== files.length) ||
    (othersGo &&
      (kept.size === 0 || deleted.size > 0 || (others !== null && others !== rest.length)))
  ) {
    return null
  }
  if (deleted.size > 0) {
    return [...deleted]
  }
  return kept.size > 0 && (othersGo || asksWhichToKeep(question)) ? rest : null
}
