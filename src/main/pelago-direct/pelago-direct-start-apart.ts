// A step that starts a program and lets go of it: `Start-Process`, `start /b`, `nohup x &`, `Start-Job`, `Popen`. Nobody
// could see or end such a program later. There is one way to let something run on, on every engine: start it as a plain
// command; the engine lets it go on in the background, and the employee is told here when it ends.
import { resolve } from 'node:path'
import { programName } from './pelago-direct-command-nesting'
import { commandReadings, type ShellCommand } from './pelago-direct-command-words'

const APART_RE = /^(?:start-process|saps|start)$/
const LETS_GO_RE = /^\s*(?:nohup|setsid)\b|(?:^|[^&>])&\s*(?:disown\b.*)?$/
const JOB_RE = /^(?:start-job|start-threadjob|sajb)$/
const PARAMETER_RE =
  /^-(?:filepath|argumentlist|args|workingdirectory|windowstyle|passthru|nonewwindow|wait|verb|redirectstandard\w+|credential|loaduserprofile|usenewenvironment|environment)$/i
const SWITCH_RE = /^-(?:passthru|nonewwindow|wait|loaduserprofile|usenewenvironment)$/i
/** Opening a page or a document is another matter. */
const OPENED_RE = /^https?:\/\/|\.(?:html?|pdf|docx?|xlsx?|pptx?|txt|md|csv|png|jpe?g)$/i

export type StartedApart = { program: string; args: string[]; folder: string }

/** What `Start-Process python -ArgumentList '-m','http.server'` and `start /b python -m http.server` start. */
export function startedApart(args: readonly string[], folder: string): StartedApart | null {
  const words: string[] = []
  let program = ''
  let dir = folder
  let parameter = ''
  for (const arg of args) {
    if (PARAMETER_RE.test(arg)) {
      parameter = SWITCH_RE.test(arg) ? '' : arg.toLowerCase()
    } else if (/^-(?:argumentlist|args)$/.test(parameter)) {
      // A list goes on until the next parameter.
      words.push(...arg.split(/[,\s]+/).filter(Boolean))
    } else if (parameter === '-workingdirectory') {
      dir = resolve(folder, arg)
      parameter = ''
    } else if (parameter !== '' && parameter !== '-filepath') {
      parameter = ''
    } else if (program !== '') {
      words.push(...arg.split(/[,\s]+/).filter(Boolean))
    } else if (arg !== '' && !/^\/\w+$/.test(arg)) {
      program = programName(arg)
      parameter = ''
    }
  }
  return program === '' ? null : { program, args: words, folder: dir }
}

const word = (text: string): string => (/[^\w./:=@+\\-]/.test(text) ? `"${text}"` : text)
const SAME = 'the same program with its arguments'

function plainOf({ program, args }: ShellCommand, command: string): string | null {
  if (APART_RE.test(program) && !args.some((arg) => /^(?:-wait|\/wait)$/i.test(arg) || OPENED_RE.test(arg))) {
    // `-WorkingDirectory` comes back as a change of folder in front.
    const started = startedApart(args, '/')
    const folder = args[args.findIndex((arg) => /^-workingdirectory$/i.test(arg)) + 1]
    const isFolderNamed = args.some((arg) => /^-workingdirectory$/i.test(arg)) && folder !== undefined
    const line = started ? [started.program, ...started.args].map(word).join(' ') : SAME
    return isFolderNamed && started ? `cd ${word(folder)}; ${line}` : line
  }
  if (JOB_RE.test(program)) {
    return /\{([^{}]+)\}/.exec(command)?.[1]?.trim() ?? SAME
  }
  return null
}

/** The program it starts and lets go of, written as the plain command that does the same; null when it lets go of none. */
export function letGoOf(command: string): string | null {
  const commands = commandReadings(command)[0]?.commands ?? []
  for (const part of commands) {
    const plain = plainOf(part, command)
    if (plain !== null) {
      return plain
    }
  }
  if (LETS_GO_RE.test(command)) {
    const plain = command.replace(/\s*&\s*(?:disown\b.*)?$/, '').replace(/^\s*(?:(?:nohup|setsid)\s+)+/, '').trim()
    return plain || SAME
  }
  if (!commands.some(({ program }) => APART_RE.test(program)) && /\b(?:start-process|start-job|start-threadjob)\b(?!.*-wait\b)/is.test(command)) {
    return SAME
  }
  const popen = /\bPopen\s*\(\s*(?:\[([^\]]*)\])?/.exec(command)
  if (popen) {
    const words = [...(popen[1] ?? '').matchAll(/\\?["']([^"'\\]*(?:\\(?!["'])[^"'\\]*)*)\\?["']/g)].map(([, text]) => text!)
    return words.length > 0 ? words.map(word).join(' ') : SAME
  }
  return null
}

const WAIT_SHORT: Readonly<Record<string, string>> = {
  'pelago-direct': ' with `timeout_ms: 1000`',
  codex: ' with a short `yield_time_ms`',
  antigravity: ' with a short `WaitMsBeforeAsync`'
}

/** How long to wait for it, in the words of the employee's engine. */
export const waitingShortly = (agent: string | undefined): string => WAIT_SHORT[agent ?? ''] ?? ''

export const runsOnByItself = (plain: string, agent: string | undefined): string =>
  `Start it as a plain command of its own${waitingShortly(agent)}: ${plain === SAME ? SAME : `\`${plain}\``}. It then runs on in the background by itself, also after your turn, and you are told here when it ends; until then your work counts as unfinished.`
