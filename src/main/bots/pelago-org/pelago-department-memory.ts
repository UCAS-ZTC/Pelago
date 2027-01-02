// Per-department shared MEMORY.md store under ~/.pelago/bots/_departments/<deptId>/MEMORY.md.
import { rm, rmdir } from 'node:fs/promises'
import { join, posix, resolve, sep } from 'node:path'
import { getDiskBaselineSignature } from '../../../shared/file-write/disk-baseline-signature'
import { isValidPelagoDepartmentId } from '../../../shared/ztc-bots/pelago-department-schema'
import { writeLocalTextFileWithDiskPrecondition } from '../../filesystem/local-file-io/local-disk-write-precondition'
import { botsRootFolder, localBotHomeFilesystem, type BotHomeFilesystem } from '../bot-home'

export const PELAGO_DEPARTMENTS_FOLDER = '_departments'
export const PELAGO_DEPARTMENT_MEMORY_FILE = 'MEMORY.md'

function isPosixAbsolute(value: string): boolean {
  return value.startsWith('/') && !value.startsWith('//')
}

function resolveDepartmentFolder(deptId: string, botsRoot: string = botsRootFolder()): string {
  const trimmed = deptId.trim()
  if (!isValidPelagoDepartmentId(trimmed)) {
    throw new Error(`Invalid department id: ${deptId}`)
  }
  if (isPosixAbsolute(botsRoot)) {
    const base = posix.normalize(posix.join(botsRoot, PELAGO_DEPARTMENTS_FOLDER))
    const folder = posix.normalize(posix.join(base, trimmed))
    if (!folder.startsWith(`${base}/`) || folder === base) {
      throw new Error(`Invalid department path: ${deptId}`)
    }
    return folder
  }
  const base = resolve(join(botsRoot, PELAGO_DEPARTMENTS_FOLDER))
  const folder = resolve(join(base, trimmed))
  if (!folder.startsWith(`${base}${sep}`) || folder === base) {
    throw new Error(`Invalid department path: ${deptId}`)
  }
  return folder
}

export function pelagoDepartmentMemoryPath(deptId: string, botsRoot?: string): string {
  const folder = resolveDepartmentFolder(deptId, botsRoot)
  return isPosixAbsolute(folder)
    ? posix.join(folder, PELAGO_DEPARTMENT_MEMORY_FILE)
    : join(folder, PELAGO_DEPARTMENT_MEMORY_FILE)
}

const departmentMemoryLocks = new Map<string, Promise<unknown>>()

/** Serializes read-modify-write operations on `_departments/<deptId>/MEMORY.md` across RPC and native tool callers. */
export function withPelagoDepartmentMemoryLock<T>(
  deptId: string,
  fn: () => Promise<T>
): Promise<T> {
  const prev = departmentMemoryLocks.get(deptId) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(fn)
  departmentMemoryLocks.set(deptId, next)
  return next.finally(() => {
    if (departmentMemoryLocks.get(deptId) === next) {
      departmentMemoryLocks.delete(deptId)
    }
  })
}

export async function readPelagoDepartmentMemory(
  deptId: string,
  fs: Pick<BotHomeFilesystem, 'readText'> = localBotHomeFilesystem,
  botsRoot?: string
): Promise<string> {
  return (await fs.readText(pelagoDepartmentMemoryPath(deptId, botsRoot))) ?? ''
}

export async function writePelagoDepartmentMemory(
  deptId: string,
  text: string,
  fs: Pick<BotHomeFilesystem, 'makeDirectory' | 'writeText'> = localBotHomeFilesystem,
  botsRoot?: string
): Promise<string> {
  const folder = resolveDepartmentFolder(deptId, botsRoot)
  await fs.makeDirectory(folder)
  const normalized = text.replace(/\r\n/g, '\n')
  const filePath = isPosixAbsolute(folder)
    ? posix.join(folder, PELAGO_DEPARTMENT_MEMORY_FILE)
    : join(folder, PELAGO_DEPARTMENT_MEMORY_FILE)
  await fs.writeText(filePath, normalized)
  return normalized
}

export type WritePelagoDepartmentMemoryResult =
  | { ok: true; text: string; signature: string }
  | { ok: false; conflict: true; text: string; signature: string }

export async function writePelagoDepartmentMemoryChecked(
  deptId: string,
  text: string,
  expectedSignature?: string,
  fs: Pick<BotHomeFilesystem, 'readText' | 'makeDirectory' | 'writeText'> &
    Partial<Pick<BotHomeFilesystem, 'replaceText'>> = localBotHomeFilesystem,
  botsRoot?: string
): Promise<WritePelagoDepartmentMemoryResult> {
  const folder = resolveDepartmentFolder(deptId, botsRoot)
  const filePath = isPosixAbsolute(folder)
    ? posix.join(folder, PELAGO_DEPARTMENT_MEMORY_FILE)
    : join(folder, PELAGO_DEPARTMENT_MEMORY_FILE)
  const rawCurrent = await fs.readText(filePath)
  const currentText = rawCurrent ?? ''
  const currentSignature = getDiskBaselineSignature(currentText)
  if (expectedSignature !== undefined && expectedSignature !== currentSignature) {
    return { ok: false, conflict: true, text: currentText, signature: currentSignature }
  }
  await fs.makeDirectory(folder)
  const normalized = text.replace(/\r\n/g, '\n')
  if (expectedSignature !== undefined) {
    if (rawCurrent === null) {
      const created = await fs.writeText(filePath, normalized, { exclusive: true })
      if (!created) {
        const latest = (await fs.readText(filePath)) ?? ''
        return {
          ok: false,
          conflict: true,
          text: latest,
          signature: getDiskBaselineSignature(latest)
        }
      }
      return { ok: true, text: normalized, signature: getDiskBaselineSignature(normalized) }
    }
    if (fs === localBotHomeFilesystem) {
      const writeRes = await writeLocalTextFileWithDiskPrecondition(filePath, normalized, {
        expectedSignature
      })
      if (!writeRes.ok) {
        const latest = (await fs.readText(filePath)) ?? ''
        return {
          ok: false,
          conflict: true,
          text: latest,
          signature: getDiskBaselineSignature(latest)
        }
      }
      return { ok: true, text: normalized, signature: getDiskBaselineSignature(normalized) }
    }
    if (fs.replaceText) {
      const replaced = await fs.replaceText(filePath, rawCurrent, normalized)
      if (!replaced) {
        const latest = (await fs.readText(filePath)) ?? ''
        return {
          ok: false,
          conflict: true,
          text: latest,
          signature: getDiskBaselineSignature(latest)
        }
      }
      return { ok: true, text: normalized, signature: getDiskBaselineSignature(normalized) }
    }
  }
  await fs.writeText(filePath, normalized)
  return { ok: true, text: normalized, signature: getDiskBaselineSignature(normalized) }
}

/** Removes `_departments/<deptId>/MEMORY.md` (and empty parent dir) so a recreated slug never inherits stale memory. */
export async function deletePelagoDepartmentMemory(
  deptId: string,
  botsRoot?: string
): Promise<void> {
  const folder = resolveDepartmentFolder(deptId, botsRoot)
  const filePath = isPosixAbsolute(folder)
    ? posix.join(folder, PELAGO_DEPARTMENT_MEMORY_FILE)
    : join(folder, PELAGO_DEPARTMENT_MEMORY_FILE)
  await rm(filePath, { force: true })
  await rmdir(folder).catch(() => {})
}
