// Lifecycle helpers binding `pelago-model-subrun.ts` to persistent subrun tracking, abort, and wake delivery.
import { randomUUID } from 'node:crypto'
import { inferLocalTaskHint } from '../../../shared/ztc-bots/pelago-model-policy-hints'
import type { PelagoModelSubrunRecord } from '../../../shared/ztc-bots/pelago-model-subrun-types'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-structured-host'
import type { ModelRouteResolution } from './pelago-model-router'
import {
  appendCallerSubrunNotice,
  sanitizeUntrustedSubrunText,
  stopSubrunIfTimedOut,
  waitForSubrunCompletion
} from './pelago-model-subrun-io'
import { formatSubrunModelTag } from './pelago-model-subrun-http'
import {
  registerSubrunRecord,
  settleSubrunRecord
} from './pelago-model-subrun-registry'
import type { BotModelSubrunInput, BotModelSubrunResult } from './pelago-model-subrun-slots'
import { deliverOrWakeSettledSubrunBatch } from './pelago-model-subrun-wake'
import { recordSubrunModelUsageSafe } from './pelago-model-usage-recorder'

export function inferSubAgentTaskKind(prompt: string): 'delegation_code' | 'delegation_general' {
  const specialty = inferLocalTaskHint({ text: prompt })?.specialty
  return specialty === 'coding' || specialty === 'debugging'
    ? 'delegation_code'
    : 'delegation_general'
}

export async function waitAndStopSubrunChild(
  runtime: OrcaRuntimeService,
  sessionId: string,
  timeoutMs: number,
  signal?: AbortSignal
) {
  const done = await waitForSubrunCompletion(runtime, sessionId, timeoutMs, signal)
  await stopSubrunIfTimedOut(runtime, sessionId, done.status)
  return done
}

async function resolveCallerTurnId(
  runtime: OrcaRuntimeService,
  callerSessionId: string | undefined
): Promise<string | null> {
  if (!callerSessionId) {
    return null
  }
  const host = await requireStructuredHost(runtime).catch(() => null)
  const conv = host ? await host.conversation(callerSessionId).catch(() => null) : null
  const turn = conv ? await conv.journal.reads.newestTurn().catch(() => null) : null
  return turn?.turnId ?? null
}

export async function startTrackedSubrun(args: {
  runtime: OrcaRuntimeService
  input: BotModelSubrunInput
  decision: ModelRouteResolution
  childSessionId: string
  startedAt: number
}): Promise<{ runId: string; batchKey: string | null; controller: AbortController }> {
  const { runtime, input, decision, childSessionId, startedAt } = args
  const runId = `msub_${randomUUID().replace(/-/g, '').slice(0, 12)}`
  const callerTurnId = await resolveCallerTurnId(runtime, input.callerSessionId)
  const batchKey = input.callerSessionId
    ? `${input.callerSessionId}:${callerTurnId ?? 'turn'}`
    : null
  const controller = new AbortController()
  const cleanPrompt = sanitizeUntrustedSubrunText(input.prompt)
  const promptPreview =
    cleanPrompt.length <= 200 ? cleanPrompt : `${sliceAtCodeUnitLimit(cleanPrompt, 200).trim()}…`
  const record: PelagoModelSubrunRecord = {
    runId,
    botId: input.bot.id,
    callerSessionId: input.callerSessionId ?? null,
    callerTurnId,
    batchKey,
    childSessionId,
    asyncMode: input.async === true,
    actsForOwner: input.actsForOwner,
    agent: decision.agent,
    providerId: decision.providerId ?? null,
    model: decision.model ?? null,
    tier: decision.tier,
    specialty: decision.specialty ?? null,
    promptPreview,
    status: 'running',
    summary: null,
    modifiedFiles: [],
    errorMessage: null,
    deliveryState: input.async ? 'pending' : 'none',
    startedAt,
    settledAt: null,
    updatedAt: startedAt
  }
  await registerSubrunRecord(record, controller)
  return { runId, batchKey, controller }
}

export async function finishTrackedSubrun(args: {
  runtime: OrcaRuntimeService
  runId: string
  batchKey: string | null
  input: BotModelSubrunInput
  result: BotModelSubrunResult
}): Promise<void> {
  const { runtime, runId, batchKey, input, result } = args
  const status = result.status === 'started' ? 'failed' : result.status
  const settled = await settleSubrunRecord(runId, {
    status,
    summary: result.summary ?? null,
    modifiedFiles: result.modifiedFiles ?? [],
    errorMessage: status === 'completed' ? null : (result.summary ?? `Subtask ${status}.`),
    childSessionId: result.sessionId,
    agent: result.agent,
    providerId: result.providerId ?? null,
    model: result.model ?? null,
    tier: result.tier
  })
  if (input.async) {
    if (settled?.status !== 'canceled' && input.callerSessionId && batchKey) {
      await deliverOrWakeSettledSubrunBatch(runtime, input.callerSessionId, batchKey)
    }
    return
  }
  const filesHint =
    result.modifiedFiles && result.modifiedFiles.length > 0
      ? ` · ${result.modifiedFiles.length} files`
      : ''
  const escalated = result.escalatedFrom ? ' · escalated' : ''
  await appendCallerSubrunNotice(
    runtime,
    input.callerSessionId,
    `[Model subtask ${status}${escalated}] ${formatSubrunModelTag(result)}${filesHint}`,
    result.summary
  )
}

export async function failTrackedAsyncSubrun(args: {
  runtime: OrcaRuntimeService
  runId: string
  batchKey: string | null
  input: BotModelSubrunInput
  decision: ModelRouteResolution
  errorMessage: string
}): Promise<void> {
  const { runtime, runId, batchKey, input, errorMessage } = args
  const settled = await settleSubrunRecord(runId, {
    status: 'failed',
    summary: errorMessage,
    errorMessage
  })
  if (settled?.status !== 'canceled' && input.callerSessionId && batchKey) {
    await deliverOrWakeSettledSubrunBatch(runtime, input.callerSessionId, batchKey)
  }
}

export function launchDetachedAsyncSubrun(args: {
  run: () => Promise<unknown>
  releaseSlot: () => void
  runtime: OrcaRuntimeService
  runId: string
  batchKey: string | null
  input: BotModelSubrunInput
  decision: ModelRouteResolution
  childSessionId: string
  inputChars: number
}): void {
  const { run, releaseSlot, runtime, runId, batchKey, input, decision, childSessionId, inputChars } =
    args
  void run()
    .catch(async (err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Unexpected subrun monitor error.'
      await recordSubrunModelUsageSafe({
        bot: input.bot,
        sessionId: childSessionId,
        agent: decision.agent,
        model: decision.model,
        tier: decision.tier,
        inputChars,
        outputChars: 0,
        isOwner: input.isOwner
      })
      await failTrackedAsyncSubrun({
        runtime,
        runId,
        batchKey,
        input,
        decision,
        errorMessage: msg
      }).catch(() => undefined)
    })
    .finally(releaseSlot)
}
