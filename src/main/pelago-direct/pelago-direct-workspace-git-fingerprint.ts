// Fast Git porcelain fallback for `exec.shell` workspace change detection on medium/large Git repositories.
import { execFile } from 'node:child_process'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { PelagoExecShellWorkspaceChanges } from '../../shared/ztc-bots/pelago-governance-contract'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

const execFileAsync = promisify(execFile)
const LSTAT_BATCH_SIZE = 24
const MAX_REPORTED_PER_BUCKET = 40
const GIT_PORCELAIN_TIMEOUT_MS = 900
const GIT_PORCELAIN_MAX_BYTES = 2 * 1024 * 1024
const GIT_PORCELAIN_MAX_ENTRIES = 4_000

export type WorkspaceFileStamp = {
  size: bigint
  mtimeNs: bigint
  ctimeNs: bigint
}

export type GitPorcelainEntry = {
  xy: string
  stamp: WorkspaceFileStamp | null
  renamedFrom?: string
}

export type GitPorcelainSnapshot = {
  entries: Map<string, GitPorcelainEntry>
  headOid: string | null
  truncated: boolean
}

function stripGitSubdirPrefix(repoRel: string, prefix: string): string | null {
  const norm = repoRel.replaceAll('\\', '/')
  if (!norm || norm.startsWith('..') || norm.startsWith('/')) {
    return null
  }
  if (!prefix) {
    return norm
  }
  if (!norm.startsWith(prefix)) {
    return null
  }
  const stripped = norm.slice(prefix.length)
  return stripped && !stripped.startsWith('..') && !stripped.startsWith('/') ? stripped : null
}

/** Captures NUL-delimited `git status --porcelain=v1 -z --untracked-files=all -- .` plus lstat stamps on dirty files. */
export async function captureGitPorcelainSnapshot(
  rootAbs: string
): Promise<GitPorcelainSnapshot | null> {
  const gitOpts = {
    cwd: rootAbs,
    timeout: GIT_PORCELAIN_TIMEOUT_MS,
    maxBuffer: GIT_PORCELAIN_MAX_BYTES,
    windowsHide: true,
    encoding: 'utf8' as const
  }
  try {
    const [{ stdout: revOut }, headOid, { stdout }] = await Promise.all([
      execFileAsync('git', ['rev-parse', '--show-toplevel', '--show-prefix'], gitOpts),
      execFileAsync('git', ['rev-parse', '--verify', 'HEAD'], gitOpts)
        .then((r) => r.stdout.trim() || null)
        .catch(() => null),
      execFileAsync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.'], gitOpts)
    ])
    const revLines = revOut.replace(/\r\n?/g, '\n').split('\n')
    const topLevel = revLines[0]?.trim() || rootAbs
    const rawPrefix = (revLines[1] ?? '').trim().replaceAll('\\', '/').replace(/^\/+/, '')
    const prefix = rawPrefix ? (rawPrefix.endsWith('/') ? rawPrefix : `${rawPrefix}/`) : ''

    const rawParts = stdout.split('\0')
    const parsed: { rel: string; repoRel: string; xy: string; renamedFrom?: string }[] = []
    let truncated = false
    for (let i = 0; i < rawParts.length; i += 1) {
      const part = rawParts[i]
      if (!part || part.length < 4) {
        continue
      }
      if (parsed.length >= GIT_PORCELAIN_MAX_ENTRIES) {
        truncated = true
        break
      }
      const xy = part.slice(0, 2)
      const repoRel = part.slice(3).replaceAll('\\', '/')
      let renamedFrom: string | undefined
      if (xy.includes('R') || xy.includes('C')) {
        const rawOld = rawParts[i + 1] ?? ''
        i += 1
        if (xy.includes('R') && rawOld) {
          renamedFrom = stripGitSubdirPrefix(rawOld, prefix) ?? undefined
        }
      }
      const localRel = stripGitSubdirPrefix(repoRel, prefix)
      if (localRel) {
        parsed.push({ rel: localRel, repoRel, xy, ...(renamedFrom ? { renamedFrom } : {}) })
      }
    }
    const entries = new Map<string, GitPorcelainEntry>()
    for (let i = 0; i < parsed.length; i += LSTAT_BATCH_SIZE) {
      const batch = parsed.slice(i, i + LSTAT_BATCH_SIZE)
      const hits = await Promise.all(
        batch.map(async (item) => {
          try {
            const st = await lstat(windowsFsPath(join(topLevel, item.repoRel)), { bigint: true })
            const stamp: WorkspaceFileStamp | null = st.isFile()
              ? { size: st.size, mtimeNs: st.mtimeNs, ctimeNs: st.ctimeNs }
              : null
            return { ...item, stamp }
          } catch {
            return { ...item, stamp: null }
          }
        })
      )
      for (const h of hits) {
        entries.set(h.rel, {
          xy: h.xy,
          stamp: h.stamp,
          ...(h.renamedFrom ? { renamedFrom: h.renamedFrom } : {})
        })
      }
    }
    return { entries, headOid, truncated }
  } catch {
    return null
  }
}

function stampsDiffer(a: WorkspaceFileStamp | null, b: WorkspaceFileStamp | null): boolean {
  if (!a || !b) {
    return a !== b
  }
  return a.size !== b.size || a.mtimeNs !== b.mtimeNs || a.ctimeNs !== b.ctimeNs
}

export function diffGitPorcelainSnapshots(
  before: GitPorcelainSnapshot,
  after: GitPorcelainSnapshot,
  secrets: readonly string[]
): PelagoExecShellWorkspaceChanges {
  const createdAll: string[] = []
  const modifiedAll: string[] = []
  const deletedSet = new Set<string>()
  const headChanged = before.headOid !== after.headOid
  for (const [rel, afterEntry] of after.entries) {
    const beforeEntry = before.entries.get(rel)
    const safeRel = scrubDirectToolText(rel, secrets).slice(0, 200)
    const isDeletedNow = afterEntry.xy.includes('D') || afterEntry.stamp === null
    if (
      afterEntry.renamedFrom &&
      afterEntry.renamedFrom !== beforeEntry?.renamedFrom &&
      !after.entries.has(afterEntry.renamedFrom)
    ) {
      deletedSet.add(scrubDirectToolText(afterEntry.renamedFrom, secrets).slice(0, 200))
    }
    if (!beforeEntry) {
      if (isDeletedNow) {
        deletedSet.add(safeRel)
      } else if (afterEntry.xy === '??' || afterEntry.xy.startsWith('A') || afterEntry.xy.includes('R')) {
        createdAll.push(safeRel)
      } else {
        modifiedAll.push(safeRel)
      }
      continue
    }
    const wasDeleted = beforeEntry.xy.includes('D') || beforeEntry.stamp === null
    if (!wasDeleted && isDeletedNow) {
      deletedSet.add(safeRel)
    } else if (wasDeleted && !isDeletedNow) {
      createdAll.push(safeRel)
    } else if (beforeEntry.xy !== afterEntry.xy || stampsDiffer(beforeEntry.stamp, afterEntry.stamp)) {
      modifiedAll.push(safeRel)
    }
  }
  for (const [rel, beforeEntry] of before.entries) {
    if (after.entries.has(rel)) {
      continue
    }
    // When HEAD advanced (e.g., `git add && git commit`), previously untracked/staged files that
    // vanished from porcelain are now cleanly committed rather than deleted.
    if (headChanged) {
      continue
    }
    const safeRel = scrubDirectToolText(rel, secrets).slice(0, 200)
    if (beforeEntry.xy === '??' || beforeEntry.xy.startsWith('A')) {
      deletedSet.add(safeRel)
    } else {
      modifiedAll.push(safeRel)
    }
  }
  const deletedAll = [...deletedSet]
  createdAll.sort()
  modifiedAll.sort()
  deletedAll.sort()
  const totalChanged = createdAll.length + modifiedAll.length + deletedAll.length
  const listTruncated =
    createdAll.length > MAX_REPORTED_PER_BUCKET ||
    modifiedAll.length > MAX_REPORTED_PER_BUCKET ||
    deletedAll.length > MAX_REPORTED_PER_BUCKET
  const scanTruncated = before.truncated || after.truncated
  return {
    created: createdAll.slice(0, MAX_REPORTED_PER_BUCKET),
    modified: modifiedAll.slice(0, MAX_REPORTED_PER_BUCKET),
    deleted: deletedAll.slice(0, MAX_REPORTED_PER_BUCKET),
    totalChanged,
    ...(listTruncated ? { listTruncated: true } : {}),
    ...(scanTruncated ? { scanTruncated: true } : {})
  }
}
