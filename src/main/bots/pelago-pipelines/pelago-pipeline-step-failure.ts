// Preserves written files, code deliveries, and human-readable errors when a workflow agent step fails.
import { humanizeEmptyAnswerError } from '../../../shared/agent-session/lifecycle/empty-answer-guard'
import type { PelagoPipelineStepExecution } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { PipelinePauseSignal } from './pelago-pipeline-signals'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { collectHandoffModifiedFiles } from '../../native-chat/agent-session-wire/operations/pelago-provider-handoff-enrichment'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-structured-host'
import {
  collectPipelineStepCodeDelivery,
  type PelagoPipelineWorkspaceContext
} from './pelago-pipeline-workspace-binding'

export class PipelineStepFailureError extends Error {
  readonly output?: Record<string, unknown>
  readonly artifactIds: string[]
  readonly writtenFiles: string[]

  constructor(
    message: string,
    extra: {
      output?: Record<string, unknown>
      artifactIds?: string[]
      writtenFiles?: string[]
    } = {}
  ) {
    super(message)
    this.name = 'PipelineStepFailureError'
    this.output = extra.output
    this.artifactIds = extra.artifactIds ?? []
    this.writtenFiles = extra.writtenFiles ?? []
  }
}

async function collectSessionJournalWrittenFiles(
  runtime: OrcaRuntimeService,
  sessionId: string,
  vaultSecrets: readonly string[]
): Promise<string[]> {
  try {
    const host = getStructuredAgentSessionHost() ?? (await requireStructuredHost(runtime))
    const conv = await host.conversation(sessionId).catch(() => null)
    const snap = conv ? await conv.journal.reads.continuationContext().catch(() => null) : null
    if (!snap) {
      return []
    }
    return collectHandoffModifiedFiles(snap.items)
      .map((p) => scrubDirectToolText(p.trim(), vaultSecrets))
      .filter((p) => p.length > 0)
  } catch {
    return []
  }
}

/** Collects written files & artifacts before failing a delegation workflow step so work is never lost. */
export async function buildFailedPipelineStepError(args: {
  runtime: OrcaRuntimeService
  workspace?: PelagoPipelineWorkspaceContext | null
  hasWorkspaceOverride: boolean
  sessionId: string
  vaultSecrets: readonly string[]
  rawError: string
}): Promise<PipelineStepFailureError> {
  const { runtime, workspace, hasWorkspaceOverride, sessionId, vaultSecrets, rawError } = args
  const scrubbed = scrubDirectToolText(rawError.trim(), vaultSecrets)
  const message = humanizeEmptyAnswerError(scrubbed) || 'Step failed.'
  const codeDelivery = hasWorkspaceOverride
    ? await collectPipelineStepCodeDelivery({ workspace, sessionId, vaultSecrets }).catch(() => null)
    : null
  const sessionArtifacts = await runtime.pelagoArtifacts
    ?.list({ sessionId, limit: 20 })
    .catch(() => []) ?? []
  const journalFiles = await collectSessionJournalWrittenFiles(runtime, sessionId, vaultSecrets)
  const deliveryFiles = codeDelivery?.files.map((f) => f.path).filter(Boolean) ?? []
  const writtenFiles = [...new Set([...deliveryFiles, ...journalFiles])]
  const output: Record<string, unknown> = {
    ...(codeDelivery ? { codeDelivery } : {}),
    ...(writtenFiles.length > 0 ? { files: writtenFiles } : {})
  }
  return new PipelineStepFailureError(message, {
    ...(Object.keys(output).length > 0 ? { output } : {}),
    artifactIds: sessionArtifacts.map((a) => a.artifactId),
    writtenFiles
  })
}

/** Attaches preserved files/output/artifacts from a failed step onto the step record and run state. */
export function attachFailedPipelineStepDeliverables(
  error: unknown,
  stepRecord: { output: Record<string, unknown> | null; artifactIds: string[] },
  ctx: {
    stepsById: Record<string, Record<string, unknown>>
    run: { artifactIds: string[]; cursor: { lastAgentOutput?: Record<string, unknown> | null } }
  },
  nodeId: string
): void {
  if (!(error instanceof PipelineStepFailureError)) {
    return
  }
  if (error.output) {
    stepRecord.output = error.output
    ctx.stepsById[nodeId] = error.output
    ctx.run.cursor.lastAgentOutput = error.output
  }
  if (error.artifactIds.length > 0) {
    stepRecord.artifactIds = error.artifactIds
    for (const aid of error.artifactIds) {
      if (!ctx.run.artifactIds.includes(aid)) {
        ctx.run.artifactIds.push(aid)
      }
    }
  }
}

/** Settles and persists a failed or paused agent step record while preserving any written deliverables. */
export async function settleFailedPipelineStepRecord(args: {
  error: unknown
  stepRecord: PelagoPipelineStepExecution
  ctx: {
    signal: AbortSignal
    stepsById: Record<string, Record<string, unknown>>
    run: { artifactIds: string[]; cursor: { lastAgentOutput?: Record<string, unknown> | null } }
  }
  nodeId: string
  stepExecId: string
  finishedAt: number
  callsOfStep?: (stepExecId: string) => Record<string, unknown> | undefined
  saveStep: (record: PelagoPipelineStepExecution) => Promise<void>
}): Promise<unknown> {
  const { error, stepRecord, ctx, nodeId, stepExecId, finishedAt, callsOfStep, saveStep } = args
  const pauseSignal =
    error instanceof PipelinePauseSignal
      ? error
      : ctx.signal.aborted && ctx.signal.reason instanceof PipelinePauseSignal
        ? ctx.signal.reason
        : null
  stepRecord.status = pauseSignal ? 'canceled' : 'failed'
  stepRecord.errorMessage = pauseSignal
    ? pauseSignal.reason === 'owner_paused'
      ? 'Paused by owner'
      : (pauseSignal.approvalPrompt ?? pauseSignal.message)
    : error instanceof Error
      ? error.message
      : String(error)
  if (!pauseSignal) {
    attachFailedPipelineStepDeliverables(error, stepRecord, ctx, nodeId)
  }
  Object.assign(stepRecord, callsOfStep?.(stepExecId))
  stepRecord.finishedAt = finishedAt
  stepRecord.updatedAt = finishedAt
  await saveStep(stepRecord)
  return pauseSignal ?? error
}

/** Extracts written file paths attached to completed or failed workflow steps (codeDelivery + files). */
export function extractPipelineStepWrittenFiles(
  steps: readonly Pick<PelagoPipelineStepExecution, 'output'>[]
): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const push = (raw: unknown): void => {
    if (typeof raw !== 'string') {
      return
    }
    const trimmed = raw.trim()
    if (!trimmed || seen.has(trimmed)) {
      return
    }
    seen.add(trimmed)
    out.push(trimmed)
  }
  for (const step of steps) {
    const output = step.output
    if (!output || typeof output !== 'object') {
      continue
    }
    if (Array.isArray(output.files)) {
      for (const file of output.files) {
        push(file)
      }
    }
    const cd = output.codeDelivery as { files?: { path?: unknown }[] } | undefined
    if (cd && Array.isArray(cd.files)) {
      for (const file of cd.files) {
        push(file?.path)
      }
    }
  }
  return out
}
