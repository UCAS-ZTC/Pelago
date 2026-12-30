// Shell commands that only look at workspace files (`dir`, `cat notes.md`). Running them would skip the path
// sandbox, and asking the owner about a plain read is noise, so the model is sent to the matching file tool.
import { posix } from 'node:path'
import { isShortSleepCommand } from './pelago-cli-command-check'
import { isPlainFilter } from '../employee-actions/employee-shell-filters'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import { countingReason } from './pelago-direct-count-command'
import { ownFileDeleteRedirect } from './pelago-direct-file-delete-command'
import { isEmployeeHome } from './pelago-direct-plain-read'
import { isPureCalculation, nodeSumRedirectReason } from './pelago-direct-pure-calculation'
import { isStrictReadOnlyShellCommand, PRINTING_CMDS } from './pelago-direct-readonly-shell'

export type DirectFileReadTool = 'list_files' | 'read_file' | 'grep'

const TOOL_BY_COMMAND: ReadonlyMap<string, DirectFileReadTool> = new Map([
  ...['ls', 'dir', 'gci', 'get-childitem', 'tree', 'gi', 'get-item', 'test-path'].map(
    (name) => [name, 'list_files'] as const
  ),
  ...['cat', 'type', 'gc', 'get-content', 'head', 'tail'].map(
    (name) => [name, 'read_file'] as const
  ),
  ...['grep', 'rg', 'findstr', 'sls', 'select-string'].map((name) => [name, 'grep'] as const)
])

/** `/b` and `/s` are cmd.exe switches, not paths. */
const CMD_SWITCH_RE = /^\/[a-z]$/i
/** ripgrep can start a program of the caller's choice. */
const PROGRAM_FLAG_RE = /^--(?:pre|hostname-bin)(?:$|=)/i

function isInsideFolders(arg: string, folders: readonly string[]): boolean {
  const path = posix.normalize(arg)
  if (path.split('/').includes('..')) {
    return false
  }
  if (!path.startsWith('/') && !/^[a-z]:/i.test(path)) {
    // `env:TOKEN` is no file.
    return !path.includes(':')
  }
  const folded = path.toLowerCase()
  return folders.some((folder) => {
    const root = posix
      .normalize(folder.trim().replaceAll('\\', '/'))
      .replace(/\/+$/, '')
      .toLowerCase()
    return root !== '' && (folded === root || folded.startsWith(`${root}/`))
  })
}

/** The file tool that does the same job; null when the command is anything other than one plain read inside
 *  the workspace or a shared folder. A match is never run, so slashes and globs are folded only to
 *  recognise the command. */
export function directFileToolForReadCommand(
  command: string,
  launchDirectory?: string,
  sharedFolders: readonly string[] = []
): DirectFileReadTool | null {
  const tokens = tokenizeStrictSingleCommand(
    command.trim().replaceAll('\\', '/').replace(/[*?]/g, '_')
  )
  const name = tokens?.[0]?.text.toLowerCase().replace(/\.exe$/, '')
  const tool = name ? TOOL_BY_COMMAND.get(name) : undefined
  if (!tokens || !tool) {
    return null
  }
  const folders = launchDirectory ? [launchDirectory, ...sharedFolders] : sharedFolders
  const plain = tokens
    .slice(1)
    .every(
      ({ text }) =>
        !PROGRAM_FLAG_RE.test(text) &&
        (CMD_SWITCH_RE.test(text) || isInsideFolders(text, folders))
    )
  return plain ? tool : null
}

export function directFileToolRedirectReason(tool: DirectFileReadTool): string {
  return `Nothing was run. Reading workspace files needs no shell and no owner approval: call the ${tool} tool instead (list_files for folders, read_file for one file, grep to search).`
}

/** `Get-ChildItem | Select-Object Name`: what only cuts or sorts the answer changes nothing about the look. */
function withoutFilters(command: string): string {
  const [look = '', ...filters] = command.split('|').map((part) => part.trim())
  return filters.length > 0 && filters.every(isPlainFilter) ? look : command
}

/** Changes nothing and tells nothing: the way people start or label a row of commands. */
const FILLER_COMMANDS: ReadonlySet<string> = new Set(['cd', 'set-location', ...PRINTING_CMDS])

/** For `git status; type src\price.js; type package.json`: how to do each thing without asking anybody.
 *  Null when one part needs an answer. Nothing of it is run, so a split inside quotes only means null. */
export function chainedReadsRedirectReason(
  command: string,
  scope: { launchDirectory?: string; folders: readonly string[]; actsForOwner?: boolean }
): string | null {
  const parts = command
    .replace(/\s2>\s?(?:&1|nul|\$null|\/dev\/null)(?=\s|$|[;&])/gi, '')
    .split(/;|&&?|\r?\n/)
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length < 2) {
    return null
  }
  const alone: string[] = []
  const withTool: string[] = []
  for (const part of parts) {
    const tool = directFileToolForReadCommand(withoutFilters(part), scope.launchDirectory, scope.folders)
    if (tool) {
      withTool.push(`${tool} for \`${part}\``)
    } else if (/^git remote (?:-v|--verbose)$/i.test(part)) {
      // Its addresses may carry a password; the names are enough to go on with.
      alone.push('`git remote`')
    } else if (
      FILLER_COMMANDS.has(tokenizeStrictSingleCommand(part)?.[0]?.text.toLowerCase() ?? '')
    ) {
      continue
    } else if (
      isStrictReadOnlyShellCommand(part, { actsForOwner: scope.actsForOwner }) ||
      (scope.actsForOwner !== false && (isShortSleepCommand(part) || isPureCalculation(part, scope.launchDirectory)))
    ) {
      alone.push(`\`${part}\``)
    } else if (isEmployeeHome(scope.launchDirectory) && ownFileDeleteRedirect(part, undefined, scope)) {
      withTool.push(`delete_file, once per file, for \`${part}\``)
    } else {
      return null
    }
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

/** How to look without a shell and without asking, for one plain look or a row of them; null for anything else. */
export function plainLookRedirectReason(
  command: string,
  scope: { launchDirectory?: string; folders: readonly string[]; actsForOwner?: boolean }
): string | null {
  const tool = directFileToolForReadCommand(withoutFilters(command), scope.launchDirectory, scope.folders)
  return tool
    ? directFileToolRedirectReason(tool)
    : (nodeSumRedirectReason(command) ??
        countingReason(command) ??
        chainedReadsRedirectReason(command, scope))
}
