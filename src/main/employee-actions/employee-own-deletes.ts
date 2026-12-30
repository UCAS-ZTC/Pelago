// The employee's own files a command clears away, whatever it is written in, and what it looks at besides.
import type { DirectReadScope } from '../pelago-direct/pelago-direct-plain-read'
import { ownFilesOfPatternDelete } from '../pelago-direct/pelago-direct-own-pattern-delete'
import { ownFilesOfScriptDelete } from '../pelago-direct/pelago-direct-script-delete'
import { deletedOwnFiles } from './employee-shell-looks'

export type OwnDeletes = { files: string[]; opens: string[] }

/** Null for a command that deletes nothing, or anything that is not the employee's own. */
export function ownDeletesOf(
  command: string,
  cwd: string | undefined,
  scope: DirectReadScope
): OwnDeletes | null {
  const files = ownFilesOfPatternDelete(command, cwd, scope) ?? deletedOwnFiles(command, cwd, scope)
  if (files) {
    return { files, opens: [] }
  }
  const script = ownFilesOfScriptDelete(command, cwd, scope)
  return script && { files: script.files, opens: script.opens.filter((path) => !script.files.includes(path)) }
}
