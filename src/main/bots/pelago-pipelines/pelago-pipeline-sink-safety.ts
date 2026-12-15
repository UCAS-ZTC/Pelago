// Shared safe sink execution wrapper preserving non-fatal unpaired IM warnings while keeping ACL & sibling sink guarantees.
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineRemoteAgentStepNode
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerificationSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { PipelineNodeExecutorDeps, PipelineNodeRuntimeState } from './pelago-pipeline-signals'

const UNPAIRED_IM_ERROR_RE = /no enabled and paired im channels/i
const UNPAIRED_IM_WARNING =
  'Skipped notify_im sink: no IM channel is enabled and paired yet (pair Feishu or Telegram in IM Channels).'

export type PelagoPipelineSinkWarningRecord = {
  sinkKind: 'notify_im'
  skipped: true
  warning: string
}

/** Resolves effective artifact IDs & verification for post-step sinks, falling back to prior/run artifacts when a downstream step produces none. */
export function resolveSinkArtifactFallback(args: {
  stepArtifactIds: readonly string[]
  stepVerification: PelagoVerificationSummary | null
  priorArtifactIds: readonly string[]
  priorVerification: PelagoVerificationSummary | null
  runArtifactIds: readonly string[]
  cursorVerification?: PelagoVerificationSummary | null
}): { artifactIds: readonly string[]; verification: PelagoVerificationSummary | null } {
  if (args.stepArtifactIds.length > 0) {
    return { artifactIds: args.stepArtifactIds, verification: args.stepVerification }
  }
  if (args.priorArtifactIds.length > 0) {
    return {
      artifactIds: [...args.priorArtifactIds],
      verification: args.stepVerification ?? args.priorVerification
    }
  }
  return {
    artifactIds: [...args.runArtifactIds],
    verification: args.stepVerification ?? args.priorVerification ?? args.cursorVerification ?? null
  }
}

/** Runs post-step sinks, downgrading only unpaired `notify_im` errors to non-fatal warnings while preserving ACL errors and sibling sinks. */
export async function applyStepSinksSafely(
  deps: Pick<PipelineNodeExecutorDeps, 'applySinks'>,
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineAgentStepNode | PelagoPipelineRemoteAgentStepNode,
  evalRoot: Record<string, unknown>,
  artifactIds: readonly string[],
  verification: PelagoVerificationSummary | null
): Promise<{ messages: string[]; warnings: PelagoPipelineSinkWarningRecord[] }> {
  const sinks = node.sinks ?? []
  if (!sinks.some((sink) => sink.kind === 'notify_im')) {
    return {
      messages: await deps.applySinks(ctx, node, evalRoot, artifactIds, verification),
      warnings: []
    }
  }
  const messages: string[] = []
  const warnings: PelagoPipelineSinkWarningRecord[] = []
  for (const sink of sinks) {
    try {
      messages.push(
        ...(await deps.applySinks(ctx, { ...node, sinks: [sink] }, evalRoot, artifactIds, verification))
      )
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      if (sink.kind === 'notify_im' && UNPAIRED_IM_ERROR_RE.test(msg)) {
        warnings.push({ sinkKind: 'notify_im', skipped: true, warning: UNPAIRED_IM_WARNING })
        continue
      }
      throw error
    }
  }
  return { messages, warnings }
}
