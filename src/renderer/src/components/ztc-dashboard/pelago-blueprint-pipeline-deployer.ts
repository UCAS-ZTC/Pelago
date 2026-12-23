// Idempotent deployer for Pelago AI Company Blueprint starter SOP pipelines.
import {
  listPelagoPipelines,
  upsertPelagoPipeline,
  type PelagoPipelinesRpcTarget
} from '../pelago-pipelines/pelago-pipelines-client'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoPipelineSequenceNode } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { findChiefBot } from '../../../../shared/ztc-bots/pelago-org-tree'
import {
  findMatchingStarterBot,
  type BlueprintTranslateFn
} from './pelago-blueprint-role-deployer'
import {
  BLUEPRINT_STARTER_ROLES,
  type BlueprintStarterRoleSpec
} from './pelago-blueprint-starter-roles'
import { BLUEPRINT_STARTER_PIPELINES } from './pelago-blueprint-starter-pipelines'
import {
  buildBlueprintStarterDefaultInput,
  type BlueprintPrimaryWorkspace
} from './pelago-blueprint-context'
import type { PelagoCompanyBlueprint, PelagoCompanyBlueprintId } from './pelago-company-blueprints'

function resolveStepBotTarget(
  roleId: string | '$chief',
  blueprintId: PelagoCompanyBlueprintId,
  botIdByRoleId: Readonly<Record<string, string>>,
  idBySpecId: ReadonlyMap<string, string> | undefined,
  liveBots: readonly Bot[],
  t: BlueprintTranslateFn
): string {
  if (roleId === '$chief') {
    const chief = findChiefBot(liveBots, { activeOnly: true }) ?? findChiefBot(liveBots)
    return chief ? '$chief' : (liveBots.find((b) => !b.paused)?.id ?? '$chief')
  }
  const direct = botIdByRoleId[roleId]
  if (direct) {
    return direct
  }
  const spec: BlueprintStarterRoleSpec | undefined = BLUEPRINT_STARTER_ROLES[blueprintId]?.find(
    (item) => item.roleId === roleId
  )
  if (spec) {
    const resolvedDeptId = spec.deptId ? (idBySpecId?.get(spec.deptId) ?? null) : null
    const matched = findMatchingStarterBot(spec, resolvedDeptId, liveBots, t)
    if (matched) {
      return matched.id
    }
  }
  return '$chief'
}

export async function deployBlueprintStarterPipelines(params: {
  blueprint: PelagoCompanyBlueprint
  target: PelagoPipelinesRpcTarget
  liveBots: readonly Bot[]
  botIdByRoleId: Readonly<Record<string, string>>
  idBySpecId?: ReadonlyMap<string, string>
  departmentNames?: readonly string[]
  primaryWorkspace?: BlueprintPrimaryWorkspace | null
  t: BlueprintTranslateFn
  isSameHost: () => boolean
}): Promise<{
  createdPipelinesCount: number
  skippedPipelinesCount: number
  deployedPipelineIds: string[]
}> {
  const specs = BLUEPRINT_STARTER_PIPELINES[params.blueprint.id] ?? []
  if (specs.length === 0 || !params.isSameHost()) {
    return { createdPipelinesCount: 0, skippedPipelinesCount: 0, deployedPipelineIds: [] }
  }
  let existingIds: Set<string>
  try {
    const res = await listPelagoPipelines(params.target, false)
    existingIds = new Set(res.pipelines.map((p) => p.pipelineId))
  } catch {
    return { createdPipelinesCount: 0, skippedPipelinesCount: 0, deployedPipelineIds: [] }
  }

  let createdPipelinesCount = 0
  let skippedPipelinesCount = 0
  const deployedPipelineIds: string[] = []
  const blueprintTitle = params.t(params.blueprint.titleKey, params.blueprint.titleFallback).trim()
  for (const spec of specs) {
    if (!params.isSameHost()) {
      break
    }
    if (existingIds.has(spec.pipelineId)) {
      skippedPipelinesCount += 1
      deployedPipelineIds.push(spec.pipelineId)
      continue
    }
    const cardTitle = params.t(spec.cardTitleKey, spec.cardTitleFallback).trim()
    const pipelineName = params.t(spec.nameKey, spec.nameFallback).trim()
    const rootNode: PelagoPipelineSequenceNode = {
      id: 'root',
      kind: 'sequence',
      steps: spec.steps.map((step, index) => {
        const isLast = index === spec.steps.length - 1
        const workspaceGrounded = Boolean(spec.bindWorkspace && params.primaryWorkspace)
        const basePrompt = params.t(step.promptKey, step.promptFallback)
        const workspaceNote = params.t(
          'pelago.blueprints.pipelines.workspaceGroundedNote',
          'Note: A real local workspace is linked to this workflow. Inspect key workspace files (such as README, project manifest, or recent source layout) before writing your summary so every finding is grounded in actual project files.'
        )
        const promptTemplate = workspaceGrounded
          ? `${basePrompt}\n\n${workspaceNote}`
          : basePrompt
        return {
          id: step.id,
          kind: 'agent_step' as const,
          title: params.t(step.titleKey, step.titleFallback).trim(),
          botTarget: resolveStepBotTarget(
            step.roleId,
            params.blueprint.id,
            params.botIdByRoleId,
            params.idBySpecId,
            params.liveBots,
            params.t
          ),
          executionMode: workspaceGrounded ? ('delegation' as const) : ('auto' as const),
          personaMode: 'inherit' as const,
          tier: step.tier,
          outputMode: 'text' as const,
          promptTemplate,
          ...(isLast
            ? {
                sinks: [
                  {
                    kind: 'upsert_card' as const,
                    cardId: spec.cardId,
                    shared: true,
                    titleTemplate: cardTitle,
                    subtitleTemplate: pipelineName,
                    statusTemplate: 'ok',
                    markdownTemplate: '{{prev.summary}}',
                    tags: [...spec.tags]
                  }
                ]
              }
            : {})
        }
      })
    }
    try {
      const res = await upsertPelagoPipeline(
        {
          pipelineId: spec.pipelineId,
          name: pipelineName,
          description: params.t(spec.descKey, spec.descFallback).trim(),
          enabled: true,
          rootNode,
          ...(spec.bindWorkspace && params.primaryWorkspace
            ? { defaultWorktreeId: params.primaryWorkspace.worktreeId }
            : {}),
          defaultState: {
            [spec.defaultInputKey]: buildBlueprintStarterDefaultInput({
              spec,
              blueprintTitle,
              departmentNames: params.departmentNames ?? [],
              primaryWorkspace: params.primaryWorkspace ?? null,
              t: params.t
            })
          },
          ...(spec.schedule ? { schedule: spec.schedule } : {})
        },
        params.target
      )
      if (res.pipeline || res.proposed) {
        createdPipelinesCount += 1
      }
      if (res.pipeline) {
        deployedPipelineIds.push(spec.pipelineId)
      }
    } catch {
      // Non-fatal: departments and starter employees already succeeded.
    }
  }
  return { createdPipelinesCount, skippedPipelinesCount, deployedPipelineIds }
}
