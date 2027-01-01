// The last word on a command whose boundary is unclear. What the employee can write more plainly is handed back; a plain
// command in its own folder is ordinary work; one that nobody can judge is asked about once, as one of the five kinds.
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { normalizeBoundaryPathKey } from './pelago-direct-boundary-git-delete'
import { isPathWithinFolderCaseAware } from '../bots/pelago-registered-project-filter'
import { reachesProtectedPlace } from './pelago-direct-command-reach'
import { commandReadings } from './pelago-direct-command-words'
import { ownFilesReplacedBy, isOwnFolderWork } from './pelago-direct-own-folder-work'
import { askedAs, ownerAskedCommand, storesKey } from './pelago-direct-owner-asked-command'
import { pageServerVerdict } from './pelago-direct-page-server-verdict'
import { type PlainCommand, plainCommandOf } from './pelago-direct-plain-command'
import { allLookFolders, type DirectReadScope } from './pelago-direct-plain-read'
import { isOrdinaryDatabaseElsewhere, sqliteNeedsAnswer } from './pelago-direct-program-classes'
import { isInternalLoopbackControlPort } from './internal-loopback-ports'
import { localLookOf } from './pelago-direct-local-look'
import { inspectCommandScripts } from './pelago-direct-script-inspect'
import { classifyShellBoundary, type ShellBoundaryResult } from './pelago-direct-shell-boundary'
import { INLINE_DELETE_RE, INLINE_NET_RE } from './pelago-direct-shell-boundary-words'
import { hasTurnReadExternalContent } from './pelago-direct-turn-external-reads'

type Turn = { sessionId?: string; turnId?: string }

const RUNNER_RE = /^(?:make|gmake|nmake|just|npm|pnpm|yarn|bun)$/
const PUBLISHES_RE =
  /\b(?:deploy|publish|rsync|scp|curl|wget|gh|vercel|netlify|wrangler|firebase|docker\s+(?:push|compose)|kubectl|terraform|aws|gcloud)\b/i

/** Whether a plain command is the employee's own work, so that nobody is asked about it. */
export function isOwnWorkCommand(
  command: string | undefined,
  cwd: string | undefined,
  scope: DirectReadScope & Turn
): boolean {
  const plain = plainCommandOf(command ?? '')
  const hasReadOutside = hasTurnReadExternalContent(scope.sessionId ?? '', scope.turnId)
  return plain !== null && isOwnFolderWork(plain, cwd, scope, hasReadOutside)
}

/** `sqlite3 <project>/shop.db "select 1"`: a database holds no keys because its name ends in `.db`. */
function namesOrdinaryDatabase({ program, args }: PlainCommand, dir: string, scope: DirectReadScope): boolean {
  const file = args.find((arg) => !arg.startsWith('-'))
  return (
    program === 'sqlite3' &&
    file !== undefined &&
    !sqliteNeedsAnswer(args) &&
    isOrdinaryDatabaseElsewhere(resolve(dir, file), allLookFolders(scope))
  )
}

/** A name in the employee's own folder that is a link to somewhere else: the owner could not see that in the command. */
function leadsElsewhere({ args }: PlainCommand, dir: string, scope: DirectReadScope): boolean {
  const slashed = (path: string): string => path.replaceAll('\\', '/')
  const home = resolve(scope.launchDirectory!)
  const realFolders = [home, ...(scope.writableAllowedDirs ?? [])].map((folder) => slashed(realPathOf(folder) ?? folder))
  return args.some((arg) => {
    let path = resolve(dir, arg)
    if (arg.startsWith('-') || !isPathWithinFolderCaseAware(slashed(path), slashed(home))) {
      return false
    }
    while (path !== home && !lstatSync(windowsFsPath(path), { throwIfNoEntry: false })) {
      path = dirname(path)
    }
    const real = realPathOf(path)
    return real === null || !realFolders.some((folder) => isPathWithinFolderCaseAware(slashed(real), folder))
  })
}

function realPathOf(path: string): string | null {
  try {
    return realpathSync(windowsFsPath(path))
  } catch {
    return null
  }
}

/** What a project's own script does beyond the project, as far as its text tells. */
function askedForScripts(
  { program, line }: PlainCommand,
  cwd: string | undefined,
  scope: DirectReadScope
): ReturnType<typeof askedAs> | null {
  if (!RUNNER_RE.test(program)) {
    return null
  }
  const text = inspectCommandScripts(line, scope, cwd)
    .pins.map(({ absPath }) => {
      try {
        return readFileSync(windowsFsPath(absPath), 'utf8')
      } catch {
        return ''
      }
    })
    .join('\n')
  return INLINE_NET_RE.test(text) || PUBLISHES_RE.test(`${line}\n${text}`)
    ? askedAs(line, 'outward', 'deploy')
    : INLINE_DELETE_RE.test(text)
      ? askedAs(line, 'lasting_delete', 'lasting_delete')
      : askedAs(line, 'system', 'system_change')
}

/** `find logs -name "*.tmp" -delete`: each file it finds is named, so that its content can be saved first. */
function asNamedDeletes(
  files: readonly string[],
  line: string,
  found: ShellBoundaryResult,
  scope: DirectReadScope
): ShellBoundaryResult {
  const asked = askedAs(line, 'lasting_delete', 'lasting_delete')
  return {
    ...found,
    boundary: 'lasting_delete',
    boundaryTarget: asked.target,
    boundaryDetail: { actionKind: 'lasting_delete', target: asked.target },
    matterScope: null,
    ownerSaidSoRequest: {
      ...asked.ownerRequest,
      isLastingDelete: true,
      requiredDestinations: files.map((file) => ({
        primary: normalizeBoundaryPathKey(file, scope.launchDirectory),
        insideWorkspace: true
      }))
    }
  }
}

/** The sheet of a page that others could open, or of a folder that is not the employee's; it is asked about each time. */
function pageServerMatter(command: string, cwd: string | undefined, scope: DirectReadScope): ShellBoundaryResult | null {
  const server = pageServerVerdict(command, cwd, scope)
  if (server?.kind === 'write-again') {
    return { boundary: 'unclear', boundaryDetail: { actionKind: 'unclear' }, matterScope: null, ownerSaidSoRequest: null }
  }
  const isClosed = commandReadings(command).some(({ commands }) => reachesProtectedPlace(commands, scope, cwd))
  if (server?.kind !== 'ask' || (server.boundary === 'outside_folder' && isClosed)) {
    return null
  }
  const { boundary, actionKind, target, detail } = server
  return {
    boundary,
    boundaryTarget: target,
    boundaryDetail: { actionKind, target, ...(detail ? { detail } : {}) },
    matterScope: null,
    ownerSaidSoRequest: askedAs(command.trim().replace(/\s+/g, ' '), boundary, actionKind).ownerRequest
  }
}

/** The page of another program on this computer: enough that the owner named its address. Not where the answer may lead
 *  on, and never a service of Pelago's own. */
function withLocalLook(found: ShellBoundaryResult, command: string): ShellBoundaryResult {
  const look = found.boundary === 'outward' ? localLookOf(command) : null
  return look && !look.followsRedirects && !look.savesFile && !isInternalLoopbackControlPort(look.port)
    ? {
        ...found,
        ownerSaidSoRequest: {
          ...found.ownerSaidSoRequest,
          boundary: 'outward', actionKind: 'web_send', destination: found.boundaryTarget, localLookPort: look.port
        }
      }
    : found
}

export function classifyShellMatter(
  input: Parameters<typeof classifyShellBoundary>[0] & { scope: DirectReadScope & Turn }
): ShellBoundaryResult {
  const { command, cwd, scope, governancePolicy } = input
  const server = governancePolicy === 'balanced' && scope.actsForOwner === true ? pageServerMatter(command, cwd, scope) : null
  if (server) {
    return server
  }
  const isOwners = governancePolicy === 'balanced' && scope.actsForOwner === true
  const found = isOwners ? withLocalLook(classifyShellBoundary(input), command) : classifyShellBoundary(input)
  const cannotSay =
    found.boundary !== null && (/^(?:unclear|secret)$/.test(found.boundary) || !found.boundaryTarget)
  if (governancePolicy !== 'balanced' || scope.actsForOwner !== true || !cannotSay) {
    return found
  }
  const plain = plainCommandOf(command)
  if (!plain) {
    return found
  }
  const dir = resolve(scope.launchDirectory ?? '', cwd ?? '.')
  const isNoSecret = storesKey(plain.line) || namesOrdinaryDatabase(plain, dir, scope)
  if (found.boundary === 'secret' && !isNoSecret) {
    return found
  }
  if (isOwnWorkCommand(command, cwd, scope)) {
    return {
      boundary: null,
      boundaryDetail: { actionKind: 'workspace_work', target: plain.line },
      matterScope: null,
      ownerSaidSoRequest: null
    }
  }
  if (plain.program === 'find') {
    const files = ownFilesReplacedBy(plain, dir, scope)
    if (files.length > 0) {
      return asNamedDeletes(files, plain.line, found, scope)
    }
  }
  if (!isNoSecret && reachesProtectedPlace([plain.cmd], scope, cwd)) {
    return found
  }
  if (leadsElsewhere(plain, dir, scope)) {
    return found
  }
  if (/^(?:install_package|publish)$/.test(found.boundaryDetail?.actionKind ?? '')) {
    // From an address of its own: the owner sees which one, each time.
    return { ...found, boundaryTarget: plain.line }
  }
  const asked = askedForScripts(plain, cwd, scope) ?? ownerAskedCommand(plain)
  return asked === null
    ? found
    : {
        boundary: asked.boundary,
        boundaryTarget: asked.target,
        boundaryDetail: { actionKind: asked.actionKind, target: asked.target },
        // One yes is for this command, this time.
        matterScope: null,
        ownerSaidSoRequest: asked.ownerRequest
      }
}
