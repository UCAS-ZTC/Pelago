// Where a path really leads. The rules go by name, and a link can give a harmless name to anything.
import { lstat } from 'node:fs/promises'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { registeredProjectFolders } from '../bots/pelago-registered-project-filter'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import {
  resolveSandboxedDirPath,
  resolveSandboxedReadPath,
  resolveSandboxedWritePath
} from '../pelago-direct/pelago-direct-path-sandbox'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import type { EmployeeActionVerdict } from './employee-action-rules'

type Places = Pick<
  DirectToolDispatchContext,
  | 'launchDirectory'
  | 'readonlyAllowedDirs'
  | 'registeredProjectDirs'
  | 'readonlyAllowedFiles'
  | 'subordinateHomes'
  | 'writableAllowedDirs'
  | 'externalWriteScope'
  | 'actsForOwner'
  | 'isStructuredWorkerSession'
  | 'platform'
> & {
  readOnlyMode?: ReadOnlySessionMode | null
  governancePolicy?: PelagoGovernancePolicy
  isIsolatedStep?: boolean
}

function placesWithRegistered(places: Places, includeRegistered: boolean): Places {
  if (!includeRegistered) {
    return places
  }
  const regDirs = registeredProjectFolders(places)
  if (regDirs.length === 0) {
    return places
  }
  return {
    ...places,
    readonlyAllowedDirs: [...new Set([...(places.readonlyAllowedDirs ?? []), ...regDirs])]
  }
}

async function readPathError(path: string, places: Places): Promise<string | null> {
  try {
    await resolveSandboxedReadPath(places.launchDirectory, path, places)
    return null
  } catch (error) {
    if (isENOENT(error)) {
      const sym = await lstat(windowsFsPath(path)).catch(() => null)
      if (sym?.isSymbolicLink()) {
        return `Refusing to inspect through symbolic link "${path}".`
      }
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
  places: Places,
  options?: { allowRegisteredProjects?: boolean }
): Promise<boolean> {
  const effective = placesWithRegistered(places, access === 'read' && options?.allowRegisteredProjects === true)
  const checked = await Promise.all(
    paths.map((path) =>
      access === 'read' ? readPathError(path, effective) : writePathError(path, effective)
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
    const allowRegistered = primaryAccess === 'read' && verdict.call?.tool !== 'read_file'
    const readPlaces = placesWithRegistered(places, allowRegistered)
    for (const path of verdict.opens) {
      const err =
        primaryAccess === 'write'
          ? await writePathError(path, places)
          : await readPathError(path, readPlaces)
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
