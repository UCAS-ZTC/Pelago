// Safe working-directory validation (lexical + async realpath symlink containment) for pipeline shell gates.
import { realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, normalize, resolve, sep } from 'node:path'

const CONTROL_CHAR_RE = /\p{Cc}/u
const MIXED_UNC_OR_DEVICE_RE = /^(?:[/\\]{2}|\\\?\?\\)/
const WIN_DRIVE_RELATIVE_RE = /^[A-Za-z]:(?![\\/])/

function isNormalizedPathWithinRoot(rootPath: string, targetPath: string): boolean {
  const r = normalize(rootPath)
  const t = normalize(targetPath)
  const normRoot = process.platform === 'win32' ? r.toLowerCase() : r
  const normTarget = process.platform === 'win32' ? t.toLowerCase() : t
  if (normTarget === normRoot) {
    return true
  }
  const prefix = normRoot.endsWith(sep) ? normRoot : `${normRoot}${sep}`
  return normTarget.startsWith(prefix)
}

function parsePipelineCwdTarget(
  rawCwd?: string | null,
  fallbackDir?: string,
  allowedRoots?: readonly string[]
): { fallbackOnly: string } | { resolved: string; roots: string[] } {
  const base = resolve(fallbackDir || homedir())
  const candidate = rawCwd?.trim()
  if (!candidate) {
    return { fallbackOnly: base }
  }
  if (
    candidate.includes('\0') ||
    CONTROL_CHAR_RE.test(candidate) ||
    MIXED_UNC_OR_DEVICE_RE.test(candidate)
  ) {
    throw new Error('Shell gate cwd cannot contain NUL/control chars or UNC/device paths.')
  }
  if (process.platform === 'win32' && WIN_DRIVE_RELATIVE_RE.test(candidate)) {
    throw new Error('Shell gate cwd cannot use Windows drive-relative paths.')
  }
  const segments = candidate.replace(/\\/g, '/').split('/').filter(Boolean)
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!
    const isDrive = i === 0 && /^[A-Za-z]:$/.test(seg)
    if (seg.includes(':') && !isDrive) {
      throw new Error('Shell gate cwd cannot contain alternate data stream syntax.')
    }
  }
  return {
    resolved: isAbsolute(candidate) ? resolve(candidate) : resolve(base, candidate),
    roots: [base, ...(allowedRoots ?? [])].filter((r) => r.trim().length > 0)
  }
}

/** Validates shell gate cwd against NUL/control chars, UNC/device paths, Windows ADS, and root escapes. */
export function resolveSafePipelineCwd(
  rawCwd?: string | null,
  fallbackDir?: string,
  allowedRoots?: readonly string[]
): string {
  const target = parsePipelineCwdTarget(rawCwd, fallbackDir, allowedRoots)
  if ('fallbackOnly' in target) {
    return target.fallbackOnly
  }
  if (!target.roots.some((root) => isNormalizedPathWithinRoot(root, target.resolved))) {
    throw new Error('Shell gate cwd must remain within the active workspace or allowed bot roots.')
  }
  return target.resolved
}

/** Async shell gate cwd validator that also resolves symlinks via `node:fs/promises` `realpath`. */
export async function resolveSafePipelineCwdAsync(
  rawCwd?: string | null,
  fallbackDir?: string,
  allowedRoots?: readonly string[]
): Promise<string> {
  const target = parsePipelineCwdTarget(rawCwd, fallbackDir, allowedRoots)
  if ('fallbackOnly' in target) {
    return target.fallbackOnly
  }
  const realTarget = await realpath(target.resolved).catch(() => resolve(target.resolved))
  const realRoots = await Promise.all(
    target.roots.map((root) => realpath(root).catch(() => resolve(root)))
  )
  if (!realRoots.some((root) => isNormalizedPathWithinRoot(root, realTarget))) {
    throw new Error('Shell gate cwd must remain within the active workspace or allowed bot roots.')
  }
  return target.resolved
}
