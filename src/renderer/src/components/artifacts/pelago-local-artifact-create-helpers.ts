// Pure claim/class parsers and workspace option helpers for PelagoLocalArtifactCreateDialog.
import { useMemo } from 'react'
import { isBotOrGroupHomeWorkspace } from '@/components/app-rail/pelago-code-workspace-switch'
import {
  extractPelagoArtifact,
  toPelagoArtifactSummary,
  verifyPelagoArtifact,
  type PelagoArtifactsRuntimeTarget
} from '@/components/pelago-evidence/pelago-artifacts-client'
import { useSelectedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { ownBotHost } from '@/lib/bot-hosts'
import { basename } from '@/lib/path'
import { useAppStore } from '@/store/index'
import { folderWorkspaceMatchesHost } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import {
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { PelagoRoutableTier } from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import type {
  PelagoClaimInput,
  PelagoVerifiedArtifactSummary
} from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'

export type ArtifactCreateMode = 'verify' | 'extract'
export type ArtifactSourceInputMode = 'file' | 'text'
export type ArtifactExtractModelTier = 'auto' | PelagoRoutableTier

export const NO_WORKSPACE_VALUE = '__none__'

export type ArtifactWorkspaceOption = {
  id: string
  label: string
  rootPath: string
}

const CLAIM_PREFIX_RE = /^([a-zA-Z][a-zA-Z0-9._-]{0,39}):\s+(.+)$/
const ABSOLUTE_FILE_PATH_RE = /^(\/|\\|[a-zA-Z]:[\\/])/

export function parseManualVerifyClaims(raw: string): PelagoClaimInput[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  return lines.map((line) => {
    const match = CLAIM_PREFIX_RE.exec(line)
    if (match) {
      return { extractionClass: match[1]!, extractionText: match[2]!.trim() }
    }
    return { extractionClass: 'fact', extractionText: line }
  })
}

export function parseExtractClasses(raw: string): string[] | undefined {
  const items = raw
    .split(/[,，\n]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
  return items.length > 0 ? items.slice(0, 24) : undefined
}

export function useSelectedArtifactsHost(): {
  hostId: ExecutionHostId
  hostTarget: PelagoArtifactsRuntimeTarget
} {
  const selectedHostId = useSelectedPelagoHostId()
  const parsed = parseRoutableExecutionHostId(selectedHostId)
  const fallback = ownBotHost()
  const hostId = parsed ? selectedHostId : fallback.hostId
  const envId =
    parsed?.kind === 'runtime'
      ? parsed.environmentId
      : !parsed && fallback.target.kind === 'environment'
        ? fallback.target.environmentId
        : null
  const hostTarget = useMemo<PelagoArtifactsRuntimeTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  return { hostId, hostTarget }
}

export function useArtifactWorkspaceOptions(hostId: ExecutionHostId): {
  workspaceOptions: ArtifactWorkspaceOption[]
  defaultWorkspaceId: string
} {
  const worktreesByRepo = useAppStore((s) => s.worktreesByRepo)
  const folderWorkspaces = useAppStore((s) => selectFolderWorkspaces(s))
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)

  const workspaceOptions = useMemo<ArtifactWorkspaceOption[]>(() => {
    const store = useAppStore.getState()
    const options: ArtifactWorkspaceOption[] = []
    for (const wt of Object.values(worktreesByRepo ?? {}).flat()) {
      if (wt.isArchived || !wt.path) {
        continue
      }
      if (store.getKnownWorktreeById?.(wt.id, hostId)?.path) {
        options.push({
          id: wt.id,
          label: wt.displayName || wt.branch || basename(wt.path) || wt.id,
          rootPath: wt.path
        })
      }
    }
    for (const folder of folderWorkspaces ?? []) {
      const wsKey = `folder:${folder.id}`
      if (
        folder.isArchived ||
        folder.orcadRetained ||
        !folder.folderPath ||
        isBotOrGroupHomeWorkspace(wsKey, hostId)
      ) {
        continue
      }
      if (folderWorkspaceMatchesHost(folder, hostId)) {
        options.push({
          id: wsKey,
          label: folder.name || basename(folder.folderPath) || folder.id,
          rootPath: folder.folderPath
        })
      }
    }
    return options
  }, [folderWorkspaces, hostId, worktreesByRepo])

  const defaultWorkspaceId = useMemo(() => {
    if (activeWorktreeId && workspaceOptions.some((w) => w.id === activeWorktreeId)) {
      return activeWorktreeId
    }
    return NO_WORKSPACE_VALUE
  }, [activeWorktreeId, workspaceOptions])

  return { workspaceOptions, defaultWorkspaceId }
}

export function validateManualArtifactCreateInput(args: {
  mode: ArtifactCreateMode
  sourceMode?: ArtifactSourceInputMode
  filePath: string
  sourceText?: string
  claimsText: string
  instructions: string
}): 'missing-file' | 'missing-text' | 'missing-claims' | 'missing-instructions' | null {
  const sourceMode = args.sourceMode ?? 'file'
  if (sourceMode === 'file' && !args.filePath.trim()) {
    return 'missing-file'
  }
  if (sourceMode === 'text' && !(args.sourceText ?? '').trim()) {
    return 'missing-text'
  }
  if (args.mode === 'verify' && parseManualVerifyClaims(args.claimsText).length === 0) {
    return 'missing-claims'
  }
  if (args.mode === 'extract' && !args.instructions.trim()) {
    return 'missing-instructions'
  }
  return null
}

export function resolveArtifactExtractModelSpec(
  modelTier: ArtifactExtractModelTier | undefined,
  customModelSpec?: string
): string | undefined {
  const custom = customModelSpec?.trim()
  if (custom) {
    return custom
  }
  if (modelTier && modelTier !== 'auto') {
    return `tier:${modelTier}`
  }
  return undefined
}

export async function runManualLocalArtifactCreate(args: {
  mode: ArtifactCreateMode
  sourceMode?: ArtifactSourceInputMode
  filePath: string
  sourceText?: string
  title: string
  workspaceId: string
  claimsText: string
  instructions: string
  classesText: string
  modelTier?: ArtifactExtractModelTier
  customModelSpec?: string
  hostTarget: PelagoArtifactsRuntimeTarget
}): Promise<PelagoVerifiedArtifactSummary> {
  const sourceMode = args.sourceMode ?? 'file'
  const isTextSource = sourceMode === 'text'
  const trimmedFilePath = args.filePath.trim()
  const trimmedText = (args.sourceText ?? '').trim()
  const isAbsoluteFilePath = ABSOLUTE_FILE_PATH_RE.test(trimmedFilePath)
  const effectiveWorktreeId =
    !isTextSource && !isAbsoluteFilePath && args.workspaceId !== NO_WORKSPACE_VALUE
      ? args.workspaceId
      : undefined
  const effectiveTitle =
    args.title.trim() ||
    (isTextSource ? 'Pasted Source Text' : basename(trimmedFilePath) || trimmedFilePath)
  const sourceFields = isTextSource
    ? { text: trimmedText, sourceLabel: effectiveTitle }
    : {
        filePath: trimmedFilePath,
        ...(effectiveWorktreeId ? { worktreeId: effectiveWorktreeId } : {})
      }

  if (args.mode === 'verify') {
    const claims = parseManualVerifyClaims(args.claimsText)
    const res = await verifyPelagoArtifact(
      {
        title: effectiveTitle,
        ...sourceFields,
        claims,
        groundingPolicy: 'annotate',
        producerKind: 'user_manual'
      },
      args.hostTarget
    )
    return toPelagoArtifactSummary(res.artifact)
  }

  const effectiveModelSpec = resolveArtifactExtractModelSpec(
    args.modelTier,
    args.customModelSpec
  )
  const res = await extractPelagoArtifact(
    {
      title: effectiveTitle,
      ...sourceFields,
      instructions: args.instructions.trim(),
      classes: parseExtractClasses(args.classesText),
      ...(effectiveModelSpec ? { modelSpec: effectiveModelSpec } : {}),
      groundingPolicy: 'annotate',
      producerKind: 'user_manual'
    },
    args.hostTarget
  )
  return toPelagoArtifactSummary(res.artifact)
}
