// "Yes, delete these three": the owner agrees to a delete that the employee proposed. It counts only when the question
// speaks of deleting these files and of nothing to keep, and the answer holds the verb, a word for all of them and
// small words. A bare "yes" is asked about: nobody can tell what it was for. ASCII only, for the server bundle.

const ZH_NUMBERS = '\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341'
const EN_NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const COUNT = `(\\d+|[\\u4e24\\u5169${ZH_NUMBERS}]|${EN_NUMBERS.join('|')})`
const UNIT = '[\\u4e2a\\u500b\\u4efd\\u5f20\\u5f35\\u6761\\u689d]'

const ALL_RE = new RegExp(
  `\\u8fd9\\s*(?:\\u4e9b|${COUNT}\\s*${UNIT})|\\u9019\\s*(?:\\u4e9b|${COUNT}\\s*${UNIT})|\\u5b83\\u4eec|\\u5b83\\u5011|\\u5168\\u90e8|\\u5168\\u90fd|\\u90fd|\\u6240\\u6709|\\b(?:all|these)\\s+${COUNT}\\b|\\b(?:these|them|all|both)\\b`,
  'gi'
)
const DELETES_RE =
  /(?:\u5220|\u522a)(?:\u6389|\u9664|\u4e86)?|\u6e05\u7406(?:\u6389)?|\u6e05\u9664|\b(?:delete|remove)\b/gi
const SMALL_RE =
  /\u5bf9\u7684?|\u5c0d\u7684?|\u662f\u7684?|\u597d\u7684?|\u884c|\u53ef\u4ee5|\u6ca1\u9519|\u6c92\u932f|\u6ca1\u95ee\u9898|\u6c92\u554f\u984c|\u55ef|\u786e\u8ba4|\u78ba\u8a8d|\u540c\u610f|\u8bf7|\u8acb|\u5c31|\u5427|\u4e86|\u628a|\u5c06|\u5c07|\u6c38\u4e45|\u5f7b\u5e95|\u5fb9\u5e95|\u76f4\u63a5|\u6587\u4ef6|\u6a94\u6848|\u7684|\u4f5c\u5e9f|\u4f5c\u5ee2|\u65e0\u7528|\u7121\u7528|\u8fc7\u65f6|\u904e\u6642|\u5e9f\u5f03|\u5ee2\u68c4|\b(?:yes|yep|ok|okay|sure|right|correct|confirm|confirmed|go\s+ahead|and|please|permanently|now|of|the|files?)\b/gi
/** The question is about something else as well, or about which ones. */
const LEAVES_A_CHOICE_RE =
  /[\u7559\u54ea\u4fdd]|\u91cd\u8981|\u8fd8\u8981\u7528|\u9084\u8981\u7528|(?:\u4e0d|\u522b|\u5225|\u52ff)[^\u3002\uff0c,.\n]{0,4}[\u5220\u522a\u6e05\u52a8\u52d5\u78b0]|\b(?:keep|retain|which|important|untouched|leave|needed)\b|\b(?:not|n't|never)\s+(?:delete|remove)/i

const numberOf = (word: string): number =>
  /^\d+$/.test(word)
    ? Number(word)
    : /^[\u4e24\u5169]$/.test(word)
      ? 2
      : Math.max(ZH_NUMBERS.indexOf(word), EN_NUMBERS.indexOf(word.toLowerCase())) + 1

/** `(draft-C1/C2/C3.txt)`: each part is the end of another one of the files. */
function namesThemAgain(inside: string, files: readonly string[]): boolean {
  const withoutEnding = (name: string): string => name.replace(/\.\w{1,8}$/, '').toLowerCase()
  const parts = inside.split(/[/\u3001\uff0c,\s]+|\u548c/).filter(Boolean).map(withoutEnding)
  const meant = parts.map((part) => files.filter((file) => withoutEnding(file).endsWith(part)))
  return parts.length === files.length && meant.every((found) => found.length === 1) && new Set(meant.flat()).size === files.length
}

/** `files` are all the files that the question names. */
export function confirmsDelete(answer: string, files: readonly string[], question: string): boolean {
  if (files.length === 0 || question.search(DELETES_RE) === -1 || LEAVES_A_CHOICE_RE.test(question)) {
    return false
  }
  const plain = answer.replace(/[(\uff08]([^()\uff08\uff09]*)[)\uff09]/g, (whole, inside: string) =>
    namesThemAgain(inside, files) ? ' ' : whole
  )
  const counts: number[] = []
  let speaksOfAll = false
  const rest = plain
    .replace(ALL_RE, (_whole, ...groups) => {
      const count = groups.slice(0, 3).find((group): group is string => typeof group === 'string')
      speaksOfAll = true
      if (count) {
        counts.push(numberOf(count))
      }
      return ' '
    })
    .replace(DELETES_RE, ' ')
    .replace(SMALL_RE, ' ')
  return (
    speaksOfAll &&
    plain.search(DELETES_RE) !== -1 &&
    counts.every((count) => count === files.length) &&
    !/[\p{L}\p{N}]/u.test(rest)
  )
}
