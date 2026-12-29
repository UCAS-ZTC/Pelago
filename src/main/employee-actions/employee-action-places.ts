// Where a path really leads. The rules go by name, and a link can give a harmless name to anything.
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import {
  resolveSandboxedDirPath,
  resolveSandboxedReadPath,
  resolveSandboxedWritePath
} from '../pelago-direct/pelago-direct-path-sandbox'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'

type Places = Pick<
  DirectToolDispatchContext,
  | 'launchDirectory'
  | 'readonlyAllowedDirs'
  | 'subordinateHomes'
  | 'writableAllowedDirs'
  | 'actsForOwner'
>

async function isReadable(path: string, places: Places): Promise<boolean> {
  try {
    await resolveSandboxedReadPath(places.launchDirectory, path, places)
    return true
  } catch (error) {
    if (isENOENT(error)) {
      // Nothing is there to be read.
      return true
    }
  }
  try {
    await resolveSandboxedDirPath(places.launchDirectory, path, places)
    return true
  } catch {
    return false
  }
}

/** Whether every path stays in the employee's folders when it is followed, with no link on the way. */
export async function pathsStayInside(
  paths: readonly string[],
  access: 'read' | 'write',
  places: Places
): Promise<boolean> {
  const checked = await Promise.all(
    paths.map((path) =>
      access === 'read'
        ? isReadable(path, places)
        : resolveSandboxedWritePath(places.launchDirectory, path, places).then(
            () => true,
            () => false
          )
    )
  )
  return checked.every(Boolean)
}
