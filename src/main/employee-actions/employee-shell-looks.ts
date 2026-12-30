// Shell commands that only look, or that only run one of Pelago's own governed commands. Pelago Direct sends its
// model to a file tool instead; another engine has no such tool here, and its request can only be allowed or
// refused. So the command itself is allowed to run, and is read far more strictly than a hint would need.
import { posix } from 'node:path'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { isShortSleepCommand } from '../pelago-direct/pelago-cli-command-check'
import { isPureCalculation } from '../pelago-direct/pelago-direct-pure-calculation'
import {
  isStrictModeNativeEquivalentCommand,
  matchGovernedCollabCommand
} from '../pelago-direct/pelago-direct-bot-collab-commands'
import { withReadableDrivePaths } from '../pelago-direct/pelago-direct-command-quotes'
import { tokenizeStrictSingleCommand } from '../pelago-direct/pelago-direct-command-tokenizer'
import { isSafeSingleGovernedBotCommand } from '../pelago-direct/pelago-direct-bot-report-command'
import { ownTextFilesOf } from '../pelago-direct/pelago-direct-bot-text-file'
import {
  employeeToolCommandFiles,
  matchGovernedReplyOrWorkflowFiles
} from '../pelago-direct/pelago-direct-engine-commands'
import { isOwnAgentRead, ownCliReadFiles } from '../pelago-direct/pelago-direct-own-cli-read'
import {
  type DirectReadScope,
  hasUnsafeWindowsSegment,
  isPlainEmployeeFile,
  isProtectedDirectRead,
  readableFolders
} from '../pelago-direct/pelago-direct-plain-read'
import { splitReadOnlyChain, splitTrailingPlainFilters } from '../pelago-direct/pelago-direct-readonly-chain'
import {
  isStrictReadOnlyShellCommand,
  parseStrictReadOnlyGitCommand,
  PRINTING_CMDS
} from '../pelago-direct/pelago-direct-readonly-shell'
import { isPlainFilter } from './employee-shell-filters'
import { extractLookPathWords, showsGitFileContents } from './employee-shell-look-switches'
import { searchedPlaces } from './employee-shell-searches'

type LookScope = DirectReadScope & {
  platform?: NodeJS.Platform
  readOnlyMode?: ReadOnlySessionMode | null
  webAccessPolicy?: PelagoWebAccessPolicy
  secrets?: readonly string[]
  extraShadowNames?: readonly string[]
}

/** Names, sizes and dates of files, never what stands in them. */
const LISTS = new Set(['ls', 'dir', 'gci', 'get-childitem', 'tree', 'gi', 'get-item', 'test-path', 'resolve-path', 'stat'])
const ITEM_PROBES = new Set(['gi', 'get-item', 'test-path', 'resolve-path', 'stat'])
const SHOWS = new Set(['cat', 'type', 'gc', 'get-content', 'head', 'tail', 'get-filehash', 'format-hex', 'wc'])
const GOES = new Set(['cd', 'set-location'])

function isAbsolute(path: string): boolean {
  return path.startsWith('/') || /^[a-z]:\//i.test(path)
}

function within(path: string, folder: string): boolean {
  const root = posix.normalize(folder.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
  const [a, b] = [path.toLowerCase(), root.toLowerCase()]
  return b !== '' && (a === b || a.startsWith(`${b}/`))
}

/** The full path a word names from `folder`, when it lies in a folder the employee may use; else null. */
export function pathInFolders(
  word: string,
  folder: string,
  folders: readonly string[]
): string | null {
  // `env:TOKEN`, `~/x`, `\\server\share`, `//server/share`, wildcards (`*`, `?`, `[...]`), trailing dots, reserved devices, and short names are unsafe.
  if (
    /^~|^[\\/]{2}|[*?[\]]/.test(word) ||
    word.replace(/^[a-z]:(?=[\\/])/i, '').includes(':') ||
    /(?:^|[\\/])\.\.(?:$|[\\/])/.test(word) ||
    hasUnsafeWindowsSegment(word.replace(/^[a-z]:/i, '').replace(/[\\/]+$/, ''))
  ) {
    return null
  }
  const slashed = word.replaceAll('\\', '/')
  const path = posix.normalize(isAbsolute(slashed) ? slashed : `${folder.replaceAll('\\', '/')}/${slashed}`)
  return folders.some((entry) => within(path, entry)) ? path : null
}

/** Folders a look may name: the employee's own, the shared ones, and those below a manager. */
function lookFolders(scope: LookScope): string[] {
  return [scope.launchDirectory ?? '', ...readableFolders(scope)]
}

/** Git shows what stood in a file, also in one that holds a secret. Pelago Direct leaves those files out when it
 *  runs the command; a command another engine runs cannot be changed. */
export function showsFilesOfGit(command: string): boolean {
  return showsGitFileContents(command)
}

/** One part of a look: the folder afterwards and the paths it opened. */
function lookPart(
  part: string,
  folder: string,
  scope: LookScope
): { folder: string; paths: string[] } | null {
  const ownCliFiles = ownCliReadFiles(part, scope)
  if (ownCliFiles !== null) {
    return { folder, paths: ownCliFiles }
  }
  const parsedGit = parseStrictReadOnlyGitCommand(part, {
    ...scope,
    actsForOwner: true,
    cwd: folder,
    allowGitDashC: scope.readOnlyMode !== 'look-around'
  })
  if (parsedGit) {
    if (showsGitFileContents(part)) {
      return null
    }
    return { folder, paths: [parsedGit.targetDir ?? folder] }
  }
  if (
    (!/^git(?:\.exe)?(?:\s|$)/i.test(part.trim()) && isStrictReadOnlyShellCommand(part, { actsForOwner: true })) ||
    isShortSleepCommand(part) ||
    isPureCalculation(part, folder, undefined, scope.extraShadowNames)
  ) {
    return { folder, paths: [] }
  }
  const tokens = tokenizeStrictSingleCommand(withReadableDrivePaths(part)) ?? []
  const [first, ...rest] = tokens
  if (!first || first.wasQuoted) {
    return null
  }
  const searched = searchedPlaces(tokens)
  if (searched !== null) {
    const folders = lookFolders(scope)
    const places = searched.map((word) => pathInFolders(word, folder, folders))
    // One of these folders as a whole holds nothing the search would show that may not be seen.
    const mayBeSearched = (path: string): boolean =>
      folders.some((entry) => within(entry.replaceAll('\\', '/'), path)) || !isProtectedDirectRead(path, scope)
    return places.every((path) => path !== null && mayBeSearched(path))
      ? { folder, paths: places.flatMap((path) => (path === null ? [] : [path])) }
      : null
  }
  const program = first.text.toLowerCase().replace(/\.exe$/, '')
  if (PRINTING_CMDS.has(program)) {
    return { folder, paths: [] }
  }
  if (!GOES.has(program) && !LISTS.has(program) && !SHOWS.has(program)) {
    return null
  }
  const words = extractLookPathWords(program, rest)
  if (words === null) {
    return null
  }
  const folders = lookFolders(scope)
  const paths = words.map((word) => pathInFolders(word, folder, folders))
  if (paths.some((path) => path === null)) {
    return null
  }
  const named = paths.flatMap((path) => (path === null ? [] : [path]))
  if (GOES.has(program)) {
    return named.length === 1 ? { folder: named[0]!, paths: named } : null
  }
  if (LISTS.has(program)) {
    if (
      ITEM_PROBES.has(program) &&
      named.some(
        (path) =>
          !folders.some((entry) => within(entry.replaceAll('\\', '/'), path)) &&
          isProtectedDirectRead(path, scope)
      )
    ) {
      return null
    }
    return { folder, paths: named.length > 0 ? named : [folder] }
  }
  return SHOWS.has(program) && named.length > 0 && !named.some((path) => isProtectedDirectRead(path, scope))
    ? { folder, paths: named }
    : null
}

/** The files a command shows when it does nothing but look; null when any part of it may do more. A split
 *  inside quotes leaves a broken part, which is no look. */
export function shellLook(command: string, cwd: string | undefined, scope: LookScope): string[] | null {
  if (scope.actsForOwner !== true || !scope.launchDirectory) {
    return null
  }
  const ownCliFiles = ownCliReadFiles(command, scope)
  if (ownCliFiles !== null) {
    return ownCliFiles
  }
  const folder = pathInFolders(cwd ?? '.', scope.launchDirectory, lookFolders(scope))
  if (
    isOwnAgentRead(command, scope) ||
    isShortSleepCommand(command) ||
    isPureCalculation(command, folder ?? undefined, undefined, scope.extraShadowNames)
  ) {
    return []
  }
  if (folder === null) {
    return null
  }
  const parts = splitReadOnlyChain(command)
  if (!parts) {
    return null
  }
  const seen: string[] = []
  let at: string = folder
  for (const part of parts) {
    const split = splitTrailingPlainFilters(part)
    const look = split ? lookPart(split.view, at, scope) : null
    if (!look) {
      return null
    }
    at = look.folder
    seen.push(...look.paths)
  }
  return seen
}

/** A look at the place where Pelago keeps the company's data: other employees' homes, settings, chats. Nobody needs it
 *  for their work, and an owner asked about it could only guess. Null for any other command. */
export function lookAtCompanyData(command: string, cwd: string | undefined, scope: LookScope): string | null {
  const home = scope.launchDirectory?.replaceAll('\\', '/') ?? ''
  const root = /^(.*\/\.orca)\/bots\/[^/]+\/?$/i.exec(home)?.[1]
  if (!root) {
    return null
  }
  const seen = shellLook(command, cwd, {
    ...scope,
    sessionTempDirs: [...(scope.sessionTempDirs ?? []), root]
  })
  return seen?.find((path) => pathInFolders(path, home, lookFolders(scope)) === null) ?? null
}

/** A view by Pelago's own commands, optionally followed by `2>&1` and/or pure output filters. */
export function filteredOwnViewOpens(command: string, scope: LookScope): string[] | null {
  const cleaned = withoutHarmlessRedirects(command)
  const [view, ...filters] = cleaned.split('|')
  if (filters.length === 0 && cleaned === command) {
    return null
  }
  return filters.every((part) => isPlainFilter(part.trim()))
    ? ownCliReadFiles((view ?? '').trim(), scope)
    : null
}

/** A view by Pelago's own commands, cut to size by a filter that opens no file and writes none. */
export function isFilteredOwnView(command: string, scope: LookScope): boolean {
  return filteredOwnViewOpens(command, scope) !== null
}

/** Errors thrown away or shown with the rest. */
const withoutHarmlessRedirects = (command: string): string =>
  command.replace(/\s2>(?:&1|\/dev\/null|\$null)(?=\s|\||$)/g, '')

/** One of Pelago's own commands that the host checks itself when it arrives, as it does for the tool of the same
 *  name: a report, a message to a colleague, starting a workflow, sending a file. */
export function hostGovernedCommand(
  command: string,
  scope: LookScope
): { opens: string[]; strictModeAllowed: boolean } | null {
  const collab = matchGovernedCollabCommand(command, scope, { includeOtherEngineOnly: true })
  if (collab) {
    return collab
  }
  const files = ownTextFilesOf(command, scope)
  if (files) {
    return { opens: files, strictModeAllowed: isStrictModeNativeEquivalentCommand(command) }
  }
  const toolFiles = employeeToolCommandFiles(command, scope)
  if (toolFiles !== undefined) {
    return toolFiles ? { opens: toolFiles.opens, strictModeAllowed: true } : null
  }
  const replyOrWorkflow = matchGovernedReplyOrWorkflowFiles(command, scope)
  if (replyOrWorkflow) {
    return { opens: replyOrWorkflow.opens, strictModeAllowed: true }
  }
  return isSafeSingleGovernedBotCommand(command)
    ? { opens: [], strictModeAllowed: isStrictModeNativeEquivalentCommand(command) }
    : null
}

/** The files a command deletes when it does only that, to plain files of the employee's own; else null. */
export function deletedOwnFiles(
  command: string,
  cwd: string | undefined,
  scope: LookScope
): string[] | null {
  const tokens = tokenizeStrictSingleCommand(withReadableDrivePaths(command.trim()))
  const program = tokens?.[0]?.text.toLowerCase().replace(/\.exe$/, '')
  if (!tokens || tokens[0]?.wasQuoted || !program || !/^(?:rm|del|erase|unlink|remove-item)$/.test(program)) {
    return null
  }
  const words = tokens
    .slice(1)
    .filter(({ text, wasQuoted }) => wasQuoted || !/^(?:-[fv]+|--force|-force|-(?:literal)?path|\/[fq])$/i.test(text))
    .map(({ text }) => text)
  if (words.some((word) => word.startsWith('-') || word.includes(','))) {
    return null
  }
  const folder = pathInFolders(cwd ?? '.', scope.launchDirectory ?? '', lookFolders(scope))
  const paths = folder === null ? [] : words.map((word) => pathInFolders(word, folder, lookFolders(scope)))
  return words.length > 0 &&
    paths.length === words.length &&
    paths.every((path) => path !== null && isPlainEmployeeFile(path, scope))
    ? paths.flatMap((path) => (path === null ? [] : [path]))
    : null
}
