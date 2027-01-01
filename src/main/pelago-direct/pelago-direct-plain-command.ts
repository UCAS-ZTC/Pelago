// One command that can be read to its end: a single program, every word of it written out, nothing piped, nested or
// filled in while it runs. Only such a command is judged by what it does; any other can be written more plainly.
import { commandReadings, type ShellCommand } from './pelago-direct-command-words'
import { isCodeProgram, isShell, programName } from './pelago-direct-command-nesting'
import { withReadableDrivePaths } from './pelago-direct-command-quotes'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'

export type PlainCommand = {
  program: string
  args: string[]
  /** As the owner reads it. */
  line: string
  cmd: ShellCommand
}

const LONGEST = 400
/** They start another program, or hide what runs. */
const STARTS_OTHERS_RE =
  /^(?:env|nohup|time|timeout|nice|stdbuf|xargs|exec|command|builtin|sudo|doas|runas|su|watch|parallel|setsid|busybox|trap|eval|iex|invoke-expression|mshta|cscript|wscript|osascript|rundll32|regsvr32|start|start-process|saps|alias|set-alias|sal|new-alias|nal|source|\.|awk|gawk|mawk|nawk|sed|php|ssh)$/
/** A script by its path: what it does stands in the file, not in the command. */
const SCRIPT_RE = /[\\/]|\.(?:sh|bash|zsh|ps1|psm1|bat|cmd|py|js|mjs|cjs|ts|rb|pl|vbs|wsf)$/i
/** `env:TOKEN`, `HKLM:` and `cert:` are places of PowerShell's own, not files. */
const POWERSHELL_PLACE_RE = /^(?:-\w+:)?(?:(?:env|variable|function|alias|cert|hk\w+|wsman|registry):|.*::)/i
const HARMLESS_REDIRECT_RE = /(?:\s+(?:2>\s?(?:\/dev\/null|nul|\$null|&1)|2>&1))+\s*$/i

export function plainCommandOf(command: string): PlainCommand | null {
  const line = command.trim().replace(HARMLESS_REDIRECT_RE, '')
  if (line.length > LONGEST || line.startsWith('\\')) {
    return null
  }
  // `HKCU\Software\X` and `sub\a.txt` are names; a backslash before a quote or a space is not.
  const readable = withReadableDrivePaths(line).replace(/\\(?=[\p{L}\p{N}_.-])/gu, '/')
  const words = tokenizeStrictSingleCommand(readable)?.map(({ text }) => text)
  // However the shell takes a backslash, it has to stay one command of the same program.
  const readings = [...commandReadings(readable), ...commandReadings(line)].map(({ commands }) =>
    commands.filter(({ program }) => program !== '')
  )
  const cmd = readings[0]?.[0]
  if (
    !words?.[0] ||
    !cmd ||
    readings.some(
      ([only, ...more]) =>
        only?.program !== cmd.program ||
        more.length > 0 ||
        only.targets.length > 0 ||
        only.changesVariable === true
    ) ||
    programName(words[0]) !== cmd.program ||
    STARTS_OTHERS_RE.test(cmd.program) ||
    SCRIPT_RE.test(words[0]) ||
    words.some((word) => POWERSHELL_PLACE_RE.test(word)) ||
    isShell(cmd.program) ||
    (isCodeProgram(cmd.program) && !startsWebServer(words))
  ) {
    return null
  }
  return { program: cmd.program, args: words.slice(1), line: line.replace(/\s+/g, ' '), cmd }
}

/** `python -m http.server`: no code of the employee's, a program that others can reach. */
export const startsWebServer = (words: readonly string[]): boolean =>
  words[1] === '-m' && words[2] === 'http.server'
