// An agent that saves the long outputs of its own tools reads them again: that is no look outside.
import { realpath } from 'node:fs/promises'
import type { EmployeeAction } from '../../employee-actions/employee-action'
import { pathInFolders } from '../../employee-actions/employee-shell-looks'

/** Decided by name now; `onEscape` when the real place of a file turns out to be another. */
export function readsOwnOutput(
  action: EmployeeAction,
  own: string | undefined,
  onEscape: () => void
): boolean {
  const isInside = (path: string): boolean => own !== undefined && pathInFolders(path, own, [own]) !== null
  if (action.kind !== 'read' || !action.paths.every(isInside)) {
    return false
  }
  for (const path of action.paths) {
    void realpath(path).then(
      (real) => {
        if (!isInside(real)) {
          onEscape()
        }
      },
      // Nothing there, so nothing was read.
      () => undefined
    )
  }
  return true
}
