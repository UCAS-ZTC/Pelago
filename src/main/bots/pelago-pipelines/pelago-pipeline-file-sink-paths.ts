// Path validation, workspace root confinement, and symlink-chain guards for `write_file` sinks.
import { lstat, mkdir, realpath } from 'node:fs/promises'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { isPelagoDataDirName } from '../../../shared/app-lifecycle/pelago-data-places'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import {
  folderWorkspaceKey,
  parseWorkspaceKey
} from '../../../shared/workspace/identity/workspace-scope'
import { ZTC_SHARED_FOLDER_NAME } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { botsRootFolder } from '../bot-home'
import { assertSafeSourceFilePath } from '../pelago-artifacts/pelago-artifact-source-reader'
import { pelagoPipelineSnapshotsRoot } from './pelago-pipeline-folder-snapshot'

const FORBIDDEN_SEGMENTS = new Set([
  '.git',
  '.github',
  '.vscode',
  '.husky',
  '.agents',
  '.claude',
  '.codex',
  '.cursor',
  '.gemini',
  '.ssh',
  'node_modules',
  '.npmrc',
  '.yarnrc',
  '.yarnrc.yml',
  '.gitmodules',
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock'
])

export function isInsideRoot(rootReal: string, candidate: string): boolean {
  const normRoot = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal
  const normCand = process.platform === 'win32' ? candidate.toLowerCase() : candidate
  if (normCand === normRoot) {
    return true
  }
  const prefix = normRoot.endsWith(sep) ? normRoot : `${normRoot}${sep}`
  return normCand.startsWith(prefix)
}

export function assertSafeRelativeSinkPath(relPath: string): string[] {
  assertSafeSourceFilePath(relPath)
  if (isAbsolute(relPath) || /^[A-Za-z]:/.test(relPath)) {
    throw new Error('Pipeline write_file sink requires a relative path inside the workspace.')
  }
  const normalized = relPath.replace(/\\/g, '/')
  const segments = normalized.split('/').filter(Boolean)
  if (segments.length === 0) {
    throw new Error('Pipeline write_file sink path must not be empty.')
  }
  for (const seg of segments) {
    if (seg === '.' || seg === '..') {
      throw new Error('Pipeline write_file sink path cannot contain "." or ".." segments.')
    }
    const lower = seg.toLowerCase()
    if (FORBIDDEN_SEGMENTS.has(lower) || isPelagoDataDirName(lower) || lower === '.env' || lower.startsWith('.env.')) {
      throw new Error(`Pipeline write_file sink cannot write into protected path segment "${seg}".`)
    }
  }
  return segments
}

export async function resolveSafeSinkRoot(
  runtime: OrcaRuntimeService,
  worktreeId: string | null,
  workspaceRootOverride?: string
): Promise<{
  rootReal: string
  normalizedWorktreeId: string | null
  isMainWorktree: boolean
}> {
  const botsRoot = resolve(botsRootFolder())
  const botsRootReal = await realpath(windowsFsPath(botsRoot)).catch(() => botsRoot)
  if (workspaceRootOverride?.trim()) {
    const snapRoot = resolve(pelagoPipelineSnapshotsRoot())
    const snapRootReal = await realpath(windowsFsPath(snapRoot)).catch(() => snapRoot)
    const overrideReal = resolve(await realpath(windowsFsPath(workspaceRootOverride)))
    if (!isInsideRoot(snapRootReal, overrideReal) || isInsideRoot(botsRootReal, overrideReal)) {
      throw new Error(
        'Pipeline write_file sink refused: snapshot override root is outside Pelago snapshot storage.'
      )
    }
    return { rootReal: overrideReal, normalizedWorktreeId: null, isMainWorktree: false }
  }
  if (worktreeId) {
    const parsed = parseWorkspaceKey(worktreeId)
    let matchedPath: string | undefined
    let normalizedWorktreeId: string | null = null
    let isMainWorktree = false
    if (parsed?.type === 'folder') {
      const folder = runtime
        .listFolderWorkspaces?.()
        .find((entry) => entry.id === parsed.folderWorkspaceId)
      const isBotHome = runtime.bots
        .list()
        .some(
          (b) =>
            b.folderWorkspaceId === parsed.folderWorkspaceId ||
            folderWorkspaceKey(b.folderWorkspaceId) === worktreeId
        )
      if (folder && !folder.isArchived && !folder.orcadRetained && !folder.connectionId && !isBotHome) {
        matchedPath = folder.folderPath
        isMainWorktree = true
      }
    } else {
      const targetId = parsed?.type === 'worktree' ? parsed.worktreeId : worktreeId
      const { worktrees } = await runtime
        .listManagedWorktrees(undefined, Number.MAX_SAFE_INTEGER)
        .catch(() => ({ worktrees: [] }))
      const wt = worktrees.find((entry) => entry.id === targetId || entry.id === worktreeId)
      if (wt && !wt.isArchived && (!wt.hostId || wt.hostId === LOCAL_EXECUTION_HOST_ID)) {
        matchedPath = wt.path
        normalizedWorktreeId = wt.id
        isMainWorktree = wt.isMainWorktree === true
      }
    }
    if (!matchedPath) {
      throw new Error(
        `Pipeline write_file sink refused: worktree "${worktreeId}" could not be resolved to an active workspace.`
      )
    }
    const realRoot = resolve(await realpath(windowsFsPath(matchedPath)))
    if (isInsideRoot(botsRootReal, realRoot)) {
      throw new Error(
        'Pipeline write_file sink refused: target workspace resolves inside internal Pelago bots directory.'
      )
    }
    return { rootReal: realRoot, normalizedWorktreeId, isMainWorktree }
  }
  const exportsDir = resolve(botsRoot, ZTC_SHARED_FOLDER_NAME, 'exports')
  await mkdir(windowsFsPath(exportsDir), { recursive: true })
  return {
    rootReal: resolve(await realpath(windowsFsPath(exportsDir))),
    normalizedWorktreeId: null,
    isMainWorktree: false
  }
}

export async function ensureNoSymlinkChain(
  rootReal: string,
  segments: readonly string[]
): Promise<string> {
  let current = rootReal
  for (let i = 0; i < segments.length - 1; i += 1) {
    const next = join(current, segments[i]!)
    try {
      const st = await lstat(windowsFsPath(next))
      if (st.isSymbolicLink()) {
        throw new Error(`Refusing to traverse symbolic link "${segments[i]}" in write_file sink.`)
      }
      if (!st.isDirectory()) {
        throw new Error(`Path component "${segments[i]}" is not a directory.`)
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code !== 'ENOENT') {
        throw err
      }
      await mkdir(windowsFsPath(next))
    }
    const realNext = resolve(await realpath(windowsFsPath(next)))
    if (!isInsideRoot(rootReal, realNext)) {
      throw new Error('Pipeline write_file sink escaped workspace boundary.')
    }
    current = realNext
  }
  return join(current, segments.at(-1)!)
}
