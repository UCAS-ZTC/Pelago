// A program that is started with nothing to run (`python`, `bash`, `ssh host`) waits for what is typed into it. One yes
// for the start would then stand for everything typed later, so an employee whose engine can type gives the work along
// with the start instead. `python a.py`, `bash -c "..."` and `ssh host "ls"` are judged as before.
import { commandReadings, type ShellCommand } from '../pelago-direct/pelago-direct-command-words'
import { programName } from '../pelago-direct/pelago-direct-command-nesting'
import { serverCommandOf } from '../pelago-direct/pelago-direct-page-server-command'
import { partsOf, type EmployeeActionRequest } from './employee-action'

type Started = { program: string; args: readonly string[] }
/** How a program shows that it has something to run. `null` for `least`: no plain word is ever enough. */
type Needs = {
  /** Options that take the next word with them. */
  values?: RegExp
  /** Options that are the work themselves, or only print something. */
  runs?: RegExp
  /** Options after which it waits for typing all the same. */
  waits?: RegExp
  /** So many plain words are needed; 1 when left out. */
  least?: number | null
  /** Plain words that open a prompt of their own, such as `node inspect`. */
  prompts?: RegExp
}

const ABOUT = /^(?:--?version|--?help|-\?|\/\?)$/
const NEEDS: readonly (readonly [RegExp, Needs])[] = [
  [
    /^(?:python[\d.]*w?|pypy[\d.]*|py)$/,
    {
      values: /^(?:-[WX]|--check-hash-based-pycs)$/,
      runs: /^-[bBdEIOPqRsSuvx]*[cmVh]|^(?:-0p?|--list)$/,
      waits: /^-[bBdEIOPqRsSuvx]*i$/,
      prompts: /^(?:pdb|ipdb|code|asyncio|IPython|ptpython|bpython)$/
    }
  ],
  [/^(?:irb|pry|bpython|ptpython|jshell|ghci|gdb|lldb|pdb|ipdb|telnet)$/, { runs: /^--?batch$/, least: null }],
  [/^ipython[\d.]*$/, { runs: /^-c|^-m$/, waits: /^-i$/ }],
  [
    /^(?:node|nodejs|tsx|ts-node)$/,
    {
      values: /^(?:-r|-C|--require|--import|--loader|--experimental-loader|--env-file|--conditions)$/,
      runs: /^(?:-e|-p|-pe|-v|-h|--eval|--print|--test|--run)(?:=|$)/,
      waits: /^(?:-i|--interactive)$/,
      prompts: /^(?:inspect|debug)$/
    }
  ],
  [/^deno$/, { prompts: /^repl$/ }],
  [/^bun$/, { prompts: /^repl$/, least: 0 }],
  [/^php[\d.]*$/, { values: /^-[dczt]$/, runs: /^-[rfSimlvh]/, waits: /^(?:-a|--interactive)$/ }],
  [/^(?:ruby|perl|lua|luajit|julia)[\d.]*$/, { values: /^-[IrCK]$/, runs: /^-(?:\w*[eE]|[vh]$)/, waits: /^-i$/ }],
  [
    /^(?:sh|bash|zsh|dash|ksh|fish)$/,
    { values: /^(?:[-+][oO]|--rcfile|--init-file)$/, runs: /^-[a-z]*c[a-z]*$/, waits: /^-[a-z]*s[a-z]*$/ }
  ],
  [/^sqlite3?$/, { values: /^-(?:separator|cmd|init|nullvalue|newline|mmap|vfs|maxsize)$/, waits: /^-interactive$/, least: 2 }],
  [/^psql$/, { runs: /^(?:-[qtAXx]*[cflV]|--(?:command|file|list)(?:=|$))/, least: null }],
  [/^(?:mysql|mariadb)$/, { runs: /^(?:-e|-V$|--execute(?:=|$))/, least: null }],
  [
    /^redis-cli$/,
    {
      values: /^(?:-[hpansuri]|--user|--pass|--cacert|--cert|--key)$/,
      runs: /^--(?:scan|bigkeys|memkeys|hotkeys|stat|latency\S*|rdb|cluster|eval|functions-rdb)$/
    }
  ],
  [/^(?:mongo|mongosh)$/, { runs: /^(?:-f|--eval|--file)(?:=|$)/, least: null }],
  [/^ftp$/, { runs: /^-s:/i, least: null }],
  [/^lftp$/, { runs: /^-[cf]$/, least: null }],
  [/^sftp$/, { values: /^-[BcDFiJloPRSs]$/, runs: /^-b$/, prompts: /^[^:]+:?$/ }],
  [/^(?:nc|ncat|netcat)$/, { runs: /^-(?:\w*z|h$)/, least: null }],
  [/^su$/, { runs: /^(?:-c|--command(?:=|$))/, least: null }]
]

/** Programs that start the one named after their own options; the options that take the next word with them. */
const NONE = /(?!)/
const STARTERS: Readonly<Record<string, RegExp | undefined>> = {
  winpty: NONE, unbuffer: NONE, setsid: NONE, nohup: NONE, rlwrap: /^-[abcfHPqSstw]$/, exec: /^-a$/, time: /^-[fo]$/,
  nice: /^-n$/, stdbuf: /^-[ioe]$/, timeout: /^-[ks]$/, env: /^-[uCS]$/, sudo: /^-[ugpCDhRTU]$/, doas: /^-[uC]$/
}
const PROJECT_RUNNERS_RE = /^(?:uv|poetry|pipenv|pdm|conda)$/
const PACKAGE_RUNNERS_RE = /^(?:npx|pnpx|bunx)$/
const RUNNER_VALUES = /^(?:-[np]|--(?:name|with|python|package))$/
const CONTAINERS = new Set(['docker', 'podman', 'nerdctl', 'docker-compose', 'kubectl', 'oc'])
const CONTAINER_VALUES =
  /^(?:-[ewuvpnhmlc]|--(?:env|env-file|workdir|user|volume|publish|name|network|hostname|memory|cpus|mount|platform|label|entrypoint|namespace|container|context|file|project-name|index))$/
const SSH_VALUES = /^-[BbcDEeFIiJLlmOopQRSWw]$/
const SSH_RUNS_RE = /^-(?:[a-zA-Z]*[NVGQ]|[QOW])$/
/** Only git answers there; it gives nobody a shell. */
const GIT_HOST_RE = /^git@/i

/** The words that are no options and no values of options, with the place of the first. */
function plainWords(args: readonly string[], values?: RegExp): { words: string[]; first: number } {
  const words: string[] = []
  let first = -1
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!
    if (arg === '--') {
      words.push(...args.slice(index + 1))
      first = first === -1 ? index + 1 : first
      break
    }
    if (values?.test(arg)) {
      index += 1
    } else if (arg !== '' && (arg === '-' || !/^[-+]/.test(arg))) {
      words.push(arg)
      first = first === -1 ? index : first
    }
  }
  return { words, first }
}

const rest = (args: readonly string[], at: number): Started | null =>
  at < 0 || args[at] === undefined ? null : { program: programName(args[at]), args: args.slice(at + 1) }

function waitsByNeeds({ args }: Started, needs: Needs): boolean {
  const { words, first } = plainWords(args, needs.values)
  // What stands behind the script belongs to the script.
  const own = needs.least === undefined && first !== -1 ? args.slice(0, first) : args
  const module = own.findIndex((arg) => /^-\w*m$/.test(arg))
  if (module !== -1 && needs.prompts?.test(args[module + 1] ?? '')) {
    return true
  }
  const runs = own.some((arg) => needs.runs?.test(arg))
  if (own.some((arg) => ABOUT.test(arg)) || (runs && !own.some((arg) => needs.waits?.test(arg)))) {
    return false
  }
  return (
    own.some((arg) => needs.waits?.test(arg)) ||
    needs.least === null ||
    words.length < (needs.least ?? 1) ||
    words[0] === '-' ||
    needs.prompts?.test(words[0]!) === true
  )
}

function windowsShellWaits({ program, args }: Started): boolean {
  const options = args.map((arg) => arg.toLowerCase())
  if (program === 'cmd') {
    return !options.some((arg) => /^\/{1,2}(?:c|\?)/.test(arg))
  }
  const given = options.findIndex((arg) => /^[-/](?:c|f|e[cn]?)[a-z]*$/.test(arg) && !/^[-/](?:ex|ep|config)/.test(arg))
  const { words } = plainWords(options, /^[-/](?:ex\w*|ep|w\w*|o\w*|in\w*|config\w*|v\w*|settings\w*)$/)
  return (
    options.some((arg) => /^[-/]noe/.test(arg)) ||
    (given === -1
      ? words.length === 0 && !/^(?:--?(?:v|version|h|help|\?)|\/\?)$/.test(options.at(-1) ?? '')
      : options[given + 1] === '-')
  )
}

function containerWaits({ program, args }: Started, depth: number): boolean {
  const verb = args.findIndex((arg) => /^(?:exec|run|attach)$/.test(arg))
  if (verb === -1 || args[verb] === 'attach') {
    return verb !== -1
  }
  const isCompose = program === 'docker-compose' || args.slice(0, verb).includes('compose')
  const after = args.slice(verb + 1)
  // The first plain word is the container; what follows runs in it.
  const { first } = plainWords(after, CONTAINER_VALUES)
  const own = first === -1 ? after : after.slice(0, first)
  const divider = after.indexOf('--')
  const before = divider === -1 ? own : after.slice(0, divider)
  const takesInput = isCompose
    ? !own.some((arg) => /^-\w*T/.test(arg))
    : before.some((arg) => /^(?:-[it]*i[it]*|--interactive(?:=true)?|--stdin)$/.test(arg))
  const inner = rest(after, divider === -1 ? first + 1 : divider + 1)
  return takesInput && waitsInside(inner, depth, args[verb] === 'run' && !isCompose)
}

function wslWaits(args: readonly string[], depth: number): boolean {
  const takesValue = /^(?:-[du]|--(?:distribution|user|cd|shell-type))$/
  const at = args.findIndex(
    (arg, index) => /^(?:-e|--exec|--)$/.test(arg) || (!arg.startsWith('-') && !takesValue.test(args[index - 1] ?? ''))
  )
  if (at === -1) {
    return !args.some((arg) => arg.startsWith('-') && !takesValue.test(arg) && arg !== '--system')
  }
  return waitsInside(rest(args, args[at]!.startsWith('-') ? at + 1 : at), depth, true)
}

/** True when the program waits for what is typed. */
function waits(started: Started, depth = 0): boolean {
  const { program, args } = started
  if (depth > 5) {
    return true
  }
  const values = STARTERS[program]
  if (values) {
    const { first } = plainWords(args, values)
    const from = first === -1 ? args.length : first
    const at = args.findIndex((arg, index) => index >= from && !/^\w+=/.test(arg) && !/^\d[\d.]*[smhd]?$/.test(arg))
    const opensShell = /^(?:sudo|doas)$/.test(program) && args.some((arg) => /^-\w*[is]$|^--(?:login|shell)$/.test(arg))
    return waitsInside(rest(args, at), depth, opensShell)
  }
  if (PROJECT_RUNNERS_RE.test(program) || PACKAGE_RUNNERS_RE.test(program)) {
    const run = PACKAGE_RUNNERS_RE.test(program) ? 0 : args.indexOf('run') + 1
    const after = args.slice(run)
    const isRun = run > 0 || PACKAGE_RUNNERS_RE.test(program)
    return isRun && waitsInside(rest(after, plainWords(after, RUNNER_VALUES).first), depth, false)
  }
  if (CONTAINERS.has(program)) {
    return containerWaits(started, depth)
  }
  switch (program) {
    case 'script': {
      const line = args.findIndex((arg) => /^-\w*c$|^--command$/.test(arg))
      return line === -1
        ? waitsInside(rest(plainWords(args).words, 1), depth, true)
        : typedProgramOf(args[line + 1] ?? '') !== null
    }
    case 'expect':
      return args.every((arg) => /^-i?$/.test(arg))
    case 'wsl':
      return wslWaits(args, depth)
    case 'ssh': {
      const { words, first } = plainWords(args, SSH_VALUES)
      return words.length > 1
        ? typedProgramOf(args.slice(first + 1).join(' ')) !== null
        : words.length === 1 && !GIT_HOST_RE.test(words[0]!) && !args.some((arg) => SSH_RUNS_RE.test(arg))
    }
    case 'cmd':
    case 'powershell':
    case 'pwsh':
      return windowsShellWaits(started)
    default: {
      const needs = NEEDS.find(([name]) => name.test(program))?.[1]
      return needs !== undefined && waitsByNeeds(started, needs)
    }
  }
}

const waitsInside = (inner: Started | null, depth: number, whenEmpty: boolean): boolean =>
  inner === null ? whenEmpty : waits(inner, depth + 1)

/** It reads what the command itself gives it: a pipe, a file or a text on the spot. */
function isFed(command: ShellCommand, line: string): boolean {
  return (
    /(?:^|[^|])\|&?$/.test(command.before) ||
    command.code.length > 0 ||
    (command.targets.length > 0 && /(?:^|[^<])<(?![<&])\s*\S/.test(line))
  )
}

/** The program in this line that would wait for typing; null when each has its work with it. */
export function typedProgramOf(line: string): string | null {
  // `command -v python` only says where it is.
  const source = line.replace(/\bcommand\s+-[vV]\s+\S+/g, 'true')
  for (const { commands } of commandReadings(source)) {
    const found = commands.find((command) => waits(command) && !isFed(command, source))
    if (found) {
      return found.program
    }
  }
  return null
}

/** They can type into a program that runs already. Codex cannot, nor can Pelago Direct. */
const TYPING_ENGINES: ReadonlySet<string> = new Set(['Antigravity'])

/** A web server or a tunnel has rules of its own, which name a better way or ask the owner. */
const waitsFor = (command: string, cwd = '.'): string | null =>
  serverCommandOf(command, cwd, '.') === null ? typedProgramOf(command) : null

export function typedStartRefusal({ engine, action }: Pick<EmployeeActionRequest, 'engine' | 'action'>): string | null {
  const program = TYPING_ENGINES.has(engine)
    ? partsOf(action).map((part) => (part.kind === 'command' ? waitsFor(part.command, part.cwd) : null)).find(Boolean)
    : null
  return program
    ? `\`${program}\` was not started: as written it waits for typed text, and nobody could check what is typed. ` +
        'Give the work along with the start: write the steps into a script file and run that (python work.py), or use ' +
        'one command (python -c "...", bash -c "...", ssh host "command", sqlite3 file.db "SQL").'
    : null
}
