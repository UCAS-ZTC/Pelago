// Where a path really leads. The rules go by name, and a link can give a harmless name to anything.
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import {
  resolveSandboxedDirPath,
  resolveSandboxedReadPath,
  resolveSandboxedWritePath
} from '../pelago-direct/pelago-direct-path-sandbox'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import type { EmployeeActionVerdict } from './employee-action-rules'

type Places = Pick<
  DirectToolDispatchContext,
  | 'launchDirectory'
  | 'readonlyAllowedDirs'
  | 'readonlyAllowedFiles'
  | 'subordinateHomes'
  | 'writableAllowedDirs'
  | 'externalWriteScope'
  | 'actsForOwner'
>

async function readPathError(path: string, places: Places): Promise<string | null> {
  try {
    await resolveSandboxedReadPath(places.launchDirectory, path, places)
    return null
  } catch (error) {
    if (isENOENT(error)) {
      // Nothing is there to be read.
      return null
    }
    const readMsg = error instanceof Error ? error.message : 'This file cannot be read.'
    try {
      await resolveSandboxedDirPath(places.launchDirectory, path, places)
      return null
    } catch {
      return readMsg
    }
  }
}

async function writePathError(path: string, places: Places): Promise<string | null> {
  try {
    await resolveSandboxedWritePath(places.launchDirectory, path, places)
    return null
  } catch (error) {
    return error instanceof Error ? error.message : 'This file cannot be written here.'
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
      access === 'read' ? readPathError(path, places) : writePathError(path, places)
    )
  )
  return checked.every((err) => err === null)
}

/** Checks real destinations for every passing verdict. Employee-tool commands fail directly with a
 *  clear refusal instead of asking the owner, because the command itself enforces the same sandbox. */
export async function checkVerdictPlaces(
  verdicts: readonly EmployeeActionVerdict[],
  places: Places
): Promise<{ ok: true } | { ok: false; refusal?: string }> {
  for (const verdict of verdicts) {
    if (verdict.answer !== 'pass') {
      continue
    }
    const primaryAccess: 'read' | 'write' = verdict.call?.tool === 'write_file' ? 'write' : 'read'
    for (const path of verdict.opens) {
      const err =
        primaryAccess === 'write'
          ? await writePathError(path, places)
          : await readPathError(path, places)
      if (err !== null) {
        return verdict.isEmployeeToolCommand ? { ok: false, refusal: err } : { ok: false }
      }
    }
    for (const path of verdict.writes ?? []) {
      const err = await writePathError(path, places)
      if (err !== null) {
        return verdict.isEmployeeToolCommand ? { ok: false, refusal: err } : { ok: false }
      }
    }
  }
  return { ok: true }
}
