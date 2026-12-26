// Live RPC method `bots.org.hotspotTeamProposal` wiring 30-day Git Hotspot Team Builder into Pelago Org.
import { stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { PelagoHotspotTeamProposalParams } from '../../../../shared/ztc-bots/pelago-hotspot-team-contract'
import type { PelagoRoutableTier } from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  buildWorkspaceHotspotTeamProposal,
  classifyModelFamily,
  type ModelCandidateRef
} from '../../../bots/pelago-hotspot-team'
import { collectRuntimeRegisteredNonBotWorkspaces } from '../../../bots/pelago-registered-workspaces'
import { getHostModelFabricService } from '../../../model-fabric/model-fabric-runtime-service'
import { windowsFsPath } from '../../../wsl/filesystem/wsl-unc-drive-fs-path'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertHumanOwner } from './bots-caller-gates'

function inferTierForModel(modelId: string): PelagoRoutableTier {
  const lower = modelId.toLowerCase()
  if (/(?:opus|gpt-5|o1|o3|pro|r1|max|ultra|frontier)/.test(lower)) {
    return 'frontier'
  }
  if (/(?:mini|flash|haiku|nano|lite|8b|7b|small|fast)/.test(lower)) {
    return 'economy'
  }
  return 'balanced'
}

async function readConfiguredModelCandidates(): Promise<ModelCandidateRef[]> {
  try {
    const store = getHostModelFabricService().store
    const snapshot = await store.listProviders()
    const out: ModelCandidateRef[] = []
    for (const provider of snapshot.providers) {
      if (!provider.enabled) {
        continue
      }
      for (const model of provider.models.slice(0, 4)) {
        const modelId = model.id
        if (!modelId) {
          continue
        }
        out.push({
          providerId: provider.id,
          modelId,
          tier: inferTierForModel(modelId),
          family: classifyModelFamily(modelId, provider.id)
        })
      }
    }
    return out
  } catch {
    return []
  }
}

export const PELAGO_ORG_HOTSPOT_TEAM_METHOD = defineMethod({
  name: 'bots.org.hotspotTeamProposal',
  permission: 'workspace',
  params: PelagoHotspotTeamProposalParams,
  handler: async (params, context) => {
    assertHumanOwner(
      context,
      'Only the human owner can scan Git history and generate a hotspot team proposal.'
    )
    const registered = await collectRuntimeRegisteredNonBotWorkspaces(context.runtime).catch(() => [])
    let workspaceDir = params.workspaceDir?.trim()
    if (workspaceDir) {
      if (!isAbsolute(workspaceDir)) {
        throw new InvalidArgumentError('workspaceDir must be an absolute path.')
      }
      workspaceDir = resolve(windowsFsPath(workspaceDir))
      const info = await stat(workspaceDir).catch(() => null)
      if (!info?.isDirectory()) {
        throw new InvalidArgumentError(`Workspace directory not found: ${workspaceDir}`)
      }
    } else {
      const preferred =
        registered.find((w) => w.kind === 'worktree' || w.kind === 'repo') ?? registered[0]
      if (!preferred) {
        throw new InvalidArgumentError(
          'No registered local Git workspace found. Open a repository or pass workspaceDir.'
        )
      }
      workspaceDir = preferred.rootPath
    }

    const availableModels = await readConfiguredModelCandidates()
    const proposal = await buildWorkspaceHotspotTeamProposal({
      workspaceDir,
      availableModels: availableModels.length > 0 ? availableModels : undefined,
      windowDays: params.windowDays ?? 30,
      maxModules: params.maxModules ?? 4
    })
    return {
      workspaceDir,
      availableWorkspaces: registered.map((w) => ({
        worktreeId: w.worktreeId,
        name: w.name,
        rootPath: w.rootPath,
        kind: w.kind
      })),
      proposal
    }
  }
})
