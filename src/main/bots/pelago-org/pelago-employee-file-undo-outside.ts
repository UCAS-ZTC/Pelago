// Undo for a file that lies in the owner's own folder.
import { lstat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, resolve } from 'node:path'
import { isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import { canonicalAcrossWsl } from '../../pelago-direct/pelago-direct-path-primitives'
import { assertNoSymlinkBetween } from '../../pelago-direct/pelago-direct-path-sandbox'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { isForbiddenOwnerNamedWritePath } from '../owner-named-places/owner-named-write-policy'
import { normalizeAuditPath } from './pelago-employee-file-undo-types'
import type { ResolvedUndoTarget } from './pelago-employee-file-undo-history'

/** A file of the owner outside every folder of the employee. That it may be undone at all is for the record to say:
 *  only what this employee changed in this chat, with the owner's word, is in it. */
export async function outsideUndoTarget(rawPath: string): Promise<ResolvedUndoTarget | null> {
  const named = rawPath.trim()
  if (!isAbsolute(named) || isForbiddenOwnerNamedWritePath(named)) {
    return null
  }
  const asGiven = resolve(windowsFsPath(named))
  const targetAbs = normalizeAuditPath(await canonicalAcrossWsl(asGiven))
  const realRoot = dirname(targetAbs)
  const info = await lstat(windowsFsPath(asGiven)).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (isForbiddenOwnerNamedWritePath(targetAbs) || info?.isSymbolicLink() || (info && !info.isFile())) {
    return null
  }
  await assertNoSymlinkBetween(realRoot, targetAbs)
  return { realRoot, targetAbs, displayPath: targetAbs, relPosix: basename(targetAbs) }
}
