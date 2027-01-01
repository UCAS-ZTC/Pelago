// A web server in a command: which program it is, who can reach it, which folder it shows, and how the same start reads
// when only this computer can reach it. Commands around it are taken apart in `pelago-direct-page-server-command`.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { commandReadings, namedArguments } from './pelago-direct-command-words'
import { PYTHON_FILES, SERVER_PROGRAMS, type ServerProgram } from './pelago-direct-page-server-programs'

export type ServerStart = {
  reach: 'here' | 'others' | 'open-unless-told'
  port: number
  /** Full path of the folder it shows or works in. */
  folder: string
  onlyShowsFiles: boolean
  /** An option with which a server for files does more: it forwards requests, runs programs or follows links. */
  doesMore?: string
  neverRedirects: boolean
  /** The same start by itself, for this computer only; null when the program knows no such option. */
  safe: string | null
}

const HERE_RE = /^(?:127\.0\.0\.1|localhost|::1|\[::1\])$/i
export const PACKAGE_RUNNERS = new Set(['npx', 'pnpx', 'bunx'])
const SCRIPT_RUNNERS = new Set(['npm', 'pnpm', 'yarn', 'bun'])
const FOLDER_FLAGS = ['--prefix', '-C', '--dir', '--cwd']

export const quoted = (word: string): string => (/[^\w./:=@+-]/.test(word) || word === '' ? `"${word}"` : word)
const line = (words: readonly string[]): string => words.map(quoted).join(' ')

/** Values of an option in each way it can be written; null for one that stands alone. */
function valuesOf(args: readonly string[], names: readonly string[]): (string | null)[] {
  return args.flatMap((arg, index) => {
    const name = names.find(
      (one) => arg === one || arg.startsWith(`${one}=`) || (/^-\w$/.test(one) && arg.startsWith(one) && !arg.startsWith('--'))
    )
    if (name === undefined) {
      return []
    }
    if (arg !== name) {
      return [arg.slice(name.length).replace(/^=/, '')]
    }
    const next = args[index + 1]
    return [next === undefined || next.startsWith('-') ? null : next]
  })
}

function without(args: readonly string[], names: readonly string[]): string[] {
  const kept: string[] = []
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!
    if (names.includes(arg)) {
      index += args[index + 1]?.startsWith('-') === false ? 1 : 0
    } else if (valuesOf([arg], names).length === 0) {
      kept.push(arg)
    }
  }
  return kept
}

/** `3000`, `127.0.0.1`, `127.0.0.1:3000`, `[::1]:3000`, `tcp://127.0.0.1:3000` */
function addressOf(value: string): { host: string | null; port: number | null } {
  const bare = value.replace(/^(?:tcp|https?):\/\//i, '').replace(/\/.*$/, '')
  if (/^\d+$/.test(bare)) {
    return { host: null, port: Number(bare) }
  }
  const [, host = bare, port] = /^(\[[^\]]+\]|[^:]*):(\d+)$/.exec(bare) ?? []
  return { host, port: port === undefined ? null : Number(port) }
}

export type ServerCall = { program: string; args: readonly string[]; folder: string }
/** `words`: how the program is called, without its arguments. */
type Known = { words: readonly string[]; server: ServerProgram; args: readonly string[] }

function settingsNameAddress(folder: string, settings: RegExp | undefined): boolean {
  try {
    return (
      settings !== undefined &&
      readdirSync(windowsFsPath(folder)).some(
        (name) => settings.test(name) && /host/i.test(readFileSync(windowsFsPath(join(folder, name)), 'utf8'))
      )
    )
  } catch {
    return false
  }
}

function startOf({ words, server, args }: Known, base: string): ServerStart | null {
  const addresses = valuesOf(args, server.address)
  const named = namedArguments(args, new Set([...server.address, ...server.ports, ...(server.folder ?? []), ...(server.withValue ?? [])]))
  const command = named[0] ?? ''
  if (server.starts && !server.starts.test(command)) {
    return null
  }
  const isCommand = Object.hasOwn(server.commands ?? {}, command)
  const shown = valuesOf(args, server.folder ?? [])[0] ?? (server.namesFolder ? named[isCommand ? 1 : 0] : undefined)
  const folder = resolve(base, shown ?? '.')
  const at = addresses.map((value) => (value === null ? null : addressOf(value)))
  const port =
    Number(valuesOf(args, server.ports).find((value) => /^\d+$/.test(value ?? ''))) ||
    at.find((one) => one?.port)?.port ||
    (server === PYTHON_FILES && Number(named.find((word) => /^\d+$/.test(word)))) ||
    server.commands?.[command] ||
    server.port
  const names = at.filter((one) => one === null || one.host !== null)
  const reach =
    names.length > 0 && names.length === at.length
      ? names.every((one) => one !== null && HERE_RE.test(one.host!))
        ? 'here'
        : 'others'
      : server.isOpen || settingsNameAddress(folder, server.settings)
        ? 'open-unless-told'
        : 'here'
  const doesMore = args.find((arg) => server.doesMore?.test(arg))
  return {
    reach,
    port,
    folder,
    onlyShowsFiles: server.onlyShowsFiles === true && doesMore === undefined,
    ...(doesMore === undefined ? {} : { doesMore }),
    neverRedirects: server.neverRedirects === true,
    safe: server.here && line([...words, ...without(args, server.address), ...server.here(port)])
  }
}

/** Python takes the beginning of an option for the option: `--bin 0.0.0.0`, `--dir=/etc`. */
const inFull = (arg: string): string =>
  arg.replace(/^--([a-z]+)(?==|$)/, (written, name: string) => {
    const whole = ['bind', 'directory', 'protocol', 'cgi'].filter((one) => one.startsWith(name))
    return whole.length === 1 ? `--${whole[0]}` : written
  })

/** `python -m http.server`, `python manage.py runserver` */
function pythonServer({ program, args, folder }: ServerCall): ServerStart | Known | null {
  const first = args.findIndex((arg, index) => !/^-(?:[uBIEsO]+|3(?:\.\d+)?|X.*|W.*)$/.test(arg) && !/^-[XW]$/.test(args[index - 1] ?? ''))
  const word = args[first] ?? ''
  const module = word === '-m' ? args[first + 1] : /^-m(\S+)$/.exec(word)?.[1]
  const rest = args.slice(first + (word === '-m' ? 2 : 1))
  if (module === 'http.server' || module === 'SimpleHTTPServer') {
    return { words: [module === 'http.server' ? program : 'python', '-m', 'http.server'], server: PYTHON_FILES, args: rest.map(inFull) }
  }
  const server = module === undefined ? undefined : SERVER_PROGRAMS.get(module)
  if (server) {
    return { words: [program, '-m', module!], server, args: rest }
  }
  if (!/(?:^|[\\/])manage\.py$/.test(word) || rest[0] !== 'runserver') {
    return null
  }
  const place = rest.slice(1).find((arg) => !arg.startsWith('-'))
  const { host, port } = place === undefined ? { host: null, port: null } : addressOf(place)
  const others = rest.slice(1).filter((arg) => arg !== place)
  return {
    reach: host === null || HERE_RE.test(host) ? 'here' : 'others',
    port: port ?? 8000, folder, onlyShowsFiles: false, neverRedirects: false,
    safe: line([program, word, 'runserver', `127.0.0.1:${port ?? 8000}`, ...others])
  }
}

function phpServer({ args, folder }: ServerCall): ServerStart | null {
  const value = valuesOf(args, ['-S'])[0]
  if (!value) {
    return null
  }
  const { host, port } = addressOf(value)
  const shown = valuesOf(args, ['-t'])[0]
  return {
    reach: host !== null && HERE_RE.test(host) ? 'here' : 'others',
    port: port ?? 8000, folder: resolve(folder, shown ?? '.'), onlyShowsFiles: false, neverRedirects: false,
    safe: line(['php', '-S', `127.0.0.1:${port ?? 8000}`, ...without(args, ['-S'])])
  }
}

/** `-p 8080:80` is published to every network of this computer. */
function dockerServer({ program, args, folder }: ServerCall): ServerStart | null {
  const isRun = /^(?:run|create)$/.test(args.find((arg) => !arg.startsWith('-')) ?? '')
  const published = isRun ? valuesOf(args, ['-p', '--publish']).filter((value) => value !== null) : []
  const isAll = isRun && args.some((arg) => arg === '-P' || arg === '--publish-all')
  if (published.length === 0 && !isAll) {
    return null
  }
  const hostOf = (value: string): string | null => /^(\[[^\]]+\]|[\w.]+):\d*:\d/.exec(value)?.[1] ?? null
  const hosts = published.map(hostOf)
  const pinned = (value: string): string => (hostOf(value) === null ? `127.0.0.1:${value}` : value.replace(hostOf(value)!, '127.0.0.1'))
  return {
    reach: isAll || hosts.includes(null) ? 'open-unless-told' : hosts.every((host) => HERE_RE.test(host!)) ? 'here' : 'others',
    port: Number(/(?:^|:)(\d+):\d/.exec(published[0] ?? '')?.[1]) || 80,
    folder, onlyShowsFiles: false, neverRedirects: false,
    safe: isAll
      ? null
      : line([program, ...args.map((arg, index) =>
          /^(?:-p|--publish)$/.test(args[index - 1] ?? '') ? pinned(arg) : arg.replace(/^(-p|--publish=)(?=.)(.*)$/, (_all, name: string, value: string) => name + pinned(value))
        )])
  }
}

/** The server a script of `package.json` starts, with what is added behind it. */
function scriptServer({ program, args, folder }: ServerCall, depth: number): ServerStart | null {
  const end = args.indexOf('--')
  const own = end === -1 ? args : args.slice(0, end)
  const dir = resolve(folder, valuesOf(own, FOLDER_FLAGS)[0] ?? '.')
  const named = namedArguments(own, new Set(FOLDER_FLAGS))
  const isRun = /^run(?:-script)?$/.test(named[0] ?? '')
  const name = isRun ? named[1] : named[0]
  const at = name === undefined ? -1 : own.indexOf(name)
  let script: unknown
  try {
    const { scripts } = JSON.parse(readFileSync(windowsFsPath(join(dir, 'package.json')), 'utf8')) as { scripts?: Record<string, unknown> }
    script = name !== undefined && scripts && Object.hasOwn(scripts, name) ? scripts[name] : undefined
  } catch {
    return null
  }
  if (typeof script !== 'string' || depth > 2) {
    return null
  }
  // npm keeps options in front of `--` for itself; the others pass them on.
  const added = [...(program === 'npm' ? [] : own.slice(at + 1)), ...(end === -1 ? [] : args.slice(end + 1))]
  const commands = (commandReadings(script)[0]?.commands ?? []).filter((one) => one.program !== '')
  const found = commands.flatMap((one, index) => {
    const isLast = index === commands.length - 1
    const start = serverOf({ program: one.program, args: isLast ? [...one.args, ...added] : one.args, folder: dir }, depth + 1)
    // What is added only reaches the last command, and only an address that the script does not name itself.
    const isSafe = start !== null && isLast && valuesOf(one.args, ['--host', '-H', '-h', '--hostname', '-l', '-a', '--bind', '-b']).length === 0
    return start ? [{ start, tool: one.program, isSafe }] : []
  })
  const open = found.find(({ start }) => start.reach !== 'here') ?? found[0]
  if (!open) {
    return null
  }
  const here = SERVER_PROGRAMS.get(open.tool)?.here?.(open.start.port)
  const before = own.slice(0, program === 'npm' ? undefined : at + 1)
  return {
    ...open.start,
    onlyShowsFiles: false,
    neverRedirects: false,
    safe: here && open.isSafe ? line([program, ...before, ...(program === 'npm' ? ['--'] : []), ...added, ...here]) : null
  }
}

/** The server that one call starts; `depth` counts scripts that start scripts. */
export function serverOf(call: ServerCall, depth = 0): ServerStart | null {
  const { program, args, folder } = call
  if (args.some((arg) => /^--(?:help|version)$/.test(arg))) {
    return null
  }
  const isKnown = (found: ServerStart | Known | null): found is Known => found !== null && 'server' in found
  if (/^(?:python[\d.]*|py)$/.test(program)) {
    const found = pythonServer(call)
    return isKnown(found) ? startOf(found, folder) : found
  }
  if (program === 'php') {
    return phpServer(call)
  }
  if (program === 'docker' || program === 'podman') {
    return dockerServer(call)
  }
  const isExec = SCRIPT_RUNNERS.has(program) && /^(?:exec|dlx|x)$/.test(args[0] ?? '')
  if (PACKAGE_RUNNERS.has(program) || isExec) {
    const at = args.findIndex((arg, index) => !arg.startsWith('-') && !(isExec && index === 0))
    const tool = (args[at] ?? '').replace(/(?<=.)@[^/]*$/, '')
    const server = SERVER_PROGRAMS.get(tool)
    return server ? startOf({ words: [program, ...args.slice(0, at + 1)], server, args: args.slice(at + 1) }, folder) : null
  }
  if (SCRIPT_RUNNERS.has(program)) {
    return scriptServer(call, depth)
  }
  const server = SERVER_PROGRAMS.get(program)
  return server ? startOf({ words: [program], server, args }, folder) : null
}
