// Low-level ZIP central-directory, symlink-containment, and Python shadowing/env checks.
import { closeSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync } from 'node:fs'
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path'
import { isDescendantOrEqual, isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import { openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'
import {
  findEndOfCentralDirectory,
  normalizeZipEntryName,
  PELAGO_OOXML_MAX_COMPRESSED_BYTES,
  PELAGO_OOXML_MAX_ENTRIES,
  validateOoxmlEntriesBudget
} from '../pelago-grounding/pelago-ooxml-zip-limits'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  READONLY_PYTHON_MODULE_SHADOW_RE,
  READONLY_PYTHON_STARTUP_SHADOW_RE
} from './pelago-direct-python-allowlist'

const UNCONTROLLED_PYTHON_ENV_KEYS = ['PYTHONPATH', 'PYTHONSTARTUP', 'PYTHONHOME', 'PYTHONINSPECT']
const CD_SIG = 0x02014b50
const LH_SIG = 0x04034b50

export function hasUncontrolledPythonEnv(env: Readonly<Record<string, string | undefined>>): boolean {
  for (const [k, v] of Object.entries(env)) {
    if (UNCONTROLLED_PYTHON_ENV_KEYS.includes(k.toUpperCase()) && typeof v === 'string' && v.trim() !== '') {
      return true
    }
  }
  return false
}

/** Strips Python import-hijacking environment variables before running a vetted read-only Python command. */
export function stripUntrustedPythonEnv(env: Record<string, string>): void {
  for (const key of Object.keys(env)) {
    const upper = key.toUpperCase()
    if (UNCONTROLLED_PYTHON_ENV_KEYS.includes(upper) || upper === 'PYTHONUSERBASE') {
      delete env[key]
    }
  }
}

export function isWindowsPythonBatShim(binary: string, env: Readonly<Record<string, string | undefined>>): boolean {
  const pathVal = Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] ?? ''
  if (!pathVal) { return false }
  const exts = ['.exe', '.com', '.bat', '.cmd']
  for (const dir of pathVal.split(delimiter).filter(Boolean)) {
    for (const ext of exts) {
      try {
        if (lstatSync(join(dir, `${binary}${ext}`)).isFile()) {
          return ext === '.bat' || ext === '.cmd'
        }
      } catch {
        // Not present in this PATH entry.
      }
    }
  }
  return false
}

export function isShadowedPythonFolder(
  folder: string,
  hasImport: boolean,
  extraShadowNames?: readonly string[]
): boolean {
  const re = hasImport ? READONLY_PYTHON_MODULE_SHADOW_RE : READONLY_PYTHON_STARTUP_SHADOW_RE
  if (extraShadowNames?.some((n) => re.test(n))) { return true }
  try {
    return readdirSync(folder).some((name) => re.test(name))
  } catch {
    return true
  }
}

/** Walks every existing segment from `rootDir` to `targetPath` checking symlinks/junctions and realpath containment. */
export function isSymlinkFreeInsideRootSync(
  rootDir: string,
  targetPath: string
): { ok: boolean; stat: ReturnType<typeof lstatSync> | null } {
  try {
    const absRoot = resolve(windowsFsPath(rootDir))
    const realRoot = realpathSync(absRoot)
    const absTarget = resolve(windowsFsPath(targetPath))
    let rel = relative(absRoot, absTarget)
    if (rel.startsWith('..') || isAbsolute(rel)) { rel = relative(realRoot, absTarget) }
    if (rel.startsWith('..') || isAbsolute(rel)) { return { ok: false, stat: null } }
    let cur = realRoot
    const segs = rel && rel !== '.' ? rel.split(/[\\/]+/).filter(Boolean) : []
    let lastStat: ReturnType<typeof lstatSync> | null = null
    for (let i = 0; i < segs.length; i += 1) {
      cur = join(cur, segs[i]!)
      try {
        const st = lstatSync(windowsFsPath(cur))
        if (st.isSymbolicLink()) { return { ok: false, stat: null } }
        lastStat = st
      } catch (err) {
        return isENOENT(err) && i === segs.length - 1 ? { ok: true, stat: null } : { ok: false, stat: null }
      }
    }
    const realTarget = realpathSync(windowsFsPath(cur))
    if (!isDescendantOrEqual(realTarget, realRoot)) { return { ok: false, stat: null } }
    return { ok: true, stat: lastStat ?? lstatSync(windowsFsPath(realTarget)) }
  } catch {
    return { ok: false, stat: null }
  }
}

/** Validates a ZIP archive's central directory without full decompression (catches zip bombs & traversal). */
export function isSafeZipArchiveSync(filePath: string, sizeBytes: number, usesXml: boolean): boolean {
  if (sizeBytes < 22 || sizeBytes > PELAGO_OOXML_MAX_COMPRESSED_BYTES) { return false }
  const fd = openSync(windowsFsPath(filePath), 'r')
  try {
    const head = Buffer.alloc(4)
    if (readSync(fd, head, 0, 4, 0) !== 4 || head.readUInt32LE(0) !== LH_SIG) { return false }
    const tailLen = Math.min(sizeBytes, 65_557)
    const tailBuf = Buffer.alloc(tailLen)
    if (readSync(fd, tailBuf, 0, tailLen, sizeBytes - tailLen) !== tailLen) { return false }
    const eocdRel = findEndOfCentralDirectory(tailBuf)
    if (eocdRel < 0) { return false }
    const eocdAbs = sizeBytes - tailLen + eocdRel
    const diskNo = tailBuf.readUInt16LE(eocdRel + 4)
    const cdDiskNo = tailBuf.readUInt16LE(eocdRel + 6)
    const totalEntries = tailBuf.readUInt16LE(eocdRel + 10)
    const cdSize = tailBuf.readUInt32LE(eocdRel + 12)
    const cdOffset = tailBuf.readUInt32LE(eocdRel + 16)
    if (
      diskNo !== 0 || cdDiskNo !== 0 || totalEntries === 0 || totalEntries === 0xffff ||
      totalEntries > PELAGO_OOXML_MAX_ENTRIES || cdSize === 0xffffffff || cdOffset === 0xffffffff ||
      cdOffset + cdSize > eocdAbs || cdSize > 16 * 1024 * 1024
    ) {
      return false
    }
    const cdBuf = Buffer.alloc(cdSize)
    if (readSync(fd, cdBuf, 0, cdSize, cdOffset) !== cdSize) { return false }
    const entries: { name: string; compressedSize: number; uncompressedSize: number }[] = []
    let cursor = 0
    for (let i = 0; i < totalEntries; i += 1) {
      if (cursor + 46 > cdSize || cdBuf.readUInt32LE(cursor) !== CD_SIG) { return false }
      const flags = cdBuf.readUInt16LE(cursor + 8)
      const comp = cdBuf.readUInt32LE(cursor + 20)
      const uncomp = cdBuf.readUInt32LE(cursor + 24)
      const nameLen = cdBuf.readUInt16LE(cursor + 28)
      const extraLen = cdBuf.readUInt16LE(cursor + 30)
      const commentLen = cdBuf.readUInt16LE(cursor + 32)
      const nextCursor = cursor + 46 + nameLen + extraLen + commentLen
      if (nextCursor > cdSize || (flags & 0x01) !== 0 || comp === 0xffffffff || uncomp === 0xffffffff) {
        return false
      }
      const rawName = cdBuf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8')
      cursor = nextCursor
      if (rawName.endsWith('/') || rawName.endsWith('\\')) { continue }
      entries.push({ name: normalizeZipEntryName(rawName), compressedSize: comp, uncompressedSize: uncomp })
    }
    if (!validateOoxmlEntriesBudget(entries)) { return false }
  } catch {
    return false
  } finally {
    closeSync(fd)
  }
  if (usesXml && sizeBytes <= 8 * 1024 * 1024) {
    try {
      const archive = openOoxmlZipArchive(readFileSync(windowsFsPath(filePath)), filePath)
      for (const entry of archive.listEntries()) {
        if (/\.(?:xml|rels)$/i.test(entry)) { archive.readXmlEntry(entry) }
      }
    } catch {
      return false
    }
  }
  return true
}
