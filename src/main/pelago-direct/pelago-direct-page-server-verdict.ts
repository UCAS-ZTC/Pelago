// What becomes of a command that starts a web server. Showing its own work on this computer is no matter for the owner.
// A page that other computers can open is one, and so is a folder that is not the employee's. A program that would be
// open only because nobody told it otherwise is handed back with the exact form that is not.
import { basename, dirname, resolve } from 'node:path'
import { existsSync } from 'node:fs'
import type { PelagoBoundaryActionKind } from '../../shared/ztc-bots/pelago-approval-boundary'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { installsNamedPackage } from './pelago-direct-command-installers'
import { commandReadings } from './pelago-direct-command-words'
import { isRealPathInsideWritableFoldersSync } from './pelago-direct-git-push-dir'
import { serverCommandOf } from './pelago-direct-page-server-command'
import type { ServerStart } from './pelago-direct-page-server-start'
import { waitingShortly } from './pelago-direct-start-apart'
import type { DirectReadScope } from './pelago-direct-plain-read'

export type PageServerVerdict =
  /** Its own files, for this computer only. */
  | { kind: 'own'; start: ServerStart }
  /** For this computer only, but it runs code out of the folder: the rules for that code decide the rest. */
  | { kind: 'runs-code'; start: ServerStart }
  | { kind: 'write-again'; what: string; how: string }
  | {
      kind: 'ask'
      boundary: 'outward' | 'outside_folder'
      actionKind: PelagoBoundaryActionKind
      target: string
      detail?: string
    }

/** The folders whose work an employee shows: its own, the shared ones, the projects it works in, and what the owner named. */
function isOwnWork(folder: string, scope: DirectReadScope): boolean {
  const { externalWriteScope: named } = scope
  const own = [
    ...(scope.writableAllowedDirs ?? []),
    ...(scope.registeredProjectDirs ?? []),
    ...(scope.sessionTempDirs ?? []),
    ...(named?.ownerNamedDirs ?? []),
    ...(named?.approvedDirs ?? [])
  ]
  // A folder that is not there yet counts by the one it would be in; the program itself then says that it is missing.
  let there = resolve(folder)
  while (!existsSync(windowsFsPath(there)) && dirname(there) !== there) {
    there = dirname(there)
  }
  return isRealPathInsideWritableFoldersSync(there, { launchDirectory: scope.launchDirectory, writableAllowedDirs: own }).ok
}

const CHECK_IT = (port: number): string =>
  `It keeps running in the background by itself while you go on. Check it with \`curl -s http://127.0.0.1:${port}/\`, and give your owner that link.`

export function pageServerVerdict(
  command: string,
  cwd: string | undefined,
  scope: DirectReadScope
): PageServerVerdict | null {
  const found = scope.launchDirectory ? serverCommandOf(command, cwd, scope.launchDirectory) : null
  if (!found) {
    return null
  }
  const { starts, tunnel, isAlone, isDetached } = found
  // Pelago Direct goes on as soon as the page answers.
  const wait = scope.agent === 'pelago-direct' ? '' : waitingShortly(scope.agent)
  if (tunnel !== null) {
    return isAlone
      ? { kind: 'ask', boundary: 'outward', actionKind: 'publish', target: tunnel }
      : {
          kind: 'write-again',
          what: `\`${tunnel}\` puts a page of this computer on the internet.`,
          how: 'Give that step by itself; your owner is then asked about it.'
        }
  }
  const start = starts.find(({ reach }) => reach !== 'here') ?? starts[0]!
  if (!isAlone && (isDetached || start.onlyShowsFiles || start.reach !== 'here')) {
    return {
      kind: 'write-again',
      what: 'It starts a web server behind another program or together with other steps, where nobody can end it again.',
      how: `Start it by itself: \`${start.safe ?? 'the same command alone'}\`${wait}. ${CHECK_IT(start.port)}`
    }
  }
  if (start.doesMore !== undefined) {
    return {
      kind: 'write-again',
      what: `With \`${start.doesMore}\` it does more than show the files of this folder.`,
      how: 'Start it without that option.'
    }
  }
  if (start.reach === 'open-unless-told' && start.safe !== null) {
    return {
      kind: 'write-again',
      what: 'Started like this, every computer in the network can open the page.',
      how: `Start it so that only this computer can: \`${start.safe}\`${wait}. ${CHECK_IT(start.port)} If your task is that others open it too, write the address out (0.0.0.0) in the same place; your owner is then asked. Never say that others can open a page that only this computer can.`
    }
  }
  if (start.reach !== 'here') {
    const isContainer = /^\s*(?:docker|podman)\b/i.exec(command)?.[0].trim()
    return {
      kind: 'ask', boundary: 'outward', actionKind: 'serve_others', target: basename(start.folder) || start.folder,
      ...(isContainer ? { detail: isContainer } : {})
    }
  }
  if (!isOwnWork(start.folder, scope)) {
    return { kind: 'ask', boundary: 'outside_folder', actionKind: 'serve_folder', target: start.folder }
  }
  if (commandReadings(command).some(({ commands }) => commands.some(installsNamedPackage))) {
    // Fetching the program first is a matter of its own.
    return null
  }
  const shadow = start.neverRedirects && ['http', 'http.py'].find((name) => existsSync(windowsFsPath(resolve(scope.launchDirectory!, cwd ?? '.', name))))
  if (shadow) {
    return {
      kind: 'write-again',
      what: `\`${shadow}\` in this folder would run instead of Python's own web server.`,
      how: 'Give it another name, then start the page again.'
    }
  }
  return { kind: start.onlyShowsFiles ? 'own' : 'runs-code', start }
}

/** The project a page is started from, when that is none of the employee's own folders. */
export function projectOf(start: ServerStart, scope: DirectReadScope): string | null {
  return (
    (scope.registeredProjectDirs ?? []).find(
      (project) => isRealPathInsideWritableFoldersSync(start.folder, { launchDirectory: project }).ok
    ) ?? null
  )
}
