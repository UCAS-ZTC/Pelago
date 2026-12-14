// Typed renderer RPC client, reactive artifact loader, and mode-aware Monaco jump helper for Verified Artifacts.
import { useEffect, useMemo, useRef, useState } from 'react'
import { detectLanguage } from '../../../../shared/editor-language/editor-language-detect'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type {
  PelagoArtifactProducerKind,
  PelagoArtifactSource,
  PelagoGroundingSpan,
  PelagoVerifiedArtifact,
  PelagoVerifiedArtifactSummary
} from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { setPelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { setPelagoIdeDedicatedEditorWorktree } from '@/pelago-shell/pelago-ide-layout-store'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStore } from '@/store/index'
import { scheduleEditorLineReveal } from '@/store/slices/editor/focus/editor-focus-reveal'
import { folderWorkspaceMatchesHost } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'

export type PelagoArtifactsRuntimeTarget = Parameters<typeof callRuntimeRpc>[0]

export type PelagoArtifactFreshnessItem = {
  sourceIndex: number
  status: 'fresh' | 'stale' | 'missing' | 'unchecked'
}

export type PelagoArtifactGetResponse = {
  artifact: PelagoVerifiedArtifact | null
  freshness: PelagoArtifactFreshnessItem[]
}

const defaultTarget = (): PelagoArtifactsRuntimeTarget => ownBotHost().target

export function getPelagoVerifiedArtifact(
  artifactId: string,
  options: { includeSnapshot?: boolean; checkSourceFreshness?: boolean } = {},
  target: PelagoArtifactsRuntimeTarget = defaultTarget()
): Promise<PelagoArtifactGetResponse> {
  return callRuntimeRpc<PelagoArtifactGetResponse>(target, 'pelago.artifacts.get', {
    artifactId,
    includeSnapshot: options.includeSnapshot ?? true,
    checkSourceFreshness: options.checkSourceFreshness ?? true
  })
}

export function listPelagoVerifiedArtifacts(
  filter: { botId?: string; taskId?: string; worktreeId?: string; limit?: number } = {},
  target: PelagoArtifactsRuntimeTarget = defaultTarget()
): Promise<{ artifacts: PelagoVerifiedArtifactSummary[] }> {
  return callRuntimeRpc<{ artifacts: PelagoVerifiedArtifactSummary[] }>(
    target,
    'pelago.artifacts.list',
    filter
  )
}

export function resolveArtifactsTargetHostId(
  target: PelagoArtifactsRuntimeTarget | undefined
): ExecutionHostId {
  return target && target.kind === 'environment'
    ? toRuntimeExecutionHostId(target.environmentId)
    : LOCAL_EXECUTION_HOST_ID
}

export function usePelagoArtifact(
  artifactId: string | null | undefined,
  target: PelagoArtifactsRuntimeTarget | undefined,
  enabled = true
): {
  artifact: PelagoVerifiedArtifact | null
  freshness: PelagoArtifactFreshnessItem[]
  loading: boolean
  error: string | null
  reload: () => void
} {
  const [loaded, setLoaded] = useState<{
    key: string
    artifact: PelagoVerifiedArtifact | null
    freshness: PelagoArtifactFreshnessItem[]
    error: string | null
  } | null>(null)
  const [tick, setTick] = useState(0)
  const seqRef = useRef(0)

  const hostId = resolveArtifactsTargetHostId(target)
  const rawTarget = target ?? defaultTarget()
  const envId = rawTarget.kind === 'environment' ? rawTarget.environmentId : null
  const effectiveTarget = useMemo<PelagoArtifactsRuntimeTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const requestKey = enabled && artifactId ? `${hostId}:${artifactId}:${tick}` : null

  useEffect(() => {
    if (!enabled || !artifactId) {
      return
    }
    return onBotsChanged(() => setTick((n) => n + 1), hostId, { kinds: ['artifacts'] })
  }, [artifactId, enabled, hostId])

  useEffect(() => {
    if (!requestKey || !artifactId) {
      return
    }
    const seq = ++seqRef.current
    void getPelagoVerifiedArtifact(
      artifactId,
      { includeSnapshot: true, checkSourceFreshness: true },
      effectiveTarget
    )
      .then((res) => {
        if (seqRef.current !== seq) {
          return
        }
        setLoaded({
          key: requestKey,
          artifact: res.artifact,
          freshness: res.freshness ?? [],
          error: null
        })
      })
      .catch((err: unknown) => {
        if (seqRef.current !== seq) {
          return
        }
        setLoaded({
          key: requestKey,
          artifact: null,
          freshness: [],
          error: err instanceof Error ? err.message : 'Failed to load verified artifact.'
        })
      })
  }, [artifactId, effectiveTarget, requestKey])

  const current = requestKey && loaded?.key === requestKey ? loaded : null
  return {
    artifact: current?.artifact ?? null,
    freshness: current?.freshness ?? [],
    loading: Boolean(requestKey) && current === null,
    error: current?.error ?? null,
    reload: () => setTick((n) => n + 1)
  }
}

function normalizePathForContainment(path: string): string {
  const slashed = path.replace(/\\/g, '/').replace(/\/+$/, '')
  return /^[A-Za-z]:\//.test(slashed) ? slashed.toLowerCase() : slashed
}

function isPathInsideRoot(root: string, candidate: string): boolean {
  const normRoot = normalizePathForContainment(root)
  const normCand = normalizePathForContainment(candidate)
  return normCand === normRoot || normCand.startsWith(`${normRoot}/`)
}

function resolveWorkspaceRoot(
  worktreeId: string | null | undefined,
  executionHostId: ExecutionHostId
): { root: string; isCodeWorkspace: boolean } | null {
  if (!worktreeId) {
    return null
  }
  const store = useAppStore.getState()
  const wt = store.getKnownWorktreeById(worktreeId, executionHostId)
  if (wt?.path) {
    return { root: wt.path, isCodeWorkspace: true }
  }
  const parsed = parseWorkspaceKey(worktreeId)
  if (parsed?.type === 'folder') {
    const folder = selectFolderWorkspaces(store).find(
      (f) => f.id === parsed.folderWorkspaceId && folderWorkspaceMatchesHost(f, executionHostId)
    )
    if (folder?.folderPath) {
      return { root: folder.folderPath, isCodeWorkspace: true }
    }
  }
  return null
}

function findFallbackWorkspaceForHost(
  executionHostId: ExecutionHostId
): { worktreeId: string; root: string; isCodeWorkspace: boolean } | null {
  const store = useAppStore.getState()
  if (store.activeWorktreeId) {
    const active = resolveWorkspaceRoot(store.activeWorktreeId, executionHostId)
    if (active) {
      return { worktreeId: store.activeWorktreeId, ...active }
    }
  }
  for (const folder of selectFolderWorkspaces(store)) {
    if (folder.folderPath && folderWorkspaceMatchesHost(folder, executionHostId)) {
      return { worktreeId: `folder:${folder.id}`, root: folder.folderPath, isCodeWorkspace: true }
    }
  }
  const firstWt = Object.values(store.worktreesByRepo)
    .flat()
    .find((wt) => wt.path && store.getKnownWorktreeById(wt.id, executionHostId)?.path)
  if (firstWt?.path) {
    return { worktreeId: firstWt.id, root: firstWt.path, isCodeWorkspace: true }
  }
  return null
}

/**
 * Opens the verified source file inside the Code Editor / PdfViewer and reveals the exact line or PDF page.
 * Handles Git worktrees, Folder workspaces, remote runtime hosts, `_shared`/bot-home tabs, and local OS fallback.
 */
export function openEvidenceSourceInEditor(args: {
  source: PelagoArtifactSource
  span: PelagoGroundingSpan | null
  worktreeId?: string | null
  hostId?: ExecutionHostId
  producerKind?: PelagoArtifactProducerKind
  switchToEngineering?: boolean
}): boolean {
  const {
    source,
    span,
    hostId = LOCAL_EXECUTION_HOST_ID,
    producerKind,
    switchToEngineering = true
  } = args
  const filePath = source.absolutePath
  if (!filePath) {
    return false
  }
  let effectiveWorktreeId = source.worktreeId ?? args.worktreeId ?? null
  let resolved = resolveWorkspaceRoot(effectiveWorktreeId, hostId)
  if (!resolved) {
    const fallback = findFallbackWorkspaceForHost(hostId)
    if (fallback) {
      effectiveWorktreeId = fallback.worktreeId
      resolved = { root: fallback.root, isCodeWorkspace: fallback.isCodeWorkspace }
    }
  }
  if (!effectiveWorktreeId || !resolved) {
    const safeLocalFile =
      producerKind !== 'a2a_remote' &&
      source.kind === 'file' &&
      !/^(?:[/\\]{2}|[/\\][.?][/\\])/.test(filePath) &&
      !/[\p{Cc}]/u.test(filePath)
    if (hostId === LOCAL_EXECUTION_HOST_ID && safeLocalFile && window.api?.shell?.openPath) {
      void window.api.shell.openPath(filePath, LOCAL_EXECUTION_HOST_ID)
      return true
    }
    return false
  }

  const parsedHost = parseExecutionHostId(hostId)
  const runtimeEnvironmentId = parsedHost?.kind === 'runtime' ? parsedHost.environmentId : undefined

  if (switchToEngineering) {
    setPelagoWorkspaceTier('pro')
  }
  // Mark dedicated IDE editor synchronously before `openFile` so tabs route directly into PelagoIdeEditorStage.
  if (resolved.isCodeWorkspace) {
    setPelagoIdeDedicatedEditorWorktree(effectiveWorktreeId, true)
  }
  activateAndRevealWorkspace(effectiveWorktreeId, {
    providesInitialSurface: true,
    executionHostId: hostId
  })

  // Files outside `resolved.root` (e.g., `_shared` or bot home) must use `relativePath === filePath` for host access grants.
  const insideRoot = isPathInsideRoot(resolved.root, filePath)
  const relativePath = insideRoot ? (source.workspacePath ?? source.label) : filePath

  const store = useAppStore.getState()
  const language = detectLanguage(source.workspacePath ?? source.label ?? filePath)
  const fileId = store.openFile(
    {
      filePath,
      relativePath,
      worktreeId: effectiveWorktreeId,
      ...(runtimeEnvironmentId ? { runtimeEnvironmentId } : {}),
      language,
      mode: 'edit'
    },
    {
      forceContentReload: false,
      executionHostId: hostId,
      suppressActiveRuntimeFallback: parsedHost?.kind !== 'runtime'
    }
  )
  if (language === 'markdown' || language === 'csv' || language === 'tsv') {
    store.setMarkdownViewMode(fileId, 'source')
  }
  const line = span?.lineStart ?? 1
  const col = span?.colStart ?? 1
  scheduleEditorLineReveal(
    useAppStore.getState,
    filePath,
    line,
    col,
    fileId,
    span
      ? {
          ...(span.pageNumber != null ? { pageNumber: span.pageNumber } : {}),
          ...(span.rowNumber != null ? { rowNumber: span.rowNumber } : {}),
          ...(span.columnName ? { columnName: span.columnName } : {}),
          ...(span.matchedText ? { matchedText: span.matchedText } : {})
        }
      : undefined
  )
  return true
}
