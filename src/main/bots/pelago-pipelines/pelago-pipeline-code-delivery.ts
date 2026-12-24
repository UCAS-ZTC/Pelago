// Server-verified code delivery stats & bounded git/untracked diff collection for SOP Pipelines.
import { constants as fsConstants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import type { PelagoCodeDeliverySummary } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { assertNoSymlinkBetween } from '../../pelago-direct/pelago-direct-path-primitives'
import { hasSensitiveExternalRelativePath } from '../../pelago-direct/pelago-direct-readonly-allowlist'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { runGitSafe } from '../pelago-org/pelago-code-delivery-git'
import { collectWorktreeCodeDeliverySummary } from '../pelago-org/pelago-code-delivery-summary'
import { collectFolderSnapshotCodeDelivery } from './pelago-pipeline-folder-binding'
import type { PelagoPipelineWorkspaceContext } from './pelago-pipeline-workspace-binding'

const MAX_PIPELINE_DIFF_PREVIEW_CHARS = 6_000
const MAX_UNTRACKED_FILE_BYTES = 16 * 1024

export type PelagoPipelineCodeDeliveryPayload = PelagoCodeDeliverySummary & {
  changedFilesSummary: string
  diffPreview: string
}

async function buildUntrackedDiffPreview(
  worktreePath: string,
  untrackedPaths: readonly string[],
  vaultSecrets: readonly string[]
): Promise<string> {
  if (untrackedPaths.length === 0) {
    return ''
  }
  const rootReal = await realpath(windowsFsPath(worktreePath)).catch(() => null)
  if (!rootReal) {
    return ''
  }
  const normRoot = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal
  const rootPrefix = normRoot.endsWith(sep) ? normRoot : `${normRoot}${sep}`
  const chunks: string[] = []
  let total = 0
  for (const rel of untrackedPaths.slice(0, 8)) {
    if (total >= MAX_PIPELINE_DIFF_PREVIEW_CHARS) {
      break
    }
    const relPosix = rel.replace(/\\/g, '/')
    if (hasSensitiveExternalRelativePath(relPosix)) {
      continue
    }
    const candidate = resolve(rootReal, rel)
    const normCand = process.platform === 'win32' ? candidate.toLowerCase() : candidate
    if (!normCand.startsWith(rootPrefix)) {
      continue
    }
    try {
      await assertNoSymlinkBetween(rootReal, candidate)
      const realCand = await realpath(windowsFsPath(candidate))
      if (!(process.platform === 'win32' ? realCand.toLowerCase() : realCand).startsWith(rootPrefix)) {
        continue
      }
      const st = await lstat(windowsFsPath(candidate))
      if (st.isSymbolicLink() || !st.isFile()) {
        continue
      }
      let flags = fsConstants.O_RDONLY
      if (typeof fsConstants.O_NOFOLLOW === 'number') {
        flags |= fsConstants.O_NOFOLLOW
      }
      if (typeof fsConstants.O_NONBLOCK === 'number') {
        flags |= fsConstants.O_NONBLOCK
      }
      const fh = await open(windowsFsPath(candidate), flags)
      try {
        const fdStat = await fh.stat()
        if (!fdStat.isFile()) {
          continue
        }
        if (process.platform === 'win32') {
          if (fdStat.dev !== st.dev || fdStat.ino !== st.ino) {
            continue
          }
          const postReal = await realpath(windowsFsPath(candidate))
          if (!postReal.toLowerCase().startsWith(rootPrefix)) {
            continue
          }
        }
        const cap = Math.min(fdStat.size, MAX_UNTRACKED_FILE_BYTES)
        const buf = Buffer.allocUnsafe(cap)
        const { bytesRead } = cap > 0 ? await fh.read(buf, 0, cap, 0) : { bytesRead: 0 }
        if (buf.subarray(0, bytesRead).includes(0)) {
          continue
        }
        const text = scrubDirectToolText(buf.subarray(0, bytesRead).toString('utf8'), vaultSecrets)
        const lines = text
          .split(/\r?\n/)
          .slice(0, 80)
          .map((l) => `+${l}`)
          .join('\n')
        const hunk = `--- /dev/null\n+++ b/${relPosix}\n${lines}`
        chunks.push(hunk)
        total += hunk.length
      } finally {
        await fh.close().catch(() => undefined)
      }
    } catch {
      /* Skip unreadable or unsafe untracked files. */
    }
  }
  return chunks.join('\n\n')
}

/** Collects real server-verified code delivery stats + bounded diff snippet (tracked, committed & untracked) from a bound Git worktree. */
export async function collectPipelineStepCodeDelivery(args: {
  workspace: PelagoPipelineWorkspaceContext | null | undefined
  sessionId: string | null
  vaultSecrets: readonly string[]
}): Promise<PelagoPipelineCodeDeliveryPayload | null> {
  const { workspace, sessionId, vaultSecrets } = args
  if (workspace?.isFolderSnapshot) {
    return collectFolderSnapshotCodeDelivery({ workspace, vaultSecrets })
  }
  if (!workspace?.isGitWorktree || workspace.isMainWorktree) {
    return null
  }
  const summary = await collectWorktreeCodeDeliverySummary({
    worktreeId: workspace.effectiveWorktreeId,
    worktreePath: workspace.path,
    repoId: workspace.repoId ?? undefined,
    repoName: workspace.repoName ?? undefined,
    baseRef: workspace.baseCommit || workspace.baseRef || undefined,
    workerSessionId: sessionId,
    vaultSecrets
  })
  if (!summary) {
    return null
  }
  const diffTarget = workspace.baseCommit || summary.baseCommit || 'HEAD'
  const rawTrackedDiff =
    (await runGitSafe(workspace.path, [
      'diff',
      '--no-ext-diff',
      '--no-textconv',
      '--no-color',
      '--unified=3',
      diffTarget,
      '--'
    ])) ?? ''
  const untrackedPaths = summary.files
    .filter((f) => f.status === 'untracked' || f.status === 'added')
    .filter((f) => !rawTrackedDiff.includes(`+++ b/${f.path}`))
    .map((f) => f.path)
  const untrackedDiff = await buildUntrackedDiffPreview(workspace.path, untrackedPaths, vaultSecrets)
  const combinedRaw = [scrubDirectToolText(rawTrackedDiff.trim(), vaultSecrets), untrackedDiff]
    .filter(Boolean)
    .join('\n\n')
  const diffPreview =
    combinedRaw.length > MAX_PIPELINE_DIFF_PREVIEW_CHARS
      ? `${combinedRaw.slice(0, MAX_PIPELINE_DIFF_PREVIEW_CHARS)}\n...(diff truncated)`
      : combinedRaw
  const changedFilesSummary =
    summary.files.length > 0
      ? summary.files
          .map((f) => `${f.status}: ${f.path} (+${f.addedLines ?? 0}/-${f.removedLines ?? 0})`)
          .join('\n')
      : '(no changed files detected)'
  return {
    ...summary,
    changedFilesSummary,
    diffPreview: diffPreview || '(empty git diff)'
  }
}
