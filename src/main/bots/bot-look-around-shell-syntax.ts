// How a look-around command reads as shell text: its characters, its chain parts and their words,
// and the shell syntax named when a part isn't plain words.

import { ORCA_CLI_SHELL_LAUNCHER } from '../../shared/cli/orca-cli-display-command'

/** The shell a command runs in: Bash (or Codex's sh wrapper), or Claude's PowerShell tool on Windows. */
export type LookAroundShell = 'bash' | 'powershell'

/** A shell can read nothing else into these: no globs, braces, tildes, history or expansion. Chinese
 *  characters are plain too, since employees and folders are often named with them. */
const PLAIN_WORD = /^[A-Za-z0-9\u4E00-\u9FFF._/:=@,+-]+$/

/** PowerShell reads curly quotes as quotes and these dashes as `-`, so a quoted value could close
 *  early; refused in both shells, since a command string may reach either. */
const CURLY_QUOTE_OR_DASH = /[\u2013-\u201E]/

/** Control and invisible characters a shell or a program may read differently from this check. */
// oxlint-disable-next-line no-control-regex -- these are the characters refused
const INVISIBLE = /[\0-\x08\x0B\x0C\x0E-\x1F\x7F\x85\u2028\u2029\uFEFF]/

/** Why a command's characters can't be checked as written: control or invisible characters, or
 *  PowerShell's curly quotes and dashes. Null when they can. */
export function characterRefusal(command: string): string | null {
  if (INVISIBLE.test(command)) {
    return syntaxRefusal('a control or invisible character')
  }
  const curly = CURLY_QUOTE_OR_DASH.exec(command)
  return curly ? syntaxRefusal(`a curly quote or dash ("${curly[0]}"; use straight ' and -)`) : null
}

/** Strips spaces and tabs only: `trim()` would also take newlines and a BOM the shell still reads. */
export function trimBlanks(text: string): string {
  return text.replace(/^[ \t]+|[ \t]+$/g, '')
}

type Word = { text: string; quoted: boolean }

/** Double-quoted text that every shell here takes literally: nothing that expands or escapes, and no
 *  quote of either kind, so it means the same as in single quotes. */
const LITERAL_DOUBLE_QUOTED = /"[^"'$`\\!%\n\r]*"/

const WORD = new RegExp(
  `(?<=^|[ \\t])(?:'([^'\\n\\r]*)'|(${LITERAL_DOUBLE_QUOTED.source})|([^\\s']+))(?=[ \\t]|$)`,
  'g'
)

/**
 * Splits a command into words: plain words, or quoted text with no quote inside. Null for anything
 * else, so no shell syntax (piping, redirection, expansion, globs) reaches the checks.
 */
export function words(command: string): Word[] | null {
  const out: Word[] = []
  let consumed = ''
  for (const match of command.matchAll(WORD)) {
    const [whole, single, double, plain] = match
    const quoted = single ?? double?.slice(1, -1)
    if (plain !== undefined && (!PLAIN_WORD.test(plain) || plain.startsWith('='))) {
      return null
    }
    out.push(
      quoted === undefined ? { text: plain ?? '', quoted: false } : { text: quoted, quoted: true }
    )
    consumed += whole
  }
  // Anything a word didn't take (a stray quote, a newline) is syntax this check can't read.
  const gaps = (text: string) => text.replace(/[ \t]/g, '')
  return gaps(consumed) === gaps(command) ? out : null
}

/**
 * Splits a command at `;`, `&&` and `||` outside quotes. Where this misreads the shell's quoting, a
 * part keeps a stray quote or a backslash and `words` refuses it.
 */
export function chainParts(command: string): string[] {
  const parts: string[] = []
  let start = 0
  let quoted = ''
  for (let index = 0; index < command.length; index++) {
    const char = command[index]
    if (quoted ? char === quoted : char === "'" || char === '"') {
      quoted = quoted ? '' : char!
    } else if (!quoted && (char === ';' || ('&|'.includes(char) && command[index + 1] === char))) {
      parts.push(trimBlanks(command.slice(start, index)))
      index += char === ';' ? 0 : 1
      start = index + 1
    }
  }
  parts.push(trimBlanks(command.slice(start)))
  return parts
}

/** The one redirect a read may end with: stderr into the output, or (Bash) away. */
export const TRAILING_REDIRECT: Record<LookAroundShell, RegExp> = {
  bash: /[ \t]+2>(?:&1|\/dev\/null)$/,
  powershell: /[ \t]+2>&1$/
}

/** Codex shows a command as its argv joined by shlex, `/bin/zsh -lc <command>`: a bare shell name
 *  or a system shell path, and nothing else before it, or the prefix could itself run something.
 *  The command is one word of literal runs: 'single quotes', "double quotes" with no `$`, `` ` ``
 *  or `!` and only shlex's `\"` and `\\` escapes, and `\'`. Single-quoted runs never touch, since
 *  zsh's RC_QUOTES reads `''` as `'`. */
const SHELL_WRAPPER =
  /^(?:(?:\/usr|\/usr\/local|\/opt\/homebrew)?\/bin\/)?(?:ba|z)?sh[ \t]+-l?c[ \t]+((?:'[^']*'(?!')|"(?:[^"\\$`!]|\\["\\])*"|\\')+)$/
const PWSH_SYSTEM_BIN =
  `(?:"(?:[A-Za-z]:(?:\\\\|\\\\\\\\)Program Files(?:\\\\|\\\\\\\\)PowerShell(?:\\\\|\\\\\\\\)[0-9.]+(?:\\\\|\\\\\\\\)pwsh\\.exe|[A-Za-z]:(?:\\\\|\\\\\\\\)Windows(?:\\\\|\\\\\\\\)System32(?:\\\\|\\\\\\\\)WindowsPowerShell(?:\\\\|\\\\\\\\)v1\\.0(?:\\\\|\\\\\\\\)powershell\\.exe)"|(?:pwsh|powershell)(?:\\.exe)?)`
const PWSH_WRAPPER = new RegExp(
  `^${PWSH_SYSTEM_BIN}(?:[ \\t]+-(?:NoProfile|NonInteractive|NoLogo))*[ \\t]+-(?:Command|c)[ \\t]+'([^'\\r\\n\\x60]+)'$`,
  'i'
)
const LITERAL_RUN = /'([^']*)'|"((?:[^"\\]|\\.)*)"|\\(')/g

/** The command a shell wrapper runs, checked whole; anything else unchanged. */
export function unwrapShell(command: string): string {
  const trimmed = trimBlanks(command)
  const wrapped = SHELL_WRAPPER.exec(trimmed)
  if (wrapped) {
    return wrapped[1].replace(
      LITERAL_RUN,
      (_, single, double, quote) => single ?? double?.replace(/\\(.)/g, '$1') ?? quote
    )
  }
  const pwsh = PWSH_WRAPPER.exec(trimmed)
  return pwsh ? trimBlanks(pwsh[1]!) : trimmed
}

/** How a bot's preamble names this session's own CLI on POSIX; Orca seals the variable. */
export const BOT_CLI_PREFIX = `${ORCA_CLI_SHELL_LAUNCHER} `

/** The command with Pelago's own CLI under its one name here. It answers to `pelago` too, the name
 *  bots are told on Windows, where a shell doesn't expand the launcher's form. */
export function withCanonicalCli(command: string, shell: LookAroundShell): string {
  return shell === 'bash' && command.startsWith(BOT_CLI_PREFIX)
    ? `orca ${command.slice(BOT_CLI_PREFIX.length)}`
    : command.replace(/^pelago(?=[ \t]|$)/, 'orca')
}

/** Whether every part of a chain names Pelago's own CLI or `gh`, and nothing wraps them. A caller with
 *  stricter rules for other programs still has to hold each part to the allow-list. */
export function runsOnlyOwnCliOrGh(command: string): boolean {
  return everyPartRuns(command, /^(?:orca|gh)[ \t]/)
}

/** The same for Pelago's own CLI alone. */
export function runsOnlyOwnCli(command: string): boolean {
  return everyPartRuns(command, /^orca[ \t]/)
}

function everyPartRuns(command: string, program: RegExp): boolean {
  return chainParts(trimBlanks(command)).every((part) =>
    program.test(withCanonicalCli(part, 'bash'))
  )
}

/** Shell syntax a look-around command may not use, named for the refusal, with the matched text or not. */
const SHELL_SYNTAX: readonly (readonly [RegExp, string, boolean])[] = [
  [/\n|\r/, 'a second line', false],
  [/"/, "special characters in double quotes (use 'single quotes')", false],
  [/\|/, 'a pipe', true],
  [/\d*(?:>>?|<)(?:&\d*-?)?/, 'a redirect', true],
  [/&/, 'running in the background', true],
  [/\$\(?|`/, 'expansion', true]
]

function syntaxRefusal(what: string): string {
  return `Looking around runs plain reads, chained only with ;, && or || and ending at most in 2>&1: ${what} isn't allowed. Use plain words or 'single quotes'.`
}

/** Names the shell syntax that kept `command` from splitting into plain words. */
export function shellSyntaxRefusal(command: string): string {
  const unquoted = command
    .replace(/'[^'\n\r]*'/g, "''")
    .replace(new RegExp(LITERAL_DOUBLE_QUOTED, 'g'), "''")
  for (const [pattern, name, show] of SHELL_SYNTAX) {
    const match = pattern.exec(unquoted)
    if (match) {
      return syntaxRefusal(show ? `${name} ("${match[0]}")` : name)
    }
  }
  const word = unquoted.split(/[ \t]+/).find((part) => part && !PLAIN_WORD.test(part))
  return syntaxRefusal(`"${word ?? command}"`)
}

const GH_JSON_FIELDS_RE = /^[A-Za-z][A-Za-z0-9_]*(?:,[A-Za-z][A-Za-z0-9_]*)*$/

function isSafeGhJsonFieldList(parts: readonly Word[], index: number): boolean {
  const prev = index > 0 ? parts[index - 1] : undefined
  const prog = parts[0]
  return Boolean(
    prog &&
      !prog.quoted &&
      prog.text === 'gh' &&
      prev &&
      !prev.quoted &&
      prev.text === '--json' &&
      GH_JSON_FIELDS_RE.test(parts[index]!.text)
  )
}

/** Words PowerShell would pass differently from how they read: splatting, arrays, and values
 *  Windows PowerShell 5.1 re-quotes into other arguments. */
export function powerShellWordRefusal(parts: readonly Word[]): string | null {
  for (let index = 0; index < parts.length; index += 1) {
    const { text, quoted } = parts[index]!
    if (quoted && text.includes('"')) {
      return syntaxRefusal("a double quote inside 'single quotes' in PowerShell")
    }
    if (quoted && (text === '' || text.endsWith('\\'))) {
      return syntaxRefusal(`'${text}' (empty or ending in \\) in PowerShell`)
    }
    if (!quoted && text.startsWith('@')) {
      return syntaxRefusal(`"${text}" (splatting in PowerShell)`)
    }
    if (!quoted && text.includes(',') && !isSafeGhJsonFieldList(parts, index)) {
      return syntaxRefusal(
        `"${text}" (an array in PowerShell; repeat the flag per value, as in --json a --json b)`
      )
    }
  }
  return null
}

/** On Windows a bare name may resolve to a `.cmd` or `.bat` launcher, which cmd.exe re-parses,
 *  from PowerShell or Git Bash: a quoted `&`, `|`, `<`, `>` or `^` reaches it as an operator,
 *  `%VAR%` and `!VAR!` expand, and a value without a space arrives unquoted, so `,` or `;` split it. */
export function windowsLauncherWordRefusal(parts: readonly Word[]): string | null {
  for (let index = 0; index < parts.length; index += 1) {
    const { text, quoted } = parts[index]!
    if (quoted && /[&|<>^%!]/.test(text)) {
      return syntaxRefusal(`'${text}' (cmd.exe reads & | < > ^ % ! even in quotes on Windows)`)
    }
    if (quoted && /[,;]/.test(text) && !/[ \t]/.test(text) && !isSafeGhJsonFieldList(parts, index)) {
      return syntaxRefusal(
        `'${text}' (cmd.exe splits a value at , or ; when it has no space; repeat the flag per value, as in --json a --json b)`
      )
    }
  }
  return null
}
