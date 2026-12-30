// A search through files from a shell, as Codex is told to do it with `rg`. It is a look when it can only print names,
// or lines with a plain word in them from files that are no place for a password: no switch that reaches hidden or
// ignored files, runs a program, follows links or shows what does not match.
import type { GovernedParsedToken } from '../pelago-direct/pelago-direct-worker-command'

const SEARCHES = new Set(['rg', 'grep'])
/** BSD/macOS `grep -S` follows symlinks, so `-S` (--smart-case) is allowed only for `rg`. */
const RG_SHORT_SWITCHES_RE = /^-[iSsnNlcwxFHo]+$/
const GREP_SHORT_SWITCHES_RE = /^-[isnNlcwxFHo]+$/
const LONG_SWITCHES = new Set([
  '--files',
  '--files-with-matches',
  '--count',
  '--count-matches',
  '--ignore-case',
  '--smart-case',
  '--case-sensitive',
  '--line-number',
  '--no-line-number',
  '--fixed-strings',
  '--word-regexp',
  '--only-matching',
  '--no-heading',
  '--heading',
  '--color=never'
])
/** `-l`, `-c` and their long forms: names and numbers, no line of a file. */
const NAMES_ONLY_RE = /^-[a-z]*[lc][a-z]*$|^--(?:files-with-matches|count|count-matches)$/i
const NUMBER_SWITCHES = new Set(['-m', '-A', '-B', '-C', '--max-count', '--max-depth', '--context'])
const GLOB_SWITCHES = new Set(['-g', '--glob'])
const TYPE_SWITCHES = new Set(['-t', '--type'])
/** Kinds of files in which a line with a plain word shows no password, unlike `credentials.json` or `prod.yaml`. */
const PLAIN_KINDS = new Set(
  (
    'md mdx markdown rst adoc csv tsv html htm css scss less vue svelte ts tsx mts cts js jsx mjs cjs ' +
    'typescript javascript py python go rs rust java kt kotlin swift c h cc cpp hpp cs csharp rb ruby php sql'
  ).split(' ')
)
const GLOB_RE = /^(!?)(?:\*\*\/)?(?:[\w-]+\/)*\*\.(?:\{([a-z0-9,]+)\}|([a-z0-9]+))$/i
const PLAIN_WORD_RE = /^[\p{L}\p{N}_][\p{L}\p{N}_ .-]{1,80}$/u
const SECRET_WORD_RE = /pass|pwd|secret|token|credential|key|auth|bearer|private|\u5bc6|\u53e3\u4ee4/iu

const isPlainKind = (kind: string): boolean => PLAIN_KINDS.has(kind.toLowerCase())

/** Whether the pattern only leaves files out (`false`), or names plain kinds to look in (`true`); null for others. */
function namesPlainKinds(pattern: string): boolean | null {
  const [, leavesOut, several, one] = GLOB_RE.exec(pattern) ?? []
  if (leavesOut) {
    return false
  }
  return (several ?? one ?? '').split(',').every(isPlainKind) ? true : null
}

/** The places a search looks through (`.` when it names none); null when it is no search, or may do more than look. */
export function searchedPlaces(tokens: readonly GovernedParsedToken[]): string[] | null {
  const [program, ...rest] = tokens
  const name = program?.text.toLowerCase().replace(/\.exe$/, '') ?? ''
  if (!SEARCHES.has(name)) {
    return null
  }
  const words: string[] = []
  let listsFiles = false
  let showsOnlyNames = false
  let staysInPlainKinds = false
  const shortSwitchesRe = name === 'rg' ? RG_SHORT_SWITCHES_RE : GREP_SHORT_SWITCHES_RE
  for (let i = 0; i < rest.length; i += 1) {
    const { text, wasQuoted } = rest[i]!
    if (!text.startsWith('-')) {
      words.push(text)
      continue
    }
    // Quoted arguments starting with `-` (e.g. `"--pre=sh"`) are still parsed as flags by `rg`/`grep`.
    if (wasQuoted) {
      return null
    }
    const value = rest[i + 1]?.text ?? ''
    if (NUMBER_SWITCHES.has(text)) {
      if (!/^\d{1,4}$/.test(value)) {
        return null
      }
      i += 1
      continue
    }
    if (GLOB_SWITCHES.has(text) || TYPE_SWITCHES.has(text)) {
      const isPlain = TYPE_SWITCHES.has(text) ? isPlainKind(value) || null : namesPlainKinds(value)
      if (isPlain === null) {
        return null
      }
      staysInPlainKinds ||= isPlain
      i += 1
      continue
    }
    if (!shortSwitchesRe.test(text) && !LONG_SWITCHES.has(text)) {
      return null
    }
    listsFiles ||= text === '--files' && name === 'rg'
    showsOnlyNames ||= NAMES_ONLY_RE.test(text)
  }
  if (!listsFiles) {
    const word = words.shift() ?? ''
    const isInNamedFiles = words.length > 0 && words.every((path) => /[^\\/.][^\\/]*\.[a-z0-9]+$/i.test(path))
    if (
      !PLAIN_WORD_RE.test(word) ||
      SECRET_WORD_RE.test(word) ||
      !(showsOnlyNames || staysInPlainKinds || isInNamedFiles)
    ) {
      return null
    }
  }
  return words.length > 0 ? words : ['.']
}
