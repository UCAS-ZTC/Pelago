// A file that is still to be made in a folder the owner named, as the task of a manager names it.
import { lstat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { isDescendantOrEqual, isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import { canonicalAcrossWsl } from '../../pelago-direct/pelago-direct-path-primitives'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { extractRawPathCandidates, type ResolvedOwnerNamedPlace } from './owner-named-path-extract'
import type { OwnerNamedPathPolicyOptions } from './owner-named-path-policy'
import { isForbiddenOwnerNamedWritePath } from './owner-named-write-policy'

/** Up to the ending of the name: words may follow it without a space. */
const FILE_PATH_RE = /^.*\.[A-Za-z0-9]{1,8}(?![A-Za-z0-9])/

/** Only that one file, and only while there is none: the rest of the folder is not opened for whoever does the task. */
export async function newFilesOfTask(
  taskTexts: readonly string[],
  parentPlaces: readonly ResolvedOwnerNamedPlace[],
  policyOptions?: OwnerNamedPathPolicyOptions
): Promise<ResolvedOwnerNamedPlace[]> {
  const folders = parentPlaces.filter(
    (place) => place.kind === 'dir' && !place.wasSymlink && place.fileEditAllowed !== false
  )
  if (folders.length === 0) {
    return []
  }
  const found = new Map<string, ResolvedOwnerNamedPlace>()
  for (const { raw } of taskTexts.flatMap((text) => extractRawPathCandidates(text))) {
    const named = FILE_PATH_RE.exec(raw)?.[0]
    if (!named || isForbiddenOwnerNamedWritePath(named, policyOptions)) {
      continue
    }
    const path = await canonicalAcrossWsl(resolve(windowsFsPath(named))).catch(() => null)
    if (
      path === null ||
      isForbiddenOwnerNamedWritePath(path, policyOptions) ||
      !folders.some((folder) => path !== folder.path && isDescendantOrEqual(path, folder.path))
    ) {
      continue
    }
    const isMissing = await lstat(windowsFsPath(path)).then(() => false, isENOENT)
    if (isMissing) {
      found.set(path, { kind: 'file', path, lexicalPath: path, wasSymlink: false, fileEditAllowed: true })
    }
  }
  return [...found.values()]
}
