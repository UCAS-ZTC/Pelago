// Lightweight bounded pre/post workspace directory fingerprinter for honest `exec.shell` file-change auditing.
import { lstat, readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { PELAGO_DATA_DIR_NAMES } from '../../shared/app-lifecycle/pelago-data-places'
import type { PelagoExecShellWorkspaceChanges } from '../../shared/ztc-bots/pelago-governance-contract'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import {
  captureGitPorcelainSnapshot,
  diffGitPorcelainSnapshots,
  type GitPorcelainSnapshot,
  type WorkspaceFileStamp
} from './pelago-direct-workspace-git-fingerprint'

const SKIP_DIR_NAMES = new Set([
  '.git',
  'node_modules',
  '.pnpm-store',
  '.venv',
  '__pycache__',
  '.cache',
  ...PELAGO_DATA_DIR_NAMES,
  '.next',
  '.nuxt',
  'target'
])
const MAX_SCAN_ENTRIES = 6_000
const MAX_SCAN_DEPTH = 10
const MAX_SCAN_WALL_MS = 220
const LSTAT_BATCH_SIZE = 24
const MAX_REPORTED_PER_BUCKET = 40

function isSkippedDirName(name: string): boolean {
  return SKIP_DIR_NAMES.has(process.platform === 'win32' ? name.toLowerCase() : name)
}

export type WorkspaceFingerprintSnapshot = {
  rootAbs: string
  entries: Map<string, WorkspaceFileStamp>
  truncated: boolean
  gitPorcelain?: GitPorcelainSnapshot | null
}

/** Walks a workspace directory with bounded parallel lstat batches, symlink skip, and entry/depth/time caps. */
export async function captureWorkspaceFingerprint(
  rootAbs: string
): Promise<WorkspaceFingerprintSnapshot | null> {
  if (!rootAbs) {
    return null
  }
  const entries = new Map<string, WorkspaceFileStamp>()
  const startedAt = Date.now()
  const deadline = startedAt + MAX_SCAN_WALL_MS
  let truncated = false

  const walk = async (dirAbs: string, depth: number): Promise<void> => {
    if (truncated || depth > MAX_SCAN_DEPTH) {
      if (depth > MAX_SCAN_DEPTH) {
        truncated = true
      }
      return
    }
    if (Date.now() > deadline) {
      truncated = true
      return
    }
    let dirents
    try {
      dirents = await readdir(windowsFsPath(dirAbs), { withFileTypes: true })
    } catch {
      return
    }
    const subdirs: string[] = []
    const files: string[] = []
    for (const dirent of dirents) {
      if (dirent.isSymbolicLink()) {
        continue
      }
      const childAbs = join(dirAbs, dirent.name)
      if (dirent.isDirectory()) {
        if (!isSkippedDirName(dirent.name)) {
          subdirs.push(childAbs)
        }
      } else if (dirent.isFile()) {
        files.push(childAbs)
      }
    }

    for (let i = 0; i < files.length; i += LSTAT_BATCH_SIZE) {
      if (entries.size >= MAX_SCAN_ENTRIES || Date.now() > deadline) {
        truncated = true
        return
      }
      const remaining = MAX_SCAN_ENTRIES - entries.size
      const batch = files.slice(i, i + Math.min(LSTAT_BATCH_SIZE, remaining))
      const results = await Promise.all(
        batch.map(async (fileAbs) => {
          try {
            const st = await lstat(windowsFsPath(fileAbs), { bigint: true })
            if (!st.isFile()) {
              return null
            }
            const relPosix = relative(rootAbs, fileAbs).replaceAll('\\', '/')
            return relPosix && !relPosix.startsWith('..')
              ? { relPosix, stamp: { size: st.size, mtimeNs: st.mtimeNs, ctimeNs: st.ctimeNs } }
              : null
          } catch {
            return null
          }
        })
      )
      for (const hit of results) {
        if (hit) {
          entries.set(hit.relPosix, hit.stamp)
        }
      }
      if (i + batch.length < files.length && entries.size >= MAX_SCAN_ENTRIES) {
        truncated = true
        return
      }
    }

    for (const sub of subdirs) {
      if (truncated || entries.size >= MAX_SCAN_ENTRIES || Date.now() > deadline) {
        truncated = true
        return
      }
      await walk(sub, depth + 1)
    }
  }

  await walk(rootAbs, 0)
  const nearCap =
    truncated ||
    entries.size >= Math.floor(MAX_SCAN_ENTRIES * 0.65) ||
    Date.now() - startedAt >= Math.floor(MAX_SCAN_WALL_MS * 0.6)
  const gitPorcelain = nearCap ? await captureGitPorcelainSnapshot(rootAbs) : null
  return { rootAbs, entries, truncated, ...(gitPorcelain ? { gitPorcelain } : {}) }
}

/**
 * Computes bounded, scrubbed created/modified/deleted lists between pre- and post-shell snapshots.
 * When directory scanning hits a truncation cap in a Git repository, falls back to exact Git porcelain
 * diffing so medium/large Windows repos never lose created/modified/deleted file detection.
 */
export function diffWorkspaceFingerprints(
  before: WorkspaceFingerprintSnapshot,
  after: WorkspaceFingerprintSnapshot,
  secrets: readonly string[] = []
): PelagoExecShellWorkspaceChanges {
  if ((before.truncated || after.truncated) && before.gitPorcelain && after.gitPorcelain) {
    return diffGitPorcelainSnapshots(before.gitPorcelain, after.gitPorcelain, secrets)
  }
  const createdAll: string[] = []
  const modifiedAll: string[] = []
  const deletedAll: string[] = []
  const scanTruncated = before.truncated || after.truncated

  for (const [rel, afterStamp] of after.entries) {
    const beforeStamp = before.entries.get(rel)
    if (!beforeStamp) {
      // Only claim `created` if `before` completed a full scan (never fabricate from truncated cold scan).
      if (!before.truncated) {
        createdAll.push(scrubDirectToolText(rel, secrets).slice(0, 200))
      }
    } else if (
      beforeStamp.size !== afterStamp.size ||
      beforeStamp.mtimeNs !== afterStamp.mtimeNs ||
      beforeStamp.ctimeNs !== afterStamp.ctimeNs
    ) {
      modifiedAll.push(scrubDirectToolText(rel, secrets).slice(0, 200))
    }
  }
  if (!after.truncated) {
    for (const rel of before.entries.keys()) {
      if (!after.entries.has(rel)) {
        deletedAll.push(scrubDirectToolText(rel, secrets).slice(0, 200))
      }
    }
  }

  createdAll.sort()
  modifiedAll.sort()
  deletedAll.sort()
  const totalChanged = createdAll.length + modifiedAll.length + deletedAll.length
  const listTruncated =
    createdAll.length > MAX_REPORTED_PER_BUCKET ||
    modifiedAll.length > MAX_REPORTED_PER_BUCKET ||
    deletedAll.length > MAX_REPORTED_PER_BUCKET

  return {
    created: createdAll.slice(0, MAX_REPORTED_PER_BUCKET),
    modified: modifiedAll.slice(0, MAX_REPORTED_PER_BUCKET),
    deleted: deletedAll.slice(0, MAX_REPORTED_PER_BUCKET),
    totalChanged,
    ...(listTruncated ? { listTruncated: true } : {}),
    ...(scanTruncated ? { scanTruncated: true } : {})
  }
}
