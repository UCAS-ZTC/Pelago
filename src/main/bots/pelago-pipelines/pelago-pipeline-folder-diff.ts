// Symlink-safe directory scanning, SHA-256 baseline diffing, and unified diff preview for non-Git folder snapshots.
import { createHash } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import type { PelagoCodeDeliveryFileStat } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import { MAX_CODE_DELIVERY_FILES } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { hasSensitiveExternalRelativePath } from '../../pelago-direct/pelago-direct-readonly-allowlist'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  buildFolderSnapshotDeliverySummary,
  buildUnifiedTextHunk,
  MAX_DIFF_PREVIEW_CHARS
} from './pelago-pipeline-folder-diff-render'

export { buildFolderSnapshotDeliverySummary, buildUnifiedTextHunk }

export const MAX_SNAPSHOT_FILES = 2_000
export const MAX_SNAPSHOT_TOTAL_BYTES = 100 * 1024 * 1024
export const MAX_SINGLE_FILE_BYTES = 16 * 1024 * 1024
const MAX_DIFF_FILE_BYTES = 128 * 1024

export const SNAPSHOT_IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  'target',
  'dist',
  'build',
  'out',
  '__pycache__',
  '.next',
  '.nuxt',
  '.cache',
  '.turbo',
  '.pytest_cache',
  '.mypy_cache'
])

export type FolderSnapshotFileEntry = {
  sha256: string
  size: number
  mtimeMs: number
}

export type FolderSnapshotChangeEntry = {
  path: string
  status: 'added' | 'modified' | 'deleted'
  addedLines: number
  removedLines: number
  baselineSha256: string | null
  sandboxSha256: string | null
  diffHunk?: string
}

export type FolderSnapshotDiffResult = {
  changedFileCount: number
  addedLines: number
  removedLines: number
  files: PelagoCodeDeliveryFileStat[]
  changes: FolderSnapshotChangeEntry[]
  changedFilesSummary: string
  diffPreview: string
}

export function isInsideRealRoot(rootReal: string, candidate: string): boolean {
  const normRoot = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal
  const normCand = process.platform === 'win32' ? candidate.toLowerCase() : candidate
  if (normCand === normRoot) {
    return true
  }
  const prefix = normRoot.endsWith(sep) ? normRoot : `${normRoot}${sep}`
  return normCand.startsWith(prefix)
}

export async function readBoundedRegularFile(
  absPath: string,
  maxBytes: number,
  confinedRootReal?: string
): Promise<{ buf: Buffer; size: number; mtimeMs: number } | null> {
  const st = await lstat(windowsFsPath(absPath), { bigint: true }).catch(() => null)
  if (!st || st.isSymbolicLink() || !st.isFile() || Number(st.size) > maxBytes) {
    return null
  }
  let flags = fsConstants.O_RDONLY
  if (typeof fsConstants.O_NOFOLLOW === 'number') {
    flags |= fsConstants.O_NOFOLLOW
  }
  const fh = await open(windowsFsPath(absPath), flags)
  try {
    const fdStat = await fh.stat({ bigint: true })
    if (!fdStat.isFile() || Number(fdStat.size) > maxBytes) {
      return null
    }
    if (process.platform === 'win32') {
      if (fdStat.dev !== st.dev || fdStat.ino !== st.ino) {
        return null
      }
      if (confinedRootReal) {
        const postReal = resolve(await realpath(windowsFsPath(absPath)).catch(() => ''))
        if (!postReal || !isInsideRealRoot(confinedRootReal, postReal)) {
          return null
        }
      }
    }
    const byteSize = Number(fdStat.size)
    const buf = Buffer.allocUnsafe(byteSize)
    let offset = 0
    while (offset < byteSize) {
      const { bytesRead } = await fh.read(buf, offset, byteSize - offset, offset)
      if (bytesRead <= 0) {
        break
      }
      offset += bytesRead
    }
    return { buf: buf.subarray(0, offset), size: offset, mtimeMs: Number(fdStat.mtimeMs) }
  } finally {
    await fh.close().catch(() => undefined)
  }
}

export async function hashRegularFile(
  absPath: string,
  maxBytes = MAX_SINGLE_FILE_BYTES,
  confinedRootReal?: string
): Promise<FolderSnapshotFileEntry | null> {
  const data = await readBoundedRegularFile(absPath, maxBytes, confinedRootReal)
  if (!data) {
    return null
  }
  const sha256 = createHash('sha256').update(data.buf).digest('hex')
  return { sha256, size: data.size, mtimeMs: data.mtimeMs }
}

/** Walks a directory strictly skipping symlinks and build/dependency caches, enforcing count & byte caps. */
export async function scanRegularDirectoryFiles(
  rootDir: string,
  options?: { enforceCaps?: boolean }
): Promise<{
  files: Record<string, FolderSnapshotFileEntry>
  fileCount: number
  totalBytes: number
  skippedSymlinks: number
}> {
  const enforceCaps = options?.enforceCaps !== false
  const rootReal = resolve(await realpath(windowsFsPath(rootDir)))
  const files: Record<string, FolderSnapshotFileEntry> = {}
  let fileCount = 0
  let totalBytes = 0
  let skippedSymlinks = 0

  const walk = async (absDir: string, relPrefix: string): Promise<void> => {
    const entries = await readdir(windowsFsPath(absDir), { withFileTypes: true })
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
      const absPath = join(absDir, entry.name)
      const st = await lstat(windowsFsPath(absPath)).catch(() => null)
      if (!st || st.isSymbolicLink()) {
        if (st?.isSymbolicLink()) {
          skippedSymlinks += 1
        }
        continue
      }
      if (st.isDirectory()) {
        if (SNAPSHOT_IGNORED_DIRS.has(entry.name)) {
          continue
        }
        const realSub = resolve(await realpath(windowsFsPath(absPath)))
        if (!isInsideRealRoot(rootReal, realSub)) {
          continue
        }
        await walk(absPath, relPath)
        continue
      }
      if (!st.isFile()) {
        continue
      }
      if (enforceCaps) {
        if (fileCount + 1 > MAX_SNAPSHOT_FILES) {
          throw new Error(
            `Non-Git folder snapshot exceeded the ${MAX_SNAPSHOT_FILES}-file safety limit. Initialize Git or target a smaller folder.`
          )
        }
        if (st.size > MAX_SINGLE_FILE_BYTES) {
          continue
        }
        if (totalBytes + st.size > MAX_SNAPSHOT_TOTAL_BYTES) {
          throw new Error(
            `Non-Git folder snapshot exceeded the ${Math.round(MAX_SNAPSHOT_TOTAL_BYTES / (1024 * 1024))} MiB safety limit. Initialize Git or target a smaller folder.`
          )
        }
      }
      const hashed = await hashRegularFile(absPath)
      if (!hashed) {
        continue
      }
      files[relPath] = hashed
      fileCount += 1
      totalBytes += hashed.size
    }
  }

  await walk(rootReal, '')
  return { files, fileCount, totalBytes, skippedSymlinks }
}

async function readUtf8TextForDiff(absPath: string): Promise<string | null> {
  const data = await readBoundedRegularFile(absPath, MAX_DIFF_FILE_BYTES)
  if (!data || data.buf.includes(0)) {
    return null
  }
  return data.buf.toString('utf8')
}

/** Computes added/modified/deleted files and scrubbed unified diff between immutable baseline and sandbox. */
export async function computeFolderSnapshotDiff(args: {
  baselineDir: string
  sandboxDir: string
  baselineFiles: Record<string, FolderSnapshotFileEntry>
  vaultSecrets: readonly string[]
}): Promise<FolderSnapshotDiffResult> {
  const current = await scanRegularDirectoryFiles(args.sandboxDir, { enforceCaps: false })
  const allPaths = [...new Set([...Object.keys(args.baselineFiles), ...Object.keys(current.files)])].sort()
  const changes: FolderSnapshotChangeEntry[] = []
  const hunks: string[] = []
  let totalAdded = 0
  let totalRemoved = 0
  let previewChars = 0

  for (const relPath of allPaths) {
    const base = args.baselineFiles[relPath] ?? null
    const now = current.files[relPath] ?? null
    if (base && now && base.sha256 === now.sha256) {
      continue
    }
    const status: 'added' | 'modified' | 'deleted' = !base ? 'added' : !now ? 'deleted' : 'modified'
    const isSensitive = hasSensitiveExternalRelativePath(relPath)
    let addedLines = 0
    let removedLines = 0
    let diffHunk: string | undefined

    if (!isSensitive) {
      const beforeText = base ? await readUtf8TextForDiff(join(args.baselineDir, relPath)) : null
      const afterText = now ? await readUtf8TextForDiff(join(args.sandboxDir, relPath)) : null
      if (
        (status === 'added' && afterText !== null) ||
        (status === 'deleted' && beforeText !== null) ||
        (status === 'modified' && beforeText !== null && afterText !== null)
      ) {
        const res = buildUnifiedTextHunk(relPath, beforeText, afterText)
        addedLines = res.addedLines
        removedLines = res.removedLines
        diffHunk = scrubDirectToolText(res.hunk, args.vaultSecrets)
      }
    } else {
      diffHunk = `--- ${relPath}\n[diff omitted for sensitive path]`
    }

    totalAdded += addedLines
    totalRemoved += removedLines
    changes.push({
      path: relPath,
      status,
      addedLines,
      removedLines,
      baselineSha256: base?.sha256 ?? null,
      sandboxSha256: now?.sha256 ?? null,
      ...(diffHunk ? { diffHunk } : {})
    })
    if (diffHunk && previewChars < MAX_DIFF_PREVIEW_CHARS) {
      hunks.push(diffHunk)
      previewChars += diffHunk.length + 2
    }
  }

  const files: PelagoCodeDeliveryFileStat[] = changes.slice(0, MAX_CODE_DELIVERY_FILES).map((c) => ({
    path: c.path,
    status: c.status,
    addedLines: c.addedLines,
    removedLines: c.removedLines
  }))
  const rawPreview = hunks.join('\n\n')
  const diffPreview =
    rawPreview.length > MAX_DIFF_PREVIEW_CHARS
      ? `${rawPreview.slice(0, MAX_DIFF_PREVIEW_CHARS)}\n...(diff truncated)`
      : rawPreview || '(no file changes in folder snapshot)'
  const changedFilesSummary =
    files.length > 0
      ? files.map((f) => `${f.status}: ${f.path} (+${f.addedLines ?? 0}/-${f.removedLines ?? 0})`).join('\n')
      : '(no changed files detected)'
  return {
    changedFileCount: changes.length,
    addedLines: totalAdded,
    removedLines: totalRemoved,
    files,
    changes,
    changedFilesSummary,
    diffPreview
  }
}
