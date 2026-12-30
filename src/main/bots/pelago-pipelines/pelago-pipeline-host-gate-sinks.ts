// Host gate evaluator and step sink applier wired into PelagoPipelineEngineDeps.
import { randomUUID } from 'node:crypto'
import { resolveDynamicOrgBotTarget } from '../../../shared/ztc-bots/pelago-org-tree'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  getDryRunArtifact,
  getDryRunArtifactSummaries
} from './pelago-pipeline-dryrun-artifacts'
import type { PelagoPipelineEngineDeps } from './pelago-pipeline-engine'
import { writePipelineSinkFile } from './pelago-pipeline-file-sink'
import { evaluatePipelineGate } from './pelago-pipeline-gates'
import {
  appendPipelineScopedMemory,
  resolvePipelineShellCwdRoots
} from './pelago-pipeline-host-wiring'
import { isUntrustedEventPipelineRun } from './pelago-pipeline-signals'
import { applyPipelineStepSinks } from './pelago-pipeline-sinks'
import { findMatterRequestGrant } from '../pelago-org/pelago-matter-request-grants'

export async function evaluateHostPipelineGate(
  runtime: OrcaRuntimeService,
  ctx: Parameters<PelagoPipelineEngineDeps['evaluateGate']>[0],
  node: Parameters<PelagoPipelineEngineDeps['evaluateGate']>[1],
  evalRoot: Parameters<PelagoPipelineEngineDeps['evaluateGate']>[2]
): ReturnType<PelagoPipelineEngineDeps['evaluateGate']> {
  const dryRunSkipShell = ctx.run.dryRunSinks && ctx.skipShellGates
  const isUntrustedEvent = isUntrustedEventPipelineRun(ctx.run)
  if (ctx.run.actsForOwner && !isUntrustedEvent) {
    const skipGrant = findMatterRequestGrant({
      pipelineRunId: ctx.run.runId,
      boundary: 'skip_step',
      targetKind: 'pipeline_gate',
      canonicalTarget: `${ctx.run.runId}:${node.id}`
    })
    // Owner-configured human_approval and grounding gates only accept owner-approved skip grants.
    const requiresOwnerGrant = node.gate.kind === 'human_approval' || node.gate.kind === 'grounding'
    if (skipGrant && (!requiresOwnerGrant || skipGrant.approvedByBotId === null)) {
      return {
        gateKind: node.gate.kind,
        passed: true,
        skipped: true,
        reason: `Skipped under approved exception (${skipGrant.proposalId}).`,
        evaluatedAt: Date.now()
      }
    }
  }
  if (node.gate.kind === 'shell' && (!ctx.run.actsForOwner || isUntrustedEvent) && !dryRunSkipShell) {
    return {
      gateKind: 'shell',
      passed: false,
      reason:
        'Shell gates require trusted owner provenance and cannot run during external or untrusted event triggers.',
      evaluatedAt: Date.now()
    }
  }
  const allowInputOverride =
    ctx.run.triggerKind === 'owner' &&
    ctx.run.provenance === 'owner' &&
    ctx.run.actsForOwner &&
    ctx.run.initiatedByBotId === null &&
    !isUntrustedEvent
  const effectiveWorktreeId = ctx.workspace?.effectiveWorktreeId ?? ctx.run.worktreeId
  const snapshotRootOverride = ctx.workspace?.isFolderSnapshot ? ctx.workspace.path : undefined
  const cwdRoots =
    node.gate.kind === 'shell'
      ? await resolvePipelineShellCwdRoots(
          runtime,
          effectiveWorktreeId,
          isUntrustedEvent ? 'event' : ctx.run.triggerKind,
          snapshotRootOverride
        )
      : undefined
  return evaluatePipelineGate(
    {
      getArtifact: async (id) =>
        (ctx.run.dryRunSinks ? getDryRunArtifact(ctx.run.runId, id) : null) ??
        runtime.pelagoArtifacts.get(id, true),
      getManyArtifactSummaries: async (ids) => {
        if (!ctx.run.dryRunSinks) {
          return runtime.pelagoArtifacts.getManySummaries(ids)
        }
        const inMem = getDryRunArtifactSummaries(ctx.run.runId, ids)
        const hitIds = new Set(inMem.map((a) => a.artifactId))
        const missing = ids.filter((id) => !hitIds.has(id))
        const fromDb =
          missing.length > 0 ? await runtime.pelagoArtifacts.getManySummaries(missing) : []
        return [...inMem, ...fromDb]
      },
      checkSourceFreshness: (art) => runtime.pelagoArtifacts.checkSourceFreshness(art)
    },
    {
      gate: node.gate,
      evalRoot,
      prevStepArtifactIds: ctx.lastArtifactIds,
      runArtifactIds: ctx.run.artifactIds,
      runId: ctx.run.runId,
      fallbackCwd: cwdRoots?.fallbackCwd,
      allowedRoots: cwdRoots?.allowedRoots,
      dryRunSkipShell,
      allowInputOverride,
      snapshotSourcePath: ctx.workspace?.isFolderSnapshot ? ctx.workspace.sourcePath : null
    }
  )
}

export async function applyHostPipelineSinks(
  runtime: OrcaRuntimeService,
  ctx: Parameters<PelagoPipelineEngineDeps['applySinks']>[0],
  node: Parameters<PelagoPipelineEngineDeps['applySinks']>[1],
  evalRoot: Parameters<PelagoPipelineEngineDeps['applySinks']>[2],
  stepArtifactIds: Parameters<PelagoPipelineEngineDeps['applySinks']>[3],
  stepVerification: Parameters<PelagoPipelineEngineDeps['applySinks']>[4]
): ReturnType<PelagoPipelineEngineDeps['applySinks']> {
  const departments = runtime.pelagoOrg.listDepartmentsCached()
  return applyPipelineStepSinks(
    {
      botCards: runtime.botCards,
      resolveBotId: (selector) =>
        resolveDynamicOrgBotTarget(
          runtime.bots.list(),
          selector,
          ctx.run.initiatedByBotId,
          departments
        )?.id ?? null,
      appendSharedMemory: (mem) => appendPipelineScopedMemory(runtime, ctx.run, mem),
      notifyIm: async (im) => {
        if (!ctx.run.actsForOwner) {
          throw new Error('Only owner-authorized pipeline runs can push IM notifications.')
        }
        const now = Date.now()
        return runtime.imBridge.notifyOwnerIm({
          channels: im.channels,
          title: im.title,
          message: im.message,
          severity: im.severity,
          event: {
            eventId: `pipe_im_${ctx.run.runId}_${randomUUID().slice(0, 8)}`,
            type: 'pipeline.step.completed',
            source: `pipeline:${ctx.run.pipelineId}`,
            occurredAt: now,
            correlationId: ctx.run.correlationId,
            rootKey: ctx.run.runId,
            depth: ctx.run.pipelineDepth,
            subject: ctx.run.runId,
            payload: { runId: ctx.run.runId, pipelineId: ctx.run.pipelineId },
            result: { ok: true }
          }
        })
      },
      writeFile: (fileSink) =>
        writePipelineSinkFile({
          runtime,
          worktreeId: ctx.workspace?.effectiveWorktreeId ?? ctx.run.worktreeId,
          workspaceRootOverride: ctx.workspace?.isFolderSnapshot
            ? ctx.workspace.path
            : undefined,
          actsForOwner: ctx.run.actsForOwner,
          relativePath: fileSink.relativePath,
          content: fileSink.content,
          mode: fileSink.mode
        })
    },
    {
      sinks: node.sinks ?? [],
      evalRoot,
      pipelineName: ctx.definition.name,
      stepTitle: node.title,
      stepArtifactIds,
      stepVerification,
      dryRunSinks: ctx.run.dryRunSinks,
      actsForOwner: ctx.run.actsForOwner,
      initiatedByBotId: ctx.run.initiatedByBotId
    }
  )
}
