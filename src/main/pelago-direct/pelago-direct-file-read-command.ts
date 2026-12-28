// Shell commands that only look at workspace files (`dir`, `cat notes.md`). Running them would skip the path
// sandbox, and asking the owner about a plain read is noise, so the model is sent to the matching file tool.
import { posix } from 'node:path'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'

export type DirectFileReadTool = 'list_files' | 'read_file' | 'grep'

const TOOL_BY_COMMAND: ReadonlyMap<string, DirectFileReadTool> = new Map([
  ...['ls', 'dir', 'gci', 'get-childitem', 'tree'].map((name) => [name, 'list_files'] as const),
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
    return true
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
