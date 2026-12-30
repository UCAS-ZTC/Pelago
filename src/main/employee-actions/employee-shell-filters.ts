// What may stand behind a `|` in a look: commands that only cut, sort, count or lay out what came before.
/** One search word; a leading `-` or `/` would be another switch, and cmd.exe metachars are forbidden. */
const WORD = String.raw`(?:"(?![-/])[^"$\x60\\&|<>^!%\r\n]*"|'(?![-/])[^'\\&|<>^!%\r\n]*'|[\w@][\w.@-]*)`
/** Columns by their plain names; a `{ ... }` there would be code. */
const COLUMNS = String.raw`[a-z][a-z0-9]*(?:\s*,\s*[a-z][a-z0-9]*)*`
const VALUE_LIT = String.raw`(?:'[^'{}$\x60\\&|<>^!%\r\n]*'|"[^"{}$\x60\\&|<>^!%\r\n]*"|\d+(?:\.\d+)?|\$true|\$false|\$null)`
const COMP_OP = String.raw`-(?:not)?(?:like|ilike|clike|match|imatch|cmatch|eq|ieq|ceq|ne|ine|cne|gt|ge|lt|le|contains|in)`

const SIMPLE_FILTER_RE = new RegExp(
  String.raw`^(?:(?:head|tail)(?:\s+-(?:n\s*)?\d+)?|wc(?:\s+-[lwc])?|sort|uniq|` +
    String.raw`grep(?:\s+-[ivnwEFc]+)?\s+${WORD}|findstr(?:\s+/[ivn])*\s+${WORD}|` +
    String.raw`select-string(?:\s+-pattern)?\s+${WORD}|` +
    String.raw`out-string(?:\s+-width\s+\d+)?|convertfrom-json)$`,
  'i'
)

/** `Where-Object { $_.Name -like '*May*' -and $_.Length -gt 0 }` or `{ -not $_.PSIsContainer }`. */
const ITEM_PROP = String.raw`(?:\$_|\$psitem)(?:\.[a-z][a-z0-9]*)?`
const SCRIPT_CLAUSE = String.raw`(?:(?:-not\s+|!\s*)?${ITEM_PROP}(?:\s+${COMP_OP}\s+${VALUE_LIT})?)`
const PLAIN_CHOICE_BLOCK_RE = new RegExp(
  String.raw`^(?:where-object|where|\?)\s*\{\s*${SCRIPT_CLAUSE}(?:\s+-(?:and|or)\s+${SCRIPT_CLAUSE})*\s*\}$`,
  'i'
)
/** PowerShell 3+ simplified syntax: `Where-Object Name -like '*.md'` or `Where-Object PSIsContainer`. */
const PLAIN_CHOICE_SIMPLE_RE = new RegExp(
  String.raw`^(?:where-object|where|\?)(?:\s+-property)?\s+[a-z][a-z0-9]*(?:\s+${COMP_OP}\s+${VALUE_LIT})?$`,
  'i'
)

const SELECT_BOOL = new Set(['-unique'])
const SELECT_NUM = new Set(['-first', '-last', '-skip', '-skiplast'])
const FORMAT_BOOL = new Set(['-autosize', '-wrap', '-hidetableheaders', '-force'])
const SORT_BOOL = new Set(['-descending', '-ascending', '-unique', '-casesensitive'])
const MEASURE_BOOL = new Set(['-line', '-word', '-character', '-sum', '-average', '-maximum', '-minimum', '-ignorewhitespace'])
const COL_LIST_RE = new RegExp(`^${COLUMNS}$`, 'i')
const SMALL_INT_RE = /^\d{1,6}$/

/** Splits a plain PowerShell filter command (no quotes/blocks/metachars) into tokens, preserving comma lists. */
function splitPlainPsFilterTokens(part: string): string[] | null {
  if (/[{}()$`\\&|<>^!%'"\r\n;]/.test(part)) {
    return null
  }
  const normalized = part.trim().replace(/\s*,\s*/g, ',')
  return normalized ? normalized.split(/\s+/) : null
}

function isPlainPsObjectFilter(part: string): boolean {
  const tokens = splitPlainPsFilterTokens(part)
  if (!tokens || tokens.length === 0) {
    return false
  }
  const cmd = tokens[0]!.toLowerCase()
  const rest = tokens.slice(1)
  if (cmd === 'select-object' || cmd === 'select') {
    for (let i = 0; i < rest.length; i += 1) {
      const low = rest[i]!.toLowerCase()
      if (SELECT_BOOL.has(low)) { continue }
      if (SELECT_NUM.has(low)) {
        if (!rest[i + 1] || !SMALL_INT_RE.test(rest[i + 1]!)) { return false }
        i += 1
        continue
      }
      if (low === '-property' || low === '-expandproperty' || low === '-excludeproperty') {
        if (!rest[i + 1] || !COL_LIST_RE.test(rest[i + 1]!)) { return false }
        i += 1
        continue
      }
      if (!COL_LIST_RE.test(rest[i]!)) { return false }
    }
    return true
  }
  if (cmd === 'format-table' || cmd === 'ft' || cmd === 'format-list' || cmd === 'fl') {
    for (let i = 0; i < rest.length; i += 1) {
      const low = rest[i]!.toLowerCase()
      if (FORMAT_BOOL.has(low)) { continue }
      if (low === '-property' || low === '-groupby') {
        if (!rest[i + 1] || !COL_LIST_RE.test(rest[i + 1]!)) { return false }
        i += 1
        continue
      }
      if (!COL_LIST_RE.test(rest[i]!)) { return false }
    }
    return true
  }
  if (cmd === 'sort-object') {
    for (let i = 0; i < rest.length; i += 1) {
      const low = rest[i]!.toLowerCase()
      if (SORT_BOOL.has(low)) { continue }
      if (low === '-property') {
        if (!rest[i + 1] || !COL_LIST_RE.test(rest[i + 1]!)) { return false }
        i += 1
        continue
      }
      if (!COL_LIST_RE.test(rest[i]!)) { return false }
    }
    return true
  }
  if (cmd === 'measure-object' || cmd === 'measure') {
    for (let i = 0; i < rest.length; i += 1) {
      const low = rest[i]!.toLowerCase()
      if (MEASURE_BOOL.has(low)) { continue }
      if (low === '-property') {
        if (!rest[i + 1] || !COL_LIST_RE.test(rest[i + 1]!)) { return false }
        i += 1
        continue
      }
      if (!COL_LIST_RE.test(rest[i]!)) { return false }
    }
    return true
  }
  return false
}

export function isPlainFilter(part: string): boolean {
  const trimmed = part.trim()
  return (
    SIMPLE_FILTER_RE.test(trimmed) ||
    PLAIN_CHOICE_BLOCK_RE.test(trimmed) ||
    PLAIN_CHOICE_SIMPLE_RE.test(trimmed) ||
    isPlainPsObjectFilter(trimmed)
  )
}
