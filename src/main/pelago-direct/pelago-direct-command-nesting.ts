// Command lines inside a command: `bash -c "..."`, `find -exec ...`, `Start-Process x`, `os.system("...")`.
import type { ShellEscape, ShellWord } from './pelago-direct-shell-reader'

export type NestedLine = { text: string; escape?: ShellEscape }

const POSIX_SHELLS = new Set(['sh', 'bash', 'zsh', 'dash'])
const WINDOWS_SHELLS = new Set(['cmd', 'powershell', 'pwsh'])
const START_PROCESS = new Set(['start-process', 'saps', 'start'])
const CODE_PROGRAM_RE = /^(?:python[\d.]*|py|node|deno|bun|perl|ruby|php|awk)$/
const CODE_OPTION_RE = /^(?:-[a-z]*[cepr]|--eval|--print)$/i
/** What follows is a command line itself; behind a shell only, as `python -c` takes Python. */
const SHELL_RUN_OPTION_RE = /^(?:-\w*c|\/[ck]|-command)$/i
const RUN_WORD_RE = /^(?:-exec|-execdir|-ok|-okdir|eval|iex|invoke-expression)$/i
/** Calls by which code starts other programs. */
const CODE_RUNS_RE =
  /(?:\bexec\w*|\bspawn\w*|\bsystem|\bpopen|\bsubprocess\.\w+|\bcheck_(?:call|output)|\bqx)\s*\(([^)]*)\)/gi

export function programName(word: string): string {
  return word
    .replace(/^.*[\\/]/s, '')
    .toLowerCase()
    .replace(/\.(?:exe|cmd|bat|ps1|com|sh)$/, '')
}

export function isShell(program: string): boolean {
  return POSIX_SHELLS.has(program) || WINDOWS_SHELLS.has(program) || program === 'wsl'
}

export function isCodeProgram(program: string): boolean {
  return CODE_PROGRAM_RE.test(program)
}

/** Words behind `git commit -m`, which are no commands. */
export function commitMessages(args: readonly ShellWord[]): ShellWord[] {
  const start = args.findIndex(({ text }) => /^(?:commit|tag|merge|notes|stash)$/.test(text))
  if (start === -1) {
    return []
  }
  return args.filter(
    ({ text }, index) =>
      index > start &&
      (text.startsWith('--message=') || /^(?:-[a-z]*m|--message)$/i.test(args[index - 1]!.text))
  )
}

/** Puts words back into one line, so that it falls into the same words again. */
function joined(words: readonly string[]): string {
  return words
    .map((word) => (/[\s;&|()<>"#]/.test(word) && !word.includes("'") ? `'${word}'` : word))
    .join(' ')
}

/** The programs code starts by name, as command lines. */
export function codeRunsLines(code: string): NestedLine[] {
  return [...code.matchAll(CODE_RUNS_RE)].map(([, call]) => ({
    text: call!.replace(/\bsys\.executable\b/g, 'python').replace(/['"\x60[\],]+/g, ' ')
  }))
}

export function nestedLines(
  words: readonly ShellWord[],
  { program, args }: { program: string; args: readonly string[] },
  escape: ShellEscape
): NestedLine[] {
  const texts = words.map(({ text }) => text)
  if (START_PROCESS.has(program)) {
    const started = args.filter((arg) => arg !== '' && !arg.startsWith('-'))
    return [{ text: started.join(' ').replaceAll(',', ' '), escape }]
  }
  if (isCodeProgram(program)) {
    const option = args.findIndex((arg) => CODE_OPTION_RE.test(arg))
    return option === -1 ? [] : codeRunsLines(args[option + 1] ?? '')
  }
  const shell = texts.findIndex((word) => isShell(programName(word)))
  const option = texts.findIndex(
    (word, index) =>
      RUN_WORD_RE.test(word) || (shell !== -1 && index > shell && SHELL_RUN_OPTION_RE.test(word))
  )
  const name = shell === -1 ? '' : programName(texts[shell]!)
  const inner = POSIX_SHELLS.has(name) ? '\\' : WINDOWS_SHELLS.has(name) ? '\x60' : escape
  if (option !== -1) {
    const line = texts.slice(option + 1)
    return [{ text: line.length === 1 ? line[0]! : joined(line), escape: RUN_WORD_RE.test(texts[option]!) ? escape : inner }]
  }
  return isShell(program)
    ? args.filter((arg) => /\s/.test(arg)).map((text) => ({ text, escape: inner }))
    : []
}
