// Mode-aware Monaco/PDF source jump helper for Pelago Verified Artifacts.
import { detectLanguage } from '../../../../shared/editor-language/editor-language-detect'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type {
  PelagoArtifactProducerKind,
  PelagoArtifactSource,
  PelagoGroundingSpan
} from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { isBotOrGroupHomeWorkspace } from '@/components/app-rail/pelago-code-workspace-switch'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { setPelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { setPelagoIdeDedicatedEditorWorktree } from '@/pelago-shell/pelago-ide-layout-store'
import { useAppStore } from '@/store/index'
import { scheduleEditorLineReveal } from '@/store/slices/editor/focus/editor-focus-reveal'
import { folderWorkspaceMatchesHost } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'

const SAFE_OS_OPEN_EXTENSIONS: ReadonlySet<string> = new Set([
  '.pdf',
  '.docx',
  '.xlsx',
  '.pptx',
  '.csv',
  '.tsv',
  '.md',
  '.markdown',
  '.txt',
  '.json',
  '.html',
  '.htm',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.svg'
])

function hasSafeOsOpenExtension(filePath: string): boolean {
  const base = filePath.replace(/\\/g, '/').split('/').pop() ?? ''
  const dotIdx = base.lastIndexOf('.')
  if (dotIdx <= 0 || dotIdx === base.length - 1) {
    return false
  }
  return SAFE_OS_OPEN_EXTENSIONS.has(base.slice(dotIdx).toLowerCase())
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
  if (!worktreeId || isBotOrGroupHomeWorkspace(worktreeId, executionHostId)) {
    return null
  }
  const store = useAppStore.getState()
  const wt = store.getKnownWorktreeById(worktreeId, executionHostId)
  if (wt?.path && !wt.isArchived) {
    return { root: wt.path, isCodeWorkspace: true }
  }
  const parsed = parseWorkspaceKey(worktreeId)
  if (parsed?.type === 'folder') {
    const folder = selectFolderWorkspaces(store).find(
      (f) =>
        f.id === parsed.folderWorkspaceId &&
        !f.isArchived &&
        !f.orcadRetained &&
        folderWorkspaceMatchesHost(f, executionHostId)
    )
    if (folder?.folderPath) {
      return { root: folder.folderPath, isCodeWorkspace: true }
    }
  }
  return null
}

function findFallbackWorkspaceForHost(
  executionHostId: ExecutionHostId,
  filePath?: string
): { worktreeId: string; root: string; isCodeWorkspace: boolean } | null {
  const store = useAppStore.getState()
  const candidates: { worktreeId: string; root: string; isCodeWorkspace: boolean }[] = []

  if (store.activeWorktreeId) {
    const active = resolveWorkspaceRoot(store.activeWorktreeId, executionHostId)
    if (active) {
      candidates.push({ worktreeId: store.activeWorktreeId, ...active })
    }
  }
  for (const wt of Object.values(store.worktreesByRepo).flat()) {
    if (
      wt.path &&
      !wt.isArchived &&
      !isBotOrGroupHomeWorkspace(wt.id, executionHostId) &&
      store.getKnownWorktreeById(wt.id, executionHostId)?.path
    ) {
      candidates.push({ worktreeId: wt.id, root: wt.path, isCodeWorkspace: true })
    }
  }
  for (const folder of selectFolderWorkspaces(store)) {
    const wsKey = `folder:${folder.id}`
    if (
      folder.folderPath &&
      !folder.isArchived &&
      !folder.orcadRetained &&
      !isBotOrGroupHomeWorkspace(wsKey, executionHostId) &&
      folderWorkspaceMatchesHost(folder, executionHostId)
    ) {
      candidates.push({ worktreeId: wsKey, root: folder.folderPath, isCodeWorkspace: true })
    }
  }
  if (filePath) {
    const containing = candidates.find((cand) => isPathInsideRoot(cand.root, filePath))
    if (containing) {
      return containing
    }
  }
  return candidates[0] ?? null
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
    const fallback = findFallbackWorkspaceForHost(hostId, filePath)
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
      !/[\p{Cc}]/u.test(filePath) &&
      hasSafeOsOpenExtension(filePath)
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
