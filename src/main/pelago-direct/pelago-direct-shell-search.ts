// Which `grep` and `rg` commands may show lines of files nobody named, such as `.env`, `bot.json` or `SOUL.md`.
import type { ShellCommand } from './pelago-direct-command-words'

const SEARCH_PROGS = new Set(['rg', 'grep', 'egrep', 'fgrep'])
const UNSAFE_SEARCH_FLAG_RE = /^(?:-[a-zA-Z]*[vLR][a-zA-Z]*|--invert-match|--follow|--dereference-recursive|--hidden|--no-ignore|--pre(?:=|$)|--hostname-bin(?:=|$)|-[a-zA-Z]*u[a-zA-Z]*u)$/
const SEARCH_SECRET_WORD_RE = /pass|pwd|secret|token|credential|key|auth|bearer|private|\u5bc6|\u53e3\u4ee4/iu
const SEARCH_PLAIN_EXTS = new Set(
  'md mdx markdown rst adoc csv tsv html htm css scss less vue svelte ts tsx mts cts js jsx mjs cjs typescript javascript py python go rs rust java kt kotlin swift c h cc cpp hpp cs csharp rb ruby php sql'.split(' ')
)
const SEARCH_GLOB_RE = /^(!?)(?:\*\*\/)?(?:[\w-]+\/)*\*\.(?:\{([a-z0-9,]+)\}|([a-z0-9]+))$/i

const LONG_FLAGS_WITH_NUMBER = new Set(['after-context', 'before-context', 'context', 'max-count'])
const PIPED_LONG_FLAGS = new Set([
  ...LONG_FLAGS_WITH_NUMBER,
  'regexp', 'ignore-case', 'invert-match', 'word-regexp', 'line-regexp', 'count', 'line-number', 'only-matching',
  'quiet', 'silent', 'no-messages', 'extended-regexp', 'fixed-strings', 'basic-regexp', 'perl-regexp', 'text',
  'color', 'colour', 'no-filename', 'line-buffered', 'smart-case', 'no-line-number'
])

/**
 * The patterns of a search that only filters what the command before it printed; null when it looks into files, as it
 * does with a file named, with a list of patterns from a file, or when told to go through folders.
 */
function patternsForPipedText(cmd: ShellCommand): string[] | null {
  if (!/^\|&?$/.test(cmd.before.trim())) { return null }
  const patterns: string[] = []
  const operands: string[] = []
  for (let i = 0; i < cmd.args.length; i += 1) {
    const arg = cmd.args[i]!
    if (arg === '-') { continue }
    if (!arg.startsWith('-')) { operands.push(arg); continue }
    const long = /^--([a-z-]+)(?:=([\s\S]*))?$/i.exec(arg)
    if (long) {
      const [, name = '', value] = long
      if (!PIPED_LONG_FLAGS.has(name)) { return null }
      if (name === 'regexp') { patterns.push(value ?? cmd.args[++i] ?? '') }
      if (LONG_FLAGS_WITH_NUMBER.has(name) && value === undefined) { i += 1 }
      continue
    }
    // A cluster such as -inE, -A3 or -ie <pattern>; any other letter may open files.
    if (!/^-[abchinoqsvwxyEFGPABCm]*(?:\d+|e)?$/.test(arg)) { return null }
    if (arg.endsWith('e')) { patterns.push(cmd.args[++i] ?? '') } else if (/[ABCm]$/.test(arg)) { i += 1 }
  }
  if (patterns.length === 0) { patterns.push(operands.shift() ?? '') }
  return operands.length > 0 ? null : patterns
}

/** `-l`, `-c`, `-rnc`: no line of a file. `-C` shows the lines around, and what follows `-e` or rg's `-r` is a value. */
function printsNamesOnly(program: string, flag: string): boolean {
  return (
    /^--(?:files-with-matches|count|count-matches)$/.test(flag) ||
    (program === 'rg' ? /^-[abhinopqswxzFHIPSUN]*[lc]/ : /^-[abhinoqrswxyzEFGHIPUZ]*[lc]/).test(flag)
  )
}

/** Blocks wide/recursive `grep`/`rg` searches that can leak `.env`, `bot.json`, `SOUL.md`, or secret lines. */
export function isUnsafeShellSearch(cmd: ShellCommand): boolean {
  if (!SEARCH_PROGS.has(cmd.program)) { return false }
  const piped = patternsForPipedText(cmd)
  if (piped) { return piped.some((pattern) => SEARCH_SECRET_WORD_RE.test(pattern)) }
  const args = cmd.args
  let listsFiles = false
  let namesOnly = false
  let plainKinds = false
  const pos: string[] = []
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!
    if (!a.startsWith('-')) { pos.push(a); continue }
    if (UNSAFE_SEARCH_FLAG_RE.test(a) || (cmd.program !== 'rg' && /^-[a-z]*S[a-z]*$/.test(a))) { return true }
    if (a === '--files' && cmd.program === 'rg') { listsFiles = true; continue }
    if (printsNamesOnly(cmd.program, a)) { namesOnly = true; continue }
    if (a === '-g' || a === '--glob' || a === '-t' || a === '--type') {
      const val = args[i + 1] ?? ''
      i += 1
      if (a === '-t' || a === '--type') {
        if (!SEARCH_PLAIN_EXTS.has(val.toLowerCase())) { return true }
        plainKinds = true
      } else {
        const m = SEARCH_GLOB_RE.exec(val)
        if (!m || !(m[2] ?? m[3] ?? '').split(',').every((k) => SEARCH_PLAIN_EXTS.has(k.toLowerCase()))) { return true }
        if (!m[1]) { plainKinds = true }
      }
      continue
    }
    if (a === '-e' || a === '--regexp' || a === '-m' || a === '-A' || a === '-B' || a === '-C' || a === '--max-count' || a === '--max-depth' || a === '--context') {
      if ((a === '-e' || a === '--regexp') && SEARCH_SECRET_WORD_RE.test(args[i + 1] ?? '')) { return true }
      i += 1
    }
  }
  if (listsFiles) { return false }
  const hasExplicitPat = args.some((a) => a === '-e' || a === '--regexp')
  const pattern = hasExplicitPat ? '' : (pos.shift() ?? '')
  if (pattern && SEARCH_SECRET_WORD_RE.test(pattern)) { return true }
  const inNamedFiles = pos.length > 0 && pos.every((p) => /[^\\/.][^\\/]*\.[a-z0-9]+$/i.test(p))
  return !(namesOnly || plainKinds || inNamedFiles)
}
