// The employee's own files a command clears away, whatever it is written in, and what it looks at besides.
import { parseOwnPlainFileDeleteChain } from '../pelago-direct/pelago-direct-own-delete-parse'
import { ownFilesOfPatternDelete } from '../pelago-direct/pelago-direct-own-pattern-delete'
import type { DirectReadScope } from '../pelago-direct/pelago-direct-plain-read'
import { ownFilesOfScriptDelete } from '../pelago-direct/pelago-direct-script-delete'
import { shellLook } from './employee-shell-looks'

export type OwnDeletes = { files: string[]; opens: string[] }

/** Null for a command that deletes nothing, or anything that is not the employee's own. */
export function ownDeletesOf(
  command: string,
  cwd: string | undefined,
  scope: DirectReadScope
): OwnDeletes | null {
  const plainChain = parseOwnPlainFileDeleteChain(command, cwd, scope, (tail, tailCwd, tailScope) =>
    shellLook(tail, tailCwd, tailScope)
  )
  if (plainChain) {
    return {
      files: plainChain.files,
      opens: plainChain.opens.filter((path) => !plainChain.files.includes(path))
    }
  }
  const patternFiles = ownFilesOfPatternDelete(command, cwd, scope)
  if (patternFiles) {
    return { files: patternFiles, opens: [] }
  }
  const script = ownFilesOfScriptDelete(command, cwd, scope)
  return script && { files: script.files, opens: script.opens.filter((path) => !script.files.includes(path)) }
}
