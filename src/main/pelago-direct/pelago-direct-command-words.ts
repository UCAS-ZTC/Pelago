// Splits a shell command into the programs it starts and their arguments, for PowerShell, sh and cmd alike.
// It recognizes how people write commands; it is not a full parser for any of the three.

export type ShellCommand = {
  /** What stands between this command and the one before it, such as `&&` or `|`. */
  before: string
  /** Lower case, without folder and extension; empty when nothing is started. */
  program: string
  /** The arguments, with quotes removed. */
  args: string[]
}

const MAX_NESTED_COMMANDS = 3
/** What follows is a command line itself; the first group only behind a shell, as `python -c` takes Python. */
const SHELL_RUN_OPTION_RE = /^(?:-\w*c|\/[ck]|-command)$/i
const RUN_WORD_RE = /^(?:-exec|-execdir|-ok|eval|iex|invoke-expression)$/i
const SHELL_PROGRAMS = new Set(['sh', 'bash', 'zsh', 'dash', 'cmd', 'powershell', 'pwsh', 'wsl'])
/** Words before the program that is really started. */
const LEADING_WORDS = new Set([
  'if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', 'try', 'return', 'time', 'nohup', 'exec',
  'command', 'builtin', 'call', 'start', 'start-process', 'env', 'xargs', 'timeout', 'nice', 'stdbuf'
])
const ASSIGNMENT_RE = /^(\$)?[\w:]+=(.*)$/s
const COMMIT_MESSAGE_RE =
  /(\bgit\b[^;&|\n"']*\s(?:commit|tag|merge|notes)\b[^;&|\n]*?\s(?:-[a-z]*m|--message)(?:=|\s+|(?=["'])))(?:"[^"$\x60\\]*"|'[^']*')/i

/** Without literal commit messages, whose words are not commands. */
export function withoutCommitMessages(command: string): string {
  let text = command
  for (let i = 0; i < 5; i += 1) {
    const next = text.replace(COMMIT_MESSAGE_RE, '$1MESSAGE')
    if (next === text) {
      break
    }
    text = next
  }
  return text
}

function programName(word: string): string {
  return word
    .replace(/^.*[\\/]/s, '')
    .toLowerCase()
    .replace(/\.(?:exe|cmd|bat|ps1|com|sh)$/, '')
}

function toCommand(before: string, words: readonly string[]): ShellCommand {
  let index = 0
  let afterLeadingWord = false
  let first = ''
  for (; index < words.length; index += 1) {
    const word = words[index]!
    const assigned = ASSIGNMENT_RE.exec(word)
    if (assigned) {
      // `X=1 npm test` sets a variable first; `$x=npm test` stores what npm prints.
      if (assigned[1] && assigned[2]) {
        first = assigned[2]
        break
      }
    } else if (/^\$[\w:]+$/.test(word) && words[index + 1] === '=') {
      index += 1
    } else if (LEADING_WORDS.has(word.toLowerCase())) {
      afterLeadingWord = true
    } else if (!afterLeadingWord || !/^(?:-.*|\d+[a-z]?)$/i.test(word)) {
      first = word
      break
    }
  }
  return { before, program: programName(first), args: words.slice(index + 1) }
}

/** Every program the command starts, in order; a command line handed to another shell follows its shell. */
export function shellCommands(command: string, depth = 0): ShellCommand[] {
  const found: ShellCommand[] = []
  let words: string[] = []
  let word = ''
  let started = false
  let quote = ''
  let before = ''
  let nested: string[] = []
  const endWord = (): void => {
    if (started) {
      words.push(word)
    }
    word = ''
    started = false
  }
  const endCommand = (): void => {
    endWord()
    if (words.length > 0) {
      const current = toCommand(before, words)
      found.push(current)
      const shell = words.findIndex((entry) => SHELL_PROGRAMS.has(programName(entry)))
      const option = words.findIndex(
        (entry, index) =>
          RUN_WORD_RE.test(entry) || (shell !== -1 && index > shell && SHELL_RUN_OPTION_RE.test(entry))
      )
      if (option !== -1) {
        nested.push(words.slice(option + 1).join(' '))
      } else if (SHELL_PROGRAMS.has(current.program)) {
        nested.push(...current.args.filter((entry) => /\s/.test(entry)))
      }
      if (depth < MAX_NESTED_COMMANDS) {
        for (const line of nested) {
          found.push(...shellCommands(line, depth + 1))
        }
      }
      // A folder entered inside is left again.
      before = nested.length > 0 ? ')' : ''
    }
    words = []
    nested = []
  }
  const text = command.replace(/(?<=\w)[\x60^](?=\w)/g, '').replace(/\$\{([\w:]+)\}/g, '$$$1')
  let quotedText = ''
  for (const char of text) {
    if (quote) {
      if (char !== quote) {
        word += char
        quotedText += char
        continue
      }
      // `"$(git push)"` runs what stands inside; so does a quoted line inside a line for another shell.
      if ((quote === '"' && /\$\(|\x60/.test(quotedText)) || (depth > 0 && /\s/.test(quotedText))) {
        nested.push(quotedText)
      }
      quote = ''
    } else if (char === '"' || char === "'") {
      quote = char
      quotedText = ''
      started = true
    } else if (/[;&|(){}\x60\n]/.test(char)) {
      endCommand()
      before += char
    } else if (/\s/.test(char)) {
      endWord()
    } else {
      word += char
      started = true
    }
  }
  endCommand()
  return found
}

/** Arguments that name something: no options, option values, or redirections. */
export function namedArguments(
  args: readonly string[],
  optionsWithValue: ReadonlySet<string> = new Set()
): string[] {
  const named: string[] = []
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!
    if (/^\d*[<>]+$/.test(arg) || optionsWithValue.has(arg)) {
      index += 1
    } else if (!arg.startsWith('-') && !/^\d*[<>]/.test(arg)) {
      named.push(arg)
    }
  }
  return named
}
