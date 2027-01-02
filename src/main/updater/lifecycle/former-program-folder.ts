import { lstat, readdir, rmdir } from 'node:fs/promises'
import { win32 } from 'node:path'

// Up to 0.2.24 Pelago was installed in Programs\orca. The updater starts the installer in that folder,
// so Windows lets nobody remove the empty folder while the installer runs; it has ended by now.
const ATTEMPT_DELAYS_MS = [10_000, 60_000]

export type FormerProgramFolderInput = {
  platform: NodeJS.Platform
  isPackaged: boolean
  exePath: string
  localAppData: string | undefined
}

/** The former default folder, which is also that of an original Orca; null when it is not ours to look at. */
export function formerProgramFolder(input: FormerProgramFolderInput): string | null {
  if (input.platform !== 'win32' || !input.isPackaged || !input.localAppData) {
    return null
  }
  const folder = win32.join(input.localAppData, 'Programs', 'orca')
  return win32.dirname(input.exePath).toLowerCase() === folder.toLowerCase() ? null : folder
}

/** Removes the folder only if it is a real folder with nothing in it: a link could lead to an Orca. */
export async function removeIfEmptyFolder(folder: string): Promise<boolean> {
  try {
    if (!(await lstat(folder)).isDirectory() || (await readdir(folder)).length > 0) {
      return false
    }
    await rmdir(folder)
    return true
  } catch {
    return false
  }
}

export function scheduleFormerProgramFolderRemoval(input: FormerProgramFolderInput): void {
  const folder = formerProgramFolder(input)
  if (!folder) {
    return
  }
  for (const delay of ATTEMPT_DELAYS_MS) {
    setTimeout(() => void removeIfEmptyFolder(folder), delay).unref()
  }
}
