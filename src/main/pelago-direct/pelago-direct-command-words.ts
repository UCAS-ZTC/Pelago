// What a command line starts: every program with its arguments, also inside `bash -c`, `$(...)`, `xargs` and code
// that runs commands. It recognizes how people write commands; it is not a full parser for any shell.
import {
  codeRunsLines,
  commitMessages,
  isShell,
  nestedLines,
  programName,
  type NestedLine
} from './pelago-direct-command-nesting'
import {
  LITERAL_DOLLAR,
  type RawCommand,
  readShell,
  type ShellEscape,
  type ShellWord,
  type TextSpan
} from './pelago-direct-shell-reader'
import { contentOf, PRINTERS } from './pelago-direct-command-data'

export type ShellCommand = {
  /** What stands between this command and the one before it, such as `&&` or `|`. */
  before: string
  /** Lower case, without folder and extension; empty when nothing is started. */
  program: string
  /** The arguments, with quotes removed and known variables filled in. */
  args: string[]
  /** The program with its folder, and values given to variables. */
  values: string[]
  /** Files it reads or writes by redirection. */
  targets: string[]
  /** Text given on the spot that is run or read as code; plain content is left out. */
  code: string[]
  /** It only passes on text that stands in the command. */
  isText: boolean
  /** It reads such text from the pipe before it. */
  receivesText: boolean
  /** It gives a variable another value than before; which one a later line uses cannot be told. */
  changesVariable?: boolean
}
/** Files that hold data and are no program, whoever opens them. */
const DATA_FILE_RE = /\.(?:txt|log|md|json|jsonl|csv|tsv|xml|ya?ml|docx?|xlsx?|pptx?|pdf|png|jpe?g)$/i

/** The program as it was written, with its folder. A line that only sets a variable starts none, yet what it names
 *  may be started by a later line that cannot be followed, so only a data file (`$p='notes.txt'`) is left out. */
export function startedProgram(command: ShellCommand): string {
  const last = command.values.at(-1)
  const namesData = command.program === '' && last !== undefined && DATA_FILE_RE.test(last)
  return namesData && !command.changesVariable ? '' : (last ?? command.program)
}

export type CommandReading = {
  commands: ShellCommand[]
  /** The line without comments, commit messages, search patterns and file content, whose words are no commands. */
  text: string
}
type Variables = Map<string, string | null>
type Context = { source: string; variables: Variables; escape: ShellEscape; depth: number }
type BuiltCommand = ShellCommand & { raw: RawCommand; data: TextSpan[] }

const MAX_NESTED_COMMANDS = 3
/** Longer values are not filled in, so that doubling a variable again and again stays harmless. */
const MAX_VALUE_LENGTH = 400
/** Words before the program that is really started. */
const LEADING_WORDS = new Set([
  'if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', 'try', 'return', 'time', 'nohup', 'exec',
  'command', 'builtin', 'call', 'env', 'xargs', 'timeout', 'nice', 'stdbuf'
])
const SETTERS = new Set(['export', 'set', 'local', 'declare', 'readonly', 'typeset'])
const ASSIGNMENT_RE = /^(\$)?(?:env:)?(\w+)(\+)?=(.*)$/is

function fillIn(text: string, variables: Variables): string {
  return text.replace(
    /\$(?:env:)?([a-z_]\w*)/gi,
    (whole, name: string) => variables.get(name.toLowerCase()) ?? whole
  )
}

/** True when it had another value before. */
function remember(variables: Variables, name: string, value: string | null): boolean {
  const key = name.toLowerCase()
  const known = variables.get(key)
  // Two different values: which one counts depends on what runs.
  const isSettled = known === undefined || known === value
  variables.set(key, isSettled && value !== null && value.length <= MAX_VALUE_LENGTH ? value : null)
  return !isSettled
}

/** Splits off the variables that are set, and finds the word that names the program. */
function startOf(
  words: readonly ShellWord[],
  { source, variables }: Context
): { values: string[]; first: string; index: number; changesVariable: boolean } {
  const values: string[] = []
  let changesVariable = false
  let first = ''
  let lastLeading = ''
  let index = 0
  for (; index < words.length; index += 1) {
    const { text: word, start } = words[index]!
    const assigned = ASSIGNMENT_RE.exec(word)
    if (assigned) {
      const [, dollar, name, plus, value] = assigned
      const isText = /["']/.test(source[start + word.length - value!.length] ?? '')
      // `X=1 npm test` sets a variable first; `$x=npm test` stores what npm prints.
      if (dollar && value && !isText && !/^[\d$-]/.test(value)) {
        remember(variables, name!, null)
        first = value
        break
      }
      changesVariable = remember(variables, name!, plus ? null : fillIn(value!, variables)) || changesVariable
      values.push(value!)
    } else if (/^\$[\w:]+$/.test(word) && /^\+?=$/.test(words[index + 1]?.text ?? '')) {
      const value = words[index + 2]
      const isText = value !== undefined && words.length === index + 3 && (value.quoted || !/^[a-z]/i.test(value.text))
      changesVariable =
        remember(
          variables,
          word.replace(/^\$(?:env:)?/i, ''),
          isText && words[index + 1]!.text === '=' ? fillIn(value.text, variables) : null
        ) || changesVariable
      if (isText) {
        values.push(value.text)
        index = words.length
        break
      }
      index += 1
    } else if (LEADING_WORDS.has(word.toLowerCase())) {
      lastLeading = word
    } else if (!lastLeading || !/^(?:-.*|\d+[a-z]?|\{\})$/i.test(word)) {
      first = word
      break
    }
  }
  return { values, first: first || (/^env$/i.test(lastLeading) ? lastLeading : ''), index, changesVariable }
}

function build(raw: RawCommand, context: Context): BuiltCommand {
  const { variables } = context
  const start = startOf(raw.words, context)
  const { values, index } = start
  // PowerShell passes on a text that stands alone.
  const isBareText = raw.bodies.length > 0 && raw.words.length === 1 && raw.words[0]!.quoted
  const first = isBareText ? '' : start.first
  const program = programName(fillIn(first, variables))
  const rest = raw.words.slice(index + 1)
  const messages = program === 'git' ? commitMessages(rest) : []
  const args = rest
    .filter((word) => !messages.includes(word))
    .map(({ text }) => fillIn(text, variables))
  if (SETTERS.has(program)) {
    for (const arg of args) {
      const assigned = ASSIGNMENT_RE.exec(arg)
      if (assigned) {
        remember(variables, assigned[2]!, assigned[4]!)
      }
    }
  }
  if (program === 'for' || program === 'foreach') {
    remember(variables, (args[0] ?? '').replace(/^\$/, ''), null)
  }
  return {
    before: raw.before,
    program,
    args,
    values: [...values.map((value) => fillIn(value, variables)), ...(first ? [fillIn(first, variables)] : [])],
    targets: raw.targets.map((target) => fillIn(target, variables)),
    code: raw.bodies.map(({ text }) => text),
    isText:
      isBareText ||
      (program === 'cat' && args.length === 0 && raw.bodies.length > 0) ||
      (PRINTERS.has(program) && raw.inner.length === 0 && !args.some((arg) => arg.includes('$'))),
    receivesText: false,
    ...(start.changesVariable ? { changesVariable: true } : {}),
    raw,
    data: raw.inner.length === 0 ? messages : []
  }
}

/** Commands of one level, each followed by the commands it starts itself. */
function readCommands(raws: readonly RawCommand[], context: Context, data: TextSpan[]): ShellCommand[] {
  const built = raws.map((raw) => build(raw, context))
  return built.flatMap((command, index) => {
    const found = [command]
    const { raw } = command
    const span = { start: raw.words[0]?.start ?? 0, end: raw.words.at(-1)?.end ?? 0 }
    data.push(...command.data)
    const content = raw.inner.length > 0 ? 'code' : contentOf(command, built.slice(index + 1))
    if (content === 'given' || content === 'all') {
      command.code = []
      data.push(...raw.bodies, ...(content === 'all' ? [span] : []))
    }
    const lines: NestedLine[] = nestedLines(raw.words, command, context.escape)
    const isScript = content === 'script' || isShell(command.program)
    const isPrinted = content !== 'all' && PRINTERS.has(command.program)
    lines.push(
      ...[...command.code, ...(isPrinted ? command.args : [])].flatMap((text) =>
        isScript ? [{ text }] : codeRunsLines(text)
      )
    )
    const inner = readCommands(raw.inner, context, data)
    const nested =
      context.depth >= MAX_NESTED_COMMANDS
        ? []
        : lines.flatMap(({ text, escape }) => readNested(text, escape ?? context.escape, context))
    // A folder entered inside is left again.
    const next = built[index + 1]
    if (next) {
      next.receivesText = command.isText
      next.before = inner.length + nested.length > 0 ? `)${next.before}` : next.before
    }
    return [...found, ...inner, ...nested]
  })
}

function readNested(line: string, escape: ShellEscape, context: Context): ShellCommand[] {
  const source = line.replaceAll(LITERAL_DOLLAR, '$')
  const { commands } = readShell(source, escape)
  return readCommands(
    commands,
    { source, escape, variables: new Map(context.variables), depth: context.depth + 1 },
    []
  )
}

/** The ways a shell can understand this line; none when no shell would accept it as it stands. */
export function commandReadings(command: string): CommandReading[] {
  const source = command.replace(/\$\((?:pwd|get-location)\)/gi, '$$PWD')
  const escapes: ShellEscape[] = /[\\\x60^]/.test(source) ? ['\\', '\x60'] : ['\\']
  return escapes.flatMap((escape) => {
    const { commands: raws, comments, complete } = readShell(source, escape)
    if (!complete) {
      return []
    }
    const data: TextSpan[] = [...comments]
    const commands = readCommands(raws, { source, escape, variables: new Map(), depth: 0 }, data)
    let text = source
    for (const { start, end } of data) {
      text = text.slice(0, start) + ' '.repeat(end - start) + text.slice(end)
    }
    return [{ commands, text }]
  })
}

/** Arguments that name something: no options and no option values. */
export function namedArguments(
  args: readonly string[],
  optionsWithValue: ReadonlySet<string> = new Set()
): string[] {
  const named: string[] = []
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!
    if (optionsWithValue.has(arg)) {
      index += 1
    } else if (!arg.startsWith('-')) {
      named.push(arg)
    }
  }
  return named
}
