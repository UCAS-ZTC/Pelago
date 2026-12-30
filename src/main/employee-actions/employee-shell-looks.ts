// Shell commands that only look, or that only run one of Pelago's own governed commands. Pelago Direct sends its
// model to a file tool instead; another engine has no such tool here, and its request can only be allowed or
// refused. So the command itself is allowed to run, and is read far more strictly than a hint would need.
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { isShortSleepCommand } from '../pelago-direct/pelago-cli-command-check'
import { matchCatalogHostCommand } from '../pelago-direct/pelago-cli-host-command'
import { judgeOwnCliChain } from '../pelago-direct/pelago-direct-governed-chain'
import { isPureCalculation } from '../pelago-direct/pelago-direct-pure-calculation'
import { readOnlyPythonCommandOpens } from '../pelago-direct/pelago-direct-python-fs-check'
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
  isPlainEmployeeFile,
  isProtectedDirectRead
} from '../pelago-direct/pelago-direct-plain-read'
import { splitReadOnlyChain, splitTrailingPlainFilters } from '../pelago-direct/pelago-direct-readonly-chain'
import {
  checkExistenceTargetInScope,
  parseStrictExistenceCommand
} from '../pelago-direct/pelago-direct-readonly-existence'
import {
  isStrictReadOnlyShellCommand,
  parseStrictReadOnlyGitCommand,
  PRINTING_CMDS
} from '../pelago-direct/pelago-direct-readonly-shell'
import { isPlainFilter } from './employee-shell-filters'
import {
  isPathWithinFolder as within,
  lookFolders,
  ownAndSharedFolders,
  pathInFolders,
  resolveLookTarget
} from './employee-shell-look-paths'
import {
  extractLookPathWords,
  showsGitFileContents,
  withSafePsFilterPatterns
} from './employee-shell-look-switches'
import { searchedPlaces } from './employee-shell-searches'

export { pathInFolders }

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

/** Git shows what stood in a file, also in one that holds a secret. Pelago Direct leaves those files out when it
 *  runs the command; a command another engine runs cannot be changed. */
export function showsFilesOfGit(command: string): boolean {
  return showsGitFileContents(command)
}

const PYTHON_VERSION_RE = /^(?:python3?|py)(?:\.exe)?[ \t]+(?:--version|-V)$/i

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
  const trimmedPart = part.trim()
  if (
    (!/^git(?:\.exe)?(?:\s|$)/i.test(trimmedPart) && isStrictReadOnlyShellCommand(part, { actsForOwner: true })) ||
    isShortSleepCommand(part) ||
    isPureCalculation(part, folder, undefined, scope.extraShadowNames) ||
    (scope.readOnlyMode == null && (/^get-location$/i.test(trimmedPart) || PYTHON_VERSION_RE.test(trimmedPart)))
  ) {
    return { folder, paths: [] }
  }
  const existence = parseStrictExistenceCommand(part)
  if (existence) {
    const resolved = resolveLookTarget(existence.targetPath, folder, scope, true)
    const matchedRoot = resolved ? (lookFolders(scope).find((dir) => within(resolved, dir)) ?? null) : null
    const safePath = checkExistenceTargetInScope(existence, resolved, matchedRoot, scope)
    return safePath ? { folder, paths: [safePath] } : null
  }
  if (scope.readOnlyMode == null) {
    const pyOpens = readOnlyPythonCommandOpens(part, { ...scope, cwd: folder })
    if (pyOpens !== null) {
      return { folder, paths: pyOpens }
    }
  }
  const tokens = tokenizeStrictSingleCommand(withReadableDrivePaths(withSafePsFilterPatterns(part))) ?? []
  const [first, ...rest] = tokens
  if (!first || first.wasQuoted) {
    return null
  }
  const searched = searchedPlaces(tokens)
  if (searched !== null) {
    const folders = lookFolders(scope)
    const places = searched.map((word) => resolveLookTarget(word, folder, scope, true))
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
  const allowFiles = SHOWS.has(program) || ITEM_PROBES.has(program)
  const paths = words.map((word) => resolveLookTarget(word, folder, scope, allowFiles))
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
  if (scope.readOnlyMode == null) {
    const pyOpens = readOnlyPythonCommandOpens(command, { ...scope, cwd: folder })
    if (pyOpens !== null) {
      return pyOpens
    }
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

/** Pelago's own commands that the host checks itself when they arrive, as it does for the tools of the same
 *  names: a report, a message to a colleague, starting a workflow, sending a file. One or several in a line. */
export function hostGovernedCommand(
  command: string,
  scope: LookScope
): { opens: string[]; strictModeAllowed: boolean } | null {
  return (
    singleHostGovernedCommand(command, scope) ??
    judgeOwnCliChain(command, scope, (part) => singleHostGovernedCommand(part, scope))
  )
}

function singleHostGovernedCommand(
  command: string,
  scope: LookScope
): { opens: string[]; strictModeAllowed: boolean } | null {
  const collab = matchGovernedCollabCommand(command, scope, { includeOtherEngineOnly: true })
  if (collab) {
    return collab
  }
  const hostCmd = matchCatalogHostCommand(command, scope)
  if (hostCmd) {
    return hostCmd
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
  const ownFolders = ownAndSharedFolders(scope)
  const folder = pathInFolders(cwd ?? '.', scope.launchDirectory ?? '', ownFolders)
  const paths = folder === null ? [] : words.map((word) => pathInFolders(word, folder, ownFolders))
  return words.length > 0 &&
    paths.length === words.length &&
    paths.every((path) => path !== null && isPlainEmployeeFile(path, scope))
    ? paths.flatMap((path) => (path === null ? [] : [path]))
    : null
}
