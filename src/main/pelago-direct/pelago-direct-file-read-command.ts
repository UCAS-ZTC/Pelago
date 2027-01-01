// Shell commands that only look at workspace files (`dir`, `cat notes.md`). Running them would skip the path
// sandbox, and asking the owner about a plain read is noise, so the model is sent to the matching file tool.
import { posix } from 'node:path'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import {
  isPathWithinFolderCaseAware,
  type RegisteredProjectScope
} from '../bots/pelago-registered-project-filter'
import { runsOnlyOwnCli } from '../bots/bot-look-around-policy'
import { isShortSleepCommand, stripShortWaitPrefix } from './pelago-cli-command-check'
import { withReadableDrivePaths } from './pelago-direct-command-quotes'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import { countingReason } from './pelago-direct-count-command'
import { ownFileDeleteRedirect } from './pelago-direct-file-delete-command'
import { isOwnCliRead } from './pelago-direct-own-cli-read'
import {
  type DirectReadScope,
  isEmployeeHome,
  isProtectedDirectRead,
  pathMatchesAllowedFile
} from './pelago-direct-plain-read'
import { isPureCalculation, nodeSumRedirectReason } from './pelago-direct-pure-calculation'
import {
  isInsideLookFolders,
  resolveReadableCdTarget,
  resolveScopeLookDirs
} from './pelago-direct-file-read-scope'
import { readOnlyPythonCommandOpens } from './pelago-direct-python-fs-check'
import { splitReadOnlyChain, splitTrailingPlainFilters } from './pelago-direct-readonly-chain'
import {
  checkExistenceTargetInScope,
  parseStrictExistenceCommand
} from './pelago-direct-readonly-existence'
import {
  isStrictReadOnlyShellCommand,
  parseStrictReadOnlyGitCommand,
  PRINTING_CMDS
} from './pelago-direct-readonly-shell'

export type DirectFileReadTool = 'list_files' | 'read_file' | 'grep'

export type PlainLookScope = RegisteredProjectScope & {
  folders: readonly string[]
  webAccessPolicy?: PelagoWebAccessPolicy
  secrets?: readonly string[]
}

const DIR_LIST_CMDS = new Set(['ls', 'dir', 'gci', 'get-childitem', 'tree'])
const TOOL_BY_COMMAND: ReadonlyMap<string, DirectFileReadTool> = new Map([
  ...['ls', 'dir', 'gci', 'get-childitem', 'tree', 'gi', 'get-item', 'test-path', 'resolve-path'].map(
    (name) => [name, 'list_files'] as const
  ),
  ...['cat', 'type', 'gc', 'get-content', 'format-hex', 'head', 'tail'].map(
    (name) => [name, 'read_file'] as const
  ),
  ...['grep', 'rg', 'findstr', 'sls', 'select-string'].map((name) => [name, 'grep'] as const)
])

/** `/b` and `/s` are cmd.exe switches, not paths. */
const CMD_SWITCH_RE = /^\/[a-z]$/i
/** ripgrep can start a program of the caller's choice. */
const PROGRAM_FLAG_RE = /^--(?:pre|hostname-bin)(?:$|=)/i

/** The file tool that does the same job; null when the command is anything other than one plain read inside
 *  the workspace or an authorized read-only folder/file. */
export function directFileToolForReadCommand(
  command: string,
  launchDirectory?: string,
  sharedFolders: readonly string[] = [],
  options?: {
    readonlyAllowedFiles?: readonly string[]
    externalOnlySet?: ReadonlySet<string>
    listSearchDirs?: readonly string[]
    listSearchExternalOnlySet?: ReadonlySet<string>
    scope?: RegisteredProjectScope
  }
): DirectFileReadTool | null {
  const platform = options?.scope?.platform
  const baseFolders = launchDirectory ? [launchDirectory, ...sharedFolders] : sharedFolders
  const exist = parseStrictExistenceCommand(command)
  if (exist) {
    const slashed = exist.targetPath.replaceAll('\\', '/')
    const isAbs = slashed.startsWith('/') || /^[a-z]:\//i.test(slashed)
    const resolved = posix.normalize(
      isAbs ? slashed : launchDirectory ? `${launchDirectory.replaceAll('\\', '/')}/${slashed}` : slashed
    )
    const inDir = isInsideLookFolders(resolved, baseFolders, options?.externalOnlySet, { platform })
    const matchedFile = !inDir && options?.scope ? pathMatchesAllowedFile(exist.targetPath, options.scope) : null
    if (inDir || matchedFile) {
      const target = matchedFile ?? resolved
      const matchedRoot = inDir
        ? (baseFolders.find((f) => isPathWithinFolderCaseAware(target, f, platform)) ?? null)
        : null
      return checkExistenceTargetInScope(exist, target, matchedRoot, options?.scope ?? {}) ? 'list_files' : null
    }
    return null
  }
  const tokens = tokenizeStrictSingleCommand(
    command.trim().replaceAll('\\', '/').replace(/[*?]/g, '_'),
    { allowQuotedCommaLists: true }
  )
  const name = tokens?.[0]?.text.toLowerCase().replace(/\.exe$/, '')
  const tool = name ? TOOL_BY_COMMAND.get(name) : undefined
  // The grep tool shows lines and does not count them.
  if (!tokens || !tool || !name || (tool === 'grep' && tokens.some(({ text }) => /^(?:-[hinrw]*c[hinrw]*|--count)$/.test(text)))) {
    return null
  }
  const isRegisteredListOrSearch = (DIR_LIST_CMDS.has(name) || tool === 'grep') && Boolean(options?.listSearchDirs)
  const folders = isRegisteredListOrSearch ? options!.listSearchDirs! : (sharedFolders.length > 0 ? sharedFolders : baseFolders)
  const extSet = isRegisteredListOrSearch ? options!.listSearchExternalOnlySet : options?.externalOnlySet
  if (launchDirectory && !isInsideLookFolders(launchDirectory.replaceAll('\\', '/'), folders, extSet, { platform })) {
    return null
  }
  const cwdInExternal = Boolean(
    launchDirectory &&
      extSet &&
      folders.some((f) => {
        const clean = posix.normalize(f.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
        const key = (platform ?? process.platform) === 'win32' || /^[a-z]:\//i.test(clean) ? clean.toLowerCase() : clean
        return extSet.has(key) && isPathWithinFolderCaseAware(launchDirectory.replaceAll('\\', '/'), clean, platform)
      })
  )
  const allowFiles =
    tool === 'read_file' || name === 'test-path' || name === 'resolve-path' || name === 'gi' || name === 'get-item'
  const fileScope: DirectReadScope | null =
    allowFiles && (options?.readonlyAllowedFiles?.length || options?.scope?.readonlyAllowedFiles?.length)
      ? {
          ...options?.scope,
          readonlyAllowedFiles: options?.readonlyAllowedFiles ?? options?.scope?.readonlyAllowedFiles
        }
      : null
  const plain = tokens.slice(1).every(({ text, wasQuoted }) => {
    if (PROGRAM_FLAG_RE.test(text)) {
      return false
    }
    if (CMD_SWITCH_RE.test(text)) {
      return true
    }
    const checkRelativeAsPath = cwdInExternal && (wasQuoted || !text.startsWith('-'))
    if (
      isInsideLookFolders(text, folders, extSet, {
        platform,
        currentCwd: launchDirectory,
        checkRelativeAsPath
      })
    ) {
      return true
    }
    return Boolean(fileScope && pathMatchesAllowedFile(text, fileScope) !== null && !isProtectedDirectRead(text, fileScope))
  })
  return plain ? tool : null
}

export function directFileToolRedirectReason(tool: DirectFileReadTool): string {
  return `Nothing was run. Reading workspace files needs no shell and no owner approval: call the ${tool} tool instead (list_files for folders, read_file for one file, grep to search).`
}

/** Recognizes `git [-C <allowedDir>] remote -v|--verbose` and returns the safe `remote` command without `-v`. */
function safeGitRemoteWithoutVerbose(part: string, scope: PlainLookScope): string | null {
  if (/^git(?:\.exe)?\s+remote\s+(?:-v|--verbose)$/i.test(part)) {
    return 'git remote'
  }
  const tokens = tokenizeStrictSingleCommand(withReadableDrivePaths(part))
  if (
    !tokens ||
    tokens.length !== 5 ||
    tokens[0]!.wasQuoted ||
    !/^git(?:\.exe)?$/i.test(tokens[0]!.text) ||
    tokens[1]!.wasQuoted ||
    tokens[1]!.text !== '-C' ||
    tokens[3]!.wasQuoted ||
    tokens[3]!.text !== 'remote' ||
    tokens[4]!.wasQuoted ||
    !/^(?:-v|--verbose)$/.test(tokens[4]!.text)
  ) {
    return null
  }
  const dirText = tokens[2]!.text
  const withoutFlag = `git -C "${dirText}" remote`
  return parseStrictReadOnlyGitCommand(withoutFlag, scope) !== null ? withoutFlag : null
}

function isStandaloneReadPart(view: string, scope: PlainLookScope & { cwd?: string }): boolean {
  const trimmed = view.trim()
  return (
    isStrictReadOnlyShellCommand(view, scope) ||
    isOwnCliRead(view, scope) ||
    (scope.actsForOwner !== false &&
      (isShortSleepCommand(view) ||
        isPureCalculation(view, scope.cwd ?? scope.launchDirectory) ||
        readOnlyPythonCommandOpens(view, scope) !== null ||
        /^get-location$/i.test(trimmed) ||
        /^(?:python3?|py)(?:\.exe)?[ \t]+(?:--version|-V)$/i.test(trimmed)))
  )
}

/** For `git status; type src\price.js; type package.json`: how to do each thing without asking anybody.
 *  Null when one part needs an answer. Nothing of it is run, so a split inside quotes only means null. */
export function chainedReadsRedirectReason(command: string, scope: PlainLookScope): string | null {
  const parts = splitReadOnlyChain(command, { allowSingleAmpersand: true })
  if (!parts || parts.length < 2) {
    return null
  }
  const { dirs, externalOnlySet, listSearchDirs, listSearchExternalOnlySet } = resolveScopeLookDirs(scope)
  let currentCwd = scope.launchDirectory
  const alone: string[] = []
  const withTool: string[] = []
  for (const rawPart of parts) {
    const split = splitTrailingPlainFilters(rawPart, { allowWindowsNul: true })
    if (!split) {
      return null
    }
    const { view, filters, hadPipe } = split
    const cdTarget = resolveReadableCdTarget(
      view,
      currentCwd,
      listSearchDirs,
      listSearchExternalOnlySet,
      scope.platform
    )
    if (cdTarget !== null) {
      currentCwd = cdTarget
      continue
    }
    const partScope = currentCwd && currentCwd !== scope.launchDirectory ? { ...scope, cwd: currentCwd } : scope
    const tool = directFileToolForReadCommand(view, currentCwd, dirs, {
      readonlyAllowedFiles: scope.readonlyAllowedFiles,
      externalOnlySet,
      listSearchDirs,
      listSearchExternalOnlySet,
      scope
    })
    if (tool) {
      const display = hadPipe ? `${view} | ${filters.join(' | ')}` : view
      withTool.push(`${tool} for \`${display}\``)
      continue
    }
    const fillerTok = tokenizeStrictSingleCommand(withReadableDrivePaths(view))?.[0]
    if (fillerTok && !fillerTok.wasQuoted && PRINTING_CMDS.has(fillerTok.text.toLowerCase())) {
      continue
    }
    if (isStandaloneReadPart(view, partScope)) {
      const label =
        currentCwd && currentCwd !== scope.launchDirectory && /^git(?:\.exe)?\s+(?!-C\b)/i.test(view)
          ? view.replace(/^(git(?:\.exe)?)\s+/i, `$1 -C "${currentCwd}" `)
          : view
      alone.push(`\`${label}\``)
      continue
    }
    const remoteSafe = safeGitRemoteWithoutVerbose(view, partScope)
    if (remoteSafe) {
      // Its addresses may carry a password; the names are enough to go on with.
      alone.push(`\`${remoteSafe}\``)
      continue
    }
    // delete_file starts from the employee's own folder, wherever the command has gone.
    if (!split.hadPipe && currentCwd === scope.launchDirectory && isEmployeeHome(scope.launchDirectory) && ownFileDeleteRedirect(view, undefined, scope)) {
      withTool.push(`delete_file, once per file, for \`${view}\``)
      continue
    }
    return null
  }
  if (alone.length + withTool.length === 0) {
    return null
  }
  return [
    'Nothing was run. None of this needs approval when it is done one at a time.',
    ...(alone.length > 0 ? [`Run each by itself: ${alone.join(', ')}.`] : []),
    ...(withTool.length > 0 ? [`Use a file tool: ${withTool.join(', ')}.`] : [])
  ].join(' ')
}

/** Single read-only `git` or `gh` command piped into pure filters: tell Pelago Direct to drop the pipe. */
function filteredSingleReadRedirectReason(command: string, scope: PlainLookScope): string | null {
  const parts = splitReadOnlyChain(command)
  if (!parts || parts.length !== 1) {
    return null
  }
  const split = splitTrailingPlainFilters(parts[0]!, { allowWindowsNul: true })
  if (
    !split ||
    !split.hadPipe ||
    runsOnlyOwnCli(stripShortWaitPrefix(split.view)) ||
    !isStandaloneReadPart(split.view, scope)
  ) {
    return null
  }
  return `Nothing was run. None of this needs approval without the pipe. Run it by itself: \`${split.view}\`.`
}

/** How to look without a shell and without asking, for one plain look or a row of them; null for anything else. */
export function plainLookRedirectReason(command: string, scope: PlainLookScope): string | null {
  const { dirs, externalOnlySet, listSearchDirs, listSearchExternalOnlySet } = resolveScopeLookDirs(scope)
  const single = splitTrailingPlainFilters(command.trim(), { allowWindowsNul: true })
  const tool = single
    ? directFileToolForReadCommand(single.view, scope.launchDirectory, dirs, {
        readonlyAllowedFiles: scope.readonlyAllowedFiles,
        externalOnlySet,
        listSearchDirs,
        listSearchExternalOnlySet,
        scope
      })
    : null
  return tool
    ? directFileToolRedirectReason(tool)
    : (nodeSumRedirectReason(command) ??
        countingReason(command) ??
        chainedReadsRedirectReason(command, scope) ??
        filteredSingleReadRedirectReason(command, scope))
}
