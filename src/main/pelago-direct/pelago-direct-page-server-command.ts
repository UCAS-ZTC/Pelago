// Finds the web server a command line starts, also behind `Start-Process`, `start`, `nohup` or a change of folder.
import { resolve } from 'node:path'
import { programName } from './pelago-direct-command-nesting'
import { withReadableDrivePaths } from './pelago-direct-command-quotes'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import { commandReadings } from './pelago-direct-command-words'
import { opensTunnel } from './pelago-direct-page-server-programs'
import {
  PACKAGE_RUNNERS,
  quoted,
  type ServerCall,
  serverOf,
  type ServerStart
} from './pelago-direct-page-server-start'

export type ServerCommand = {
  starts: readonly ServerStart[]
  /** A program in it that puts a page of this computer on the internet. */
  tunnel: string | null
  /** It is this one call and nothing else, every word of it written out. */
  isAlone: boolean
  /** It lets go of what it starts, so that nobody can end it later. */
  isDetached: boolean
}

/** Spares every other command the reading. */
const MAY_SERVE_RE =
  /http\.server|simplehttpserver|\b(?:serve|http-server|live-server|vite|next|astro|nuxt|nuxi|webpack\S*|parcel|ng|gatsby|react-scripts|flask|uvicorn|streamlit|runserver|php|docker|podman|ngrok|cloudflared|tailscale|localtunnel|lt|bore|frpc|zrok|pinggy|devtunnel|tunnel|ssh|npm|pnpm|yarn|bun)\b/i
const APART_RE = /^(?:start-process|saps|start)$/
const DETACHED_RE = /\b(?:nohup|setsid|disown)\b|(?:^|[^&>])&(?![&>])\s*(?:$|[\w;()"'])/
const PARAMETER_RE =
  /^-(?:filepath|argumentlist|args|workingdirectory|windowstyle|passthru|nonewwindow|wait|verb|redirectstandard\w+|credential|loaduserprofile|usenewenvironment|environment)$/i
const SWITCH_RE = /^-(?:passthru|nonewwindow|wait|loaduserprofile|usenewenvironment)$/i

/** `FLASK_RUN_HOST=0.0.0.0 flask run`, `$env:HOST = '0.0.0.0'; npm run dev`: the address, where no option names it. */
const HOST_SETTING_RE = /\b\w*(?:HOST(?:NAME)?|ADDRESS)\b["']?\s*=\s*["']?([^\s"';&|]*)/gi
const opensBySetting = (command: string): boolean =>
  [...command.matchAll(HOST_SETTING_RE)].some(([written, value = '']) => !/^-/.test(written) && !/^(?:127\.0\.0\.1|localhost|::1|\[::1\])$/i.test(value))

/** What `Start-Process python -ArgumentList '-m','http.server'` and `start /b python -m http.server` start. */
function startedApart(args: readonly string[], folder: string): ServerCall | null {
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

function tunnelOf({ program, args }: ServerCall): string | null {
  const at = PACKAGE_RUNNERS.has(program) ? args.findIndex((arg) => !arg.startsWith('-')) : -1
  const [tool, rest] = at === -1 ? [program, args] : [args[at]!, args.slice(at + 1)]
  return opensTunnel(tool, rest) ? tool : null
}

/** The words of a command that is a single call of a program named without a folder. */
function onlyCall(command: string, folder: string): ServerCall | null {
  const words = tokenizeStrictSingleCommand(command.replace(/(?:\s+2>&1)+$/, ''))?.map(({ text }) => text)
  const first = words?.[0] ?? ''
  return first === '' || /[\\/=]/.test(first) || APART_RE.test(programName(first))
    ? null
    : { program: programName(first), args: words!.slice(1), folder }
}

/** A start that left the employee's folder names it. */
function namingFolder(start: ServerStart, { folder }: ServerCall, base: string): ServerStart {
  return folder === base || !start.safe?.includes(' -m http.server') || / (?:-d|--directory)[ =]/.test(start.safe)
    ? start
    : { ...start, safe: `${start.safe} --directory ${quoted(folder)}` }
}

export function serverCommandOf(command: string, cwd: string | undefined, home: string): ServerCommand | null {
  if (!MAY_SERVE_RE.test(command)) {
    return null
  }
  const readable = withReadableDrivePaths(command.trim())
  const base = resolve(home, cwd ?? '.')
  const whole = onlyCall(readable, base)
  // `powershell -Command "..."` is one call too, but what it starts stands inside.
  const only = whole && (serverOf(whole) ?? tunnelOf(whole)) !== null ? whole : null
  const calls = only ? [only] : []
  let isDetached = only === null && DETACHED_RE.test(readable)
  for (const { commands } of only ? [] : commandReadings(readable)) {
    let folder = base
    for (const { program, args } of commands) {
      if (/^(?:cd|chdir|set-location|sl|pushd)$/.test(program)) {
        folder = resolve(folder, args.find((arg) => !/^(?:-|\/d$)/i.test(arg)) ?? '.')
      } else {
        // A quote that was escaped for another shell is left over as a word of its own.
        const named = args.filter((arg) => !/^[\\"']+$/.test(arg))
        const call = APART_RE.test(program) ? startedApart(named, folder) : { program, args: named, folder }
        isDetached ||= APART_RE.test(program)
        calls.push(...(call ? [call] : []))
      }
    }
  }
  const starts = new Map<string, ServerStart>()
  for (const call of calls) {
    const start = serverOf(call)
    if (start) {
      starts.set(`${start.folder} ${start.port} ${start.reach}`, namingFolder(start, call, base))
    }
  }
  if (only === null && opensBySetting(readable)) {
    starts.forEach((start, key) => starts.set(key, { ...start, reach: 'others' }))
  }
  const tunnel = calls.map(tunnelOf).find((found) => found !== null) ?? null
  return starts.size > 0 || tunnel !== null
    ? { starts: [...starts.values()], tunnel, isAlone: only !== null, isDetached }
    : null
}
