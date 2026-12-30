// What may stand behind a `|` in a look: commands that only cut, sort, count or lay out what came before.
/** One search word; a leading `-` or `/` would be another switch, and cmd.exe metachars are forbidden. */
const WORD = String.raw`(?:"(?![-/])[^"$\x60\\&|<>^!%\r\n]*"|'(?![-/])[^'\\&|<>^!%\r\n]*'|[\w@][\w.@-]*)`
/** Columns by their plain names; a `{ ... }` there would be code. */
const COLUMNS = String.raw`[a-z]+(?:\s*,\s*[a-z]+)*`

const PLAIN_FILTER_RE = new RegExp(
  String.raw`^(?:(?:head|tail)(?:\s+-(?:n\s*)?\d+)?|wc(?:\s+-[lwc])?|sort|uniq|` +
    String.raw`grep(?:\s+-[ivnwEFc]+)?\s+${WORD}|findstr(?:\s+/[ivn])*\s+${WORD}|` +
    String.raw`select-string(?:\s+-pattern)?\s+${WORD}|` +
    String.raw`(?:select-object|format-table|format-list|ft|fl)(?:\s+-(?:property|expandproperty|autosize|wrap))*(?:\s+${COLUMNS})?(?:\s+-(?:first|last|skip)\s+\d+)*|` +
    String.raw`sort-object(?:\s+-property)?(?:\s+${COLUMNS})?(?:\s+-(?:descending|unique))*|` +
    String.raw`measure-object(?:\s+-(?:line|word|character|sum))*(?:\s+-property\s+[a-z]+)?|out-string(?:\s+-width\s+\d+)?|convertfrom-json)$`,
  'i'
)

/** `Where-Object { $_.Name -like '*May*' -and $_.Length -gt 0 }`: compares what is there with fixed values. */
const COMPARISON = String.raw`\$_(?:\.[a-z]+)?\s+-(?:not)?(?:like|match|eq|ne|gt|ge|lt|le|contains)\s+(?:'[^'{}$\x60\\&|<>^!%\r\n]*'|"[^"{}$\x60\\&|<>^!%\r\n]*"|\d+)`
const PLAIN_CHOICE_RE = new RegExp(
  String.raw`^(?:where-object|where|\?)\s*\{\s*${COMPARISON}(?:\s+-(?:and|or)\s+${COMPARISON})*\s*\}$`,
  'i'
)

export function isPlainFilter(part: string): boolean {
  return PLAIN_FILTER_RE.test(part) || PLAIN_CHOICE_RE.test(part)
}
