// Overflow store base-dir owner/0o700 verification, atomic owner-only writes, and untrustedSourceLabel sidecar helpers (W1-02).
import { randomUUID } from 'node:crypto'
import { chmod, lstat, open, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { readDirectRegularTextFile } from './pelago-direct-file-io'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { PathSandboxError } from './pelago-direct-path-primitives'

export const OVERFLOW_META_SUFFIX = '.meta.json'
const FALLBACK_OVERFLOW_UNTRUSTED_LABEL = 'Untrusted external tool overflow content'

export function overflowMetaPathForTxt(txtPath: string): string {
  return `${txtPath.slice(0, -4)}${OVERFLOW_META_SUFFIX}`
}

export function sanitizeOverflowUntrustedLabel(
  rawLabel: string | undefined,
  vaultSecrets: readonly string[]
): string | undefined {
  if (!rawLabel?.trim()) {
    return undefined
  }
  const clean = scrubDirectToolText(rawLabel, vaultSecrets)
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 180)
  return clean || undefined
}

/**
 * Verifies that `baseDir` itself is a real directory (never a symlink) owned by the current user
 * on POSIX and restricted to `0o700` (no group/other access bits).
 */
export async function verifyOverflowBaseDirSafety(
  baseDir: string,
  enforceChmod: boolean
): Promise<void> {
  const fsBase = windowsFsPath(baseDir)
  const info = await lstat(fsBase)
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new PathSandboxError('Refusing unsafe overflow store base directory.')
  }
  if (process.platform !== 'win32' && typeof process.getuid === 'function') {
    const uid = process.getuid()
    if (info.uid !== uid) {
      throw new PathSandboxError('Refusing overflow store base directory owned by another user.')
    }
    if (enforceChmod && (info.mode & 0o077) !== 0) {
      await chmod(fsBase, 0o700)
    }
    const verified = await lstat(fsBase)
    if (verified.isSymbolicLink() || !verified.isDirectory() || verified.uid !== uid) {
      throw new PathSandboxError('Refusing unsafe overflow store base directory.')
    }
    if ((verified.mode & 0o077) !== 0) {
      throw new PathSandboxError('Refusing overly permissive overflow store base directory.')
    }
  }
}

/** Persists or clears the companion `.meta.json` sidecar holding `untrustedSourceLabel`. */
export async function syncOverflowUntrustedMeta(
  txtPath: string,
  untrustedSourceLabel: string | undefined,
  writeAtomic: (targetPath: string, content: string) => Promise<void>
): Promise<void> {
  const metaPath = overflowMetaPathForTxt(txtPath)
  if (!untrustedSourceLabel) {
    await rm(windowsFsPath(metaPath), { force: true }).catch(() => undefined)
    return
  }
  await writeAtomic(metaPath, JSON.stringify({ untrustedSourceLabel }))
}

/** Reads the companion `.meta.json` sidecar; fails closed if a sidecar exists but is unreadable/corrupt. */
export async function readOverflowUntrustedMeta(
  txtPath: string,
  displayPath: string
): Promise<string | undefined> {
  const metaPath = overflowMetaPathForTxt(txtPath)
  const fsMeta = windowsFsPath(metaPath)
  const info = await lstat(fsMeta).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (!info) {
    return undefined
  }
  if (info.isSymbolicLink() || !info.isFile()) {
    return FALLBACK_OVERFLOW_UNTRUSTED_LABEL
  }
  try {
    const raw = await readDirectRegularTextFile(fsMeta, `${displayPath}.meta`, 8 * 1024)
    const parsed: unknown = JSON.parse(raw)
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      typeof (parsed as Record<string, unknown>).untrustedSourceLabel === 'string'
    ) {
      const label = ((parsed as Record<string, unknown>).untrustedSourceLabel as string).trim()
      return label || FALLBACK_OVERFLOW_UNTRUSTED_LABEL
    }
    return FALLBACK_OVERFLOW_UNTRUSTED_LABEL
  } catch {
    return FALLBACK_OVERFLOW_UNTRUSTED_LABEL
  }
}

export function safeCompanionMetaForPrune(txtPath: string): string | null {
  if (!txtPath.endsWith('.txt')) {
    return null
  }
  const parent = dirname(txtPath)
  return join(parent, `${txtPath.slice(parent.length + 1, -4)}${OVERFLOW_META_SUFFIX}`)
}

export function countOverflowTextLines(text: string): number {
  if (!text) {
    return 0
  }
  let lines = 1
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      lines += 1
    }
  }
  return lines
}

export async function writeOwnerOnlyFileAtomic(targetPath: string, content: string): Promise<void> {
  const fsTarget = windowsFsPath(targetPath)
  const existing = await lstat(fsTarget).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (existing?.isSymbolicLink() || existing?.isDirectory()) {
    throw new PathSandboxError('Refusing to overwrite symlink or directory in overflow store.')
  }
  const tmpPath = join(dirname(fsTarget), `.overflow-${randomUUID().slice(0, 12)}.tmp`)
  const handle = await open(tmpPath, 'wx', 0o600)
  try {
    await handle.writeFile(content, 'utf8')
    await handle.chmod(0o600).catch(() => undefined)
  } catch (err) {
    await handle.close().catch(() => undefined)
    await rm(tmpPath, { force: true }).catch(() => undefined)
    throw err
  }
  await handle.close()
  try {
    await rename(tmpPath, fsTarget)
    await chmod(fsTarget, 0o600).catch(() => undefined)
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => undefined)
    throw err
  }
}
