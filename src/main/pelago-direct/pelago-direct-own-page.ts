// Which pages on this computer are an employee's own: those of a server it started itself. A port says nothing about
// who listens there, so the program that answers is looked up each time and has to be the one from that start. Pelago's
// own services, databases and every other program of the owner's stay what they were.
import { realpath } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { BoundedMap } from '../../shared/collections/bounded-map'
import { scanPlatformListeningPorts } from '../ports/local-workspace-platform-port-scanner'
import { getFreshProcessTableSnapshot } from '../../shared/process-observation/tables/process-table-snapshot-reader'
import { readWindowsProcessTableFresh } from '../windows/windows-process-table'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { isInternalLoopbackControlPort } from './internal-loopback-ports'
import { localLookOf } from './pelago-direct-local-look'
import { noteOwnPageLook } from './pelago-direct-own-page-looks'
import { serverCommandOf } from './pelago-direct-page-server-command'
import { isSecretServerPath } from './pelago-direct-server-look-programs'

/** `folder`: whose files it shows, when it shows nothing else. */
type OwnStart = { line: string; port: number; neverRedirects: boolean; at: number; folder: string | null }
type RunningProgram = { pid: number; ppid: number; command: string; startedAt?: number }

const MAX_STARTS = 40
const MAX_PARENTS = 12
const startsOf = new BoundedMap<string, OwnStart[]>({ maxEntries: 200 })

/** The words alone: shells, launchers and folders of programs quote and name them differently. */
function wordsIn(line: string): string {
  return line
    .replace(/["'\x60]/g, '')
    .replaceAll('\\', '/')
    .replace(/\.(?:exe|cmd)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** Remembers a server the employee is about to start. */
export function noteServerStart(employee: string, command: string, cwd: string | undefined, home: string): void {
  const start = serverCommandOf(command, cwd, home)?.starts[0]
  if (start) {
    const { port, neverRedirects, folder, onlyShowsFiles } = start
    const known = startsOf.get(employee) ?? []
    startsOf.set(employee, [...known, { line: wordsIn(command), port, neverRedirects, at: Date.now(), folder: onlyShowsFiles ? folder : null }].slice(-MAX_STARTS))
  }
}

async function runningPrograms(): Promise<Map<number, RunningProgram>> {
  const rows: RunningProgram[] =
    process.platform === 'win32'
      ? (await readWindowsProcessTableFresh()).map(({ pid, ppid, command, creationTimeMs }) => ({
          pid, ppid, command, ...(creationTimeMs === undefined ? {} : { startedAt: creationTimeMs })
        }))
      : (await getFreshProcessTableSnapshot()).map(({ pid, ppid, command }) => ({ pid, ppid, command }))
  return new Map(rows.map((row) => [row.pid, row]))
}

/** The start a running program comes from: it, or what started it, is that very command. */
function startBehind(
  pid: number | undefined,
  running: ReadonlyMap<number, RunningProgram>,
  starts: readonly OwnStart[]
): OwnStart | null {
  let program = pid === undefined ? undefined : running.get(pid)
  for (let step = 0; program && step < MAX_PARENTS; step += 1) {
    const { command, startedAt, ppid } = program
    const shown = ` ${wordsIn(command).replaceAll('/', ' ')} `
    const start = starts.findLast(
      ({ line, at }) => shown.includes(` ${line.replaceAll('/', ' ')} `) && (startedAt === undefined || startedAt >= at - 1_000)
    )
    if (start) {
      return start
    }
    program = running.get(ppid)
  }
  return null
}

/** The employee's server at this port; `starting` when it was started there and nobody listens yet. */
async function ownServerAt(employee: string, port: number): Promise<{ start: OwnStart; isStarting?: true } | null> {
  const starts = startsOf.get(employee) ?? []
  if (starts.length === 0 || isInternalLoopbackControlPort(port)) {
    return null
  }
  const { ports } = await scanPlatformListeningPorts({ requireMetadata: true })
  const listening = ports.filter((one) => one.port === port)
  if (listening.length === 0) {
    const start = starts.findLast((one) => one.port === port)
    return start ? { start, isStarting: true } : null
  }
  const running = await runningPrograms()
  const behind = listening.map(({ pid }) => startBehind(pid, running, starts))
  return behind.every((start) => start !== null) ? { start: behind[0]! } : null
}

/** A server hands out every file below its folder: the ones with passwords too, and what a link in it leads to. */
async function opensClosedFile(url: string, { folder }: OwnStart): Promise<boolean> {
  let path = new URL(url).pathname
  try {
    for (let again = 0; again < 4 && path.includes('%'); again += 1) {
      path = decodeURIComponent(path)
    }
  } catch {
    return true
  }
  if (path.includes('%') || isSecretServerPath(path.replaceAll('\\', '/'))) {
    return true
  }
  if (folder === null) {
    return false
  }
  const [top, file] = await Promise.all(
    [folder, resolve(folder, `.${path}`)].map((one) => realpath(windowsFsPath(one)).catch(() => null))
  )
  // What is not there is not shown either.
  return file != null && (top == null || !isDescendantOrEqual(file, top) || isSecretServerPath(relative(top, file).replaceAll('\\', '/')))
}

export type OwnPageLook = { kind: 'runs' } | { kind: 'write-again'; reason: string }

/** Whether a command only opens a page of the employee's own; null when it does anything else. */
export async function judgeOwnPageLook(employee: string, command: string): Promise<OwnPageLook | null> {
  const look = localLookOf(command)
  noteOwnPageLook(command, false)
  if (!look) {
    return null
  }
  const server = await ownServerAt(employee, look.port).catch((error: unknown) => {
    console.warn('[local-page] could not tell who listens at a port', error)
    return null
  })
  if (server === null) {
    return null
  }
  if (await opensClosedFile(look.url, server.start)) {
    return {
      kind: 'write-again',
      reason: 'Nothing of this was run, and your owner was not asked. That address leads to a file with passwords or keys, or out of the folder of your page. Look at another page of it.'
    }
  }
  const mayLeadOn = look.followsRedirects && (server.isStarting === true || !server.start.neverRedirects)
  if (mayLeadOn || look.savesFile) {
    return {
      kind: 'write-again',
      reason:
        'Nothing of this was run, and your owner was not asked. ' +
        `${look.savesFile ? 'It also writes the page into a file.' : 'It would follow the page to any other address.'} ` +
        `Look at your page like this: \`curl${process.platform === 'win32' ? '.exe' : ''} -s ${look.url.includes('&') ? `"${look.url}"` : look.url}\`.`
    }
  }
  noteOwnPageLook(command, true)
  return { kind: 'runs' }
}

export const forgetServerStartsForTests = (): void => startsOf.clear()
