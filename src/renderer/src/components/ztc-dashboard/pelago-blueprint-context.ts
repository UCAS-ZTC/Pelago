// Local repo/workspace resolver (sync + reactive hook) & real company context prefill for Blueprint pipelines.
import { useMemo } from 'react'
import { isBotOrGroupHomeWorkspace } from '@/components/app-rail/pelago-code-workspace-switch'
import { useAppStore } from '@/store/index'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { getFolderWorkspaceHostId } from '../../../../shared/folder-workspaces/folder-workspace-host-id'
import { isRepoHidden } from '../../../../shared/project/catalog/hidden-projects'
import { getRenderableFolderWorkspaces } from '../../../../shared/sidebar-list/folders/folder-workspace-lanes'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { isWorktreeRetiredByRemoval } from '../../../../shared/worktree/removal/removal-visibility'
import type { BlueprintTranslateFn } from './pelago-blueprint-role-deployer'
import type { BlueprintStarterPipelineSpec } from './pelago-blueprint-starter-pipelines'
import type { PelagoCompanyBlueprintId } from './pelago-company-blueprints'

type AppStoreState = ReturnType<typeof useAppStore.getState>

export type BlueprintPrimaryWorkspace = {
  worktreeId: string
  name: string
  branch: string | null
  kind: 'git' | 'folder'
}

/** True for engineering and research blueprints where linking a local code/project workspace makes sense. */
export function isWorkspaceAwareBlueprint(
  blueprintId: PelagoCompanyBlueprintId | null | undefined
): boolean {
  return blueprintId === 'indie-studio' || blueprintId === 'research-lab'
}

function pickPrimaryWorkspace(
  effectiveHostId: ExecutionHostId,
  repos: AppStoreState['repos'] | undefined,
  worktreesByRepo: AppStoreState['worktreesByRepo'] | undefined,
  folderWorkspaces: AppStoreState['folderWorkspaces'] | undefined,
  projectGroups: AppStoreState['projectGroups'] | undefined
): BlueprintPrimaryWorkspace | null {
  for (const repo of repos ?? []) {
    if (isRepoHidden(repo)) {
      continue
    }
    const repoHost = getRepoExecutionHostId(repo)
    const list = (worktreesByRepo?.[repo.id] ?? []).filter(
      (wt) =>
        !wt.isArchived &&
        !isWorktreeRetiredByRemoval(wt) &&
        (wt.hostId ?? repoHost) === effectiveHostId &&
        !isBotOrGroupHomeWorkspace(wt.id, wt.hostId ?? repoHost)
    )
    if (list.length === 0) {
      continue
    }
    const preferred = list.find((wt) => wt.isMainWorktree) ?? list[0]!
    return {
      worktreeId: preferred.id,
      name: repo.displayName.trim() || preferred.displayName || preferred.path,
      branch: preferred.branch?.trim() || null,
      kind: 'git'
    }
  }
  const groups = projectGroups ?? []
  for (const { folderWorkspace } of getRenderableFolderWorkspaces(folderWorkspaces ?? [], groups)) {
    if (folderWorkspace.isArchived || folderWorkspace.orcadRetained) {
      continue
    }
    const folderHostId = getFolderWorkspaceHostId(folderWorkspace, groups)
    if (folderHostId !== effectiveHostId) {
      continue
    }
    const wsKey = folderWorkspaceKey(folderWorkspace.id)
    if (isBotOrGroupHomeWorkspace(wsKey, folderHostId)) {
      continue
    }
    return {
      worktreeId: wsKey,
      name: folderWorkspace.name || folderWorkspace.folderPath,
      branch: null,
      kind: 'folder'
    }
  }
  return null
}

/** Snapshot helper for imperative blueprint deployment. */
export function resolvePrimaryBlueprintWorkspace(
  hostId?: ExecutionHostId
): BlueprintPrimaryWorkspace | null {
  const state = useAppStore.getState?.()
  if (!state) { return null }
  return pickPrimaryWorkspace(
    hostId ?? LOCAL_EXECUTION_HOST_ID,
    state.repos ?? [],
    state.worktreesByRepo ?? {},
    state.folderWorkspaces ?? [],
    state.projectGroups ?? []
  )
}

/** Reactive Zustand hook so Welcome Wizard updates immediately when the user adds a repo or folder. */
export function usePrimaryBlueprintWorkspace(
  hostId?: ExecutionHostId
): BlueprintPrimaryWorkspace | null {
  const repos = useAppStore((s) => s.repos)
  const worktreesByRepo = useAppStore((s) => s.worktreesByRepo)
  const folderWorkspaces = useAppStore((s) => s.folderWorkspaces)
  const projectGroups = useAppStore((s) => s.projectGroups)
  const effectiveHostId = hostId ?? LOCAL_EXECUTION_HOST_ID
  return useMemo(
    () =>
      pickPrimaryWorkspace(
        effectiveHostId,
        repos,
        worktreesByRepo,
        folderWorkspaces,
        projectGroups
      ),
    [effectiveHostId, repos, worktreesByRepo, folderWorkspaces, projectGroups]
  )
}

/** Enriches a starter pipeline's initial input with real company units (and local repo when workspace-aware). */
export function buildBlueprintStarterDefaultInput(args: {
  spec: BlueprintStarterPipelineSpec
  blueprintTitle: string
  departmentNames: readonly string[]
  primaryWorkspace: BlueprintPrimaryWorkspace | null
  t: BlueprintTranslateFn
}): string {
  const { spec, blueprintTitle, departmentNames, primaryWorkspace, t } = args
  const baseInput = t(spec.defaultInputValueKey, spec.defaultInputValueFallback).trim()
  const contextBits: string[] = []
  if (primaryWorkspace && isWorkspaceAwareBlueprint(spec.blueprintId)) {
    const branchSuffix = primaryWorkspace.branch ? ` (${primaryWorkspace.branch})` : ''
    contextBits.push(
      t('pelago.blueprints.prefillWorkspaceContext', 'Workspace: {{name}}{{branch}}', {
        name: primaryWorkspace.name,
        branch: branchSuffix
      })
    )
  }
  if (departmentNames.length > 0) {
    contextBits.push(
      t('pelago.blueprints.prefillOrgContext', 'Company "{{company}}" units: {{units}}', {
        company: blueprintTitle,
        units: departmentNames.slice(0, 5).join(' / ')
      })
    )
  }
  return contextBits.length > 0 ? `${baseInput}\n[${contextBits.join(' · ')}]` : baseInput
}

/** Runs post-blueprint activation preferences (09:00 daily briefing & optional first starter pipeline run). */
export async function applyWelcomeBlueprintActivation(args: {
  enableDailyBriefing: boolean
  runFirstStarter: boolean
  fabricNotReady: boolean
  firstPipelineId: string | undefined
  isSameHost: () => boolean
  saveDailyBriefing: () => Promise<unknown>
  runStarter: (pipelineId: string) => Promise<unknown>
  onActivationWarning?: (kind: 'briefing' | 'starter', err: unknown) => void
}): Promise<void> {
  if (args.enableDailyBriefing && args.isSameHost()) {
    try {
      await args.saveDailyBriefing()
    } catch (err) {
      args.onActivationWarning?.('briefing', err)
    }
  }
  if (args.runFirstStarter && !args.fabricNotReady && args.firstPipelineId && args.isSameHost()) {
    void args.runStarter(args.firstPipelineId).catch((err) => {
      if (args.isSameHost()) {
        args.onActivationWarning?.('starter', err)
      }
    })
  }
}
