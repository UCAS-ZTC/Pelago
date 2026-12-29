// What saving a workflow would reach, for the one gate that decides who may propose it. Used by every way a
// workflow is handed in, so that none of them asks less than another.
import type {
  PelagoPipelineDefinition,
  PelagoPipelineSchedule,
  PelagoPipelineSequenceNode
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { PelagoGovernanceRequest } from '../pelago-org/pelago-governance-gate'
import {
  analyzePipelineSecurityScope,
  isReferencedByScheduledPipeline,
  isReferencedByTrustedToolEventRule,
  type PipelineTransitiveSecurityScope
} from './pelago-pipeline-security-scope'

export type PipelineUpsertScope = {
  hasShell: boolean
  hasWriteFile: boolean
  hasIm: boolean
  hasSharedSink: boolean
  hasSubpipeline: boolean
  hasRemote: boolean
  hasUnresolvedSub: boolean
  hasSchedule: boolean
  request: PelagoGovernanceRequest
}

export async function pipelineUpsertScope(
  runtime: OrcaRuntimeService,
  input: {
    allDefs: readonly PelagoPipelineDefinition[]
    pipelineId: string
    rootNode: PelagoPipelineSequenceNode
    schedule: PelagoPipelineSchedule | null
    existing: PelagoPipelineDefinition | null
    ownerBotId: string | null
  }
): Promise<PipelineUpsertScope> {
  const { allDefs, pipelineId, existing } = input
  const next = analyzePipelineSecurityScope(allDefs, input.rootNode, pipelineId)
  const prev = existing ? analyzePipelineSecurityScope(allDefs, existing.rootNode, pipelineId) : null
  const either = (read: (scope: PipelineTransitiveSecurityScope) => boolean): boolean =>
    read(next) || Boolean(prev && read(prev))
  const eventRules = existing
    ? await Promise.resolve(runtime.ztcEvents?.engine?.listRules?.()).catch(() => null)
    : []
  const scope = {
    hasShell: either((entry) => entry.hasShell),
    hasWriteFile: either((entry) => entry.hasWriteFile),
    hasIm: either((entry) => entry.hasIm),
    hasSharedSink: either((entry) => entry.hasSharedSink),
    hasSubpipeline: either((entry) => entry.hasSubpipeline),
    hasRemote: either((entry) => entry.hasRemote),
    hasUnresolvedSub: either((entry) => entry.unresolvedChildIds.length > 0),
    hasSchedule: Boolean(
      input.schedule ||
      (existing &&
        (existing.schedule ||
          isReferencedByScheduledPipeline(allDefs, pipelineId) ||
          (await runtime.pelagoA2a?.isPipelineExposed?.(allDefs, pipelineId)) ||
          !eventRules ||
          isReferencedByTrustedToolEventRule(eventRules, allDefs, pipelineId)))
    )
  }
  return {
    ...scope,
    request: {
      action: 'pipeline.upsert',
      pipelineContainsShell: scope.hasShell,
      pipelineContainsWriteFile: scope.hasWriteFile,
      pipelineContainsImSink: scope.hasIm,
      pipelineContainsSharedSink: scope.hasSharedSink,
      pipelineContainsSchedule: scope.hasSchedule,
      pipelineContainsSubpipeline: scope.hasSubpipeline,
      pipelineContainsRemoteAgent: scope.hasRemote,
      pipelineHasUnresolvedSubpipeline: scope.hasUnresolvedSub,
      pipelineOwnerBotId: input.ownerBotId,
      pipelineExistingOwnerBotId: existing ? existing.ownerBotId : undefined,
      pipelineBotTargets: [...new Set([...next.botTargets, ...(prev?.botTargets ?? [])])]
    }
  }
}
