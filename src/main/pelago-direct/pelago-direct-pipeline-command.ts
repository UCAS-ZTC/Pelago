// Zero-token desktop `/pipeline` slash command handler for Pelago Direct desktop-host owner sessions.
import type { AgentJournalTurnScope } from '../../shared/agent-session/journal/agent-session-journal-turn-scope'
import { chatPaneKey } from '../../shared/agent-session/view/structured-agent-session-projection'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import type { NativeChatBlock } from '../../shared/native-chat/native-chat-types'
import {
  PIPELINE_SLASH_USAGE_TEXT,
  parsePipelineSlashCommand,
  sanitizePipelineInlineText
} from '../../shared/ztc-bots/pelago-pipeline-slash-parser'
import type { StructuredAgentSessionEventSink } from '../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { isTurnRecorded } from '../bots/bot-turn-recorded'
import { readBotTurn } from '../runtime/rpc/methods/orchestration/messaging/bot-recipient'
import { withDirectBotTokenSecret } from './pelago-direct-bot-token'
import type { PelagoDirectCollabServices } from './pelago-direct-collab-types'
import type { buildDirectJournalIdentity } from './pelago-direct-journal-input'
import { emitPelagoDirectLocalReplyTurn } from './pelago-direct-local-commands'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import {
  formatPipelineListReply,
  formatPipelineRunStatusReply,
  resolveAllowedActivePipelineWorkspaceId,
  resolvePipelineBySelector
} from './pelago-direct-pipeline-format'

export type DirectPipelineMessageBody = {
  blocks: readonly NativeChatBlock[]
  typedBy?: { by: string }
  from?: unknown
  origin?: unknown
  asker?: unknown
  automationRun?: unknown
  memorySource?: unknown
}

export function isPelagoDirectPipelineCommand(
  text: string,
  body: DirectPipelineMessageBody
): boolean {
  if (
    body.typedBy?.by !== 'host' ||
    body.from !== undefined ||
    body.origin !== undefined ||
    body.asker !== undefined ||
    body.automationRun !== undefined ||
    body.memorySource !== undefined
  ) {
    return false
  }
  return parsePipelineSlashCommand(text) !== null && !body.blocks.some((b) => b.type === 'image-ref')
}

export async function runPelagoDirectLocalPipelineTurn(args: {
  sessionId: string
  workspaceId: string | null
  turnId: string
  turnIdentity: ReturnType<typeof buildDirectJournalIdentity>
  turnScope: AgentJournalTurnScope
  userItemId: string
  startedAt: number
  requestedAt: number
  text: string
  botToolsToken?: string
  signal?: AbortSignal
  sink: StructuredAgentSessionEventSink
  readActsForOwner?: () => boolean
  pelagoDirectCollab?: PelagoDirectCollabServices
  isEnded: () => boolean
  onDone: () => void
}): Promise<void> {
  const emit = (replyText: string) => {
    if (!args.isEnded()) {
      emitPelagoDirectLocalReplyTurn({
        sessionId: args.sessionId, turnId: args.turnId, turnIdentity: args.turnIdentity,
        turnScope: args.turnScope, userItemId: args.userItemId, startedAt: args.startedAt,
        requestedAt: args.requestedAt, sink: args.sink, replyText, itemPrefix: 'pd-pipe'
      })
    }
  }
  try {
    if (args.signal?.aborted) {
      emit('Pipeline command canceled.')
    } else if (
      args.readActsForOwner?.() === false ||
      args.pelagoDirectCollab?.hasActivePipelineSession?.(args.sessionId) === true
    ) {
      emit('`/pipeline` commands are only allowed in direct desktop owner sessions.')
    } else if (!args.pelagoDirectCollab?.executeOwnerPipelineSlashCommand) {
      emit('SOP Pipelines are unavailable on this host.')
    } else {
      const res = await args.pelagoDirectCollab.executeOwnerPipelineSlashCommand({
        sessionId: args.sessionId, workspaceId: args.workspaceId,
        rawText: args.text, turnId: args.turnId, botToolsToken: args.botToolsToken
      })
      emit(res.replyText)
    }
  } catch (err) {
    const msg = sanitizePipelineInlineText(err instanceof Error ? err.message : String(err), 180)
    emit(`Pipeline command failed: ${msg}`)
  } finally {
    args.onDone()
  }
}

export async function executeOwnerPipelineSlashCommand(args: {
  runtime: OrcaRuntimeService
  sessionId: string
  workspaceId: string | null
  rawText: string
  /** The turn the command opened; the check of who typed it must read this one. */
  turnId?: string
  botToolsToken?: string
}): Promise<{ replyText: string; startedRunId?: string }> {
  const { runtime, sessionId, workspaceId, rawText, botToolsToken } = args
  const baseSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const secrets = withDirectBotTokenSecret(baseSecrets, botToolsToken)
  const scrub = (text: string): string => scrubDirectToolText(text, secrets)

  try {
    const parsed = parsePipelineSlashCommand(rawText)
    if (!parsed) {
      return { replyText: PIPELINE_SLASH_USAGE_TEXT }
    }
    if (!runtime.pelagoPipelines) {
      return { replyText: 'SOP Pipelines are unavailable on this host.' }
    }
    if (
      isBotGroupMemberSession(sessionId) ||
      runtime.lookAround.botOfLook(sessionId) !== null ||
      runtime.lookAround.botOfTidyUp(sessionId) !== null ||
      runtime.getExternalConversationSeam()?.replyTarget(chatPaneKey(sessionId)) != null ||
      runtime.pelagoPipelines.hasActivePipelinesForSession?.(sessionId) === true ||
      runtime.pelagoPipelines.isIsolatedWorktreeSession?.(sessionId) === true ||
      (await runtime.pelagoPipelines.findActiveStepBySession(sessionId)) !== null
    ) {
      return { replyText: '`/pipeline` commands are only allowed in direct desktop owner sessions.' }
    }
    if (args.turnId !== undefined && !(await isTurnRecorded(runtime, sessionId, args.turnId))) {
      return { replyText: '`/pipeline` commands must be typed directly by the desktop owner.' }
    }
    const { turn } = await readBotTurn(runtime, runtime.getOrchestrationDb(), sessionId)
    if (
      turn.typedByOwner !== true ||
      turn.typedByAnother === true ||
      turn.readBack === true ||
      turn.automationRun === true ||
      turn.actingOnRequestId !== null
    ) {
      return { replyText: '`/pipeline` commands must be typed directly by the desktop owner.' }
    }

    const host = runtime.pelagoPipelines
    if (parsed.action === 'list') {
      const [pipes, runs] = await Promise.all([host.listDefinitions(false), host.listRuns({ limit: 5 })])
      return { replyText: scrub(formatPipelineListReply(pipes, runs)) }
    }
    if (parsed.action === 'run') {
      if (!parsed.parsed.ok) {
        return { replyText: scrub(`${parsed.parsed.error}\n${PIPELINE_SLASH_USAGE_TEXT}`) }
      }
      const defs = await host.listDefinitions(false)
      const resolved = resolvePipelineBySelector(defs, parsed.parsed.pipelineId)
      if ('error' in resolved) {
        return { replyText: scrub(resolved.error) }
      }
      if (!resolved.def.enabled) {
        return { replyText: scrub(`Pipeline **${sanitizePipelineInlineText(resolved.def.name, 64)}** is disabled.`) }
      }
      const activeWorktreeId = await resolveAllowedActivePipelineWorkspaceId(runtime, workspaceId)
      const boundWorktreeId = activeWorktreeId ?? resolved.def.defaultWorktreeId ?? null
      const run = await host.engine.startRun({
        pipelineId: resolved.def.pipelineId, input: parsed.parsed.input, worktreeId: boundWorktreeId,
        triggerKind: 'owner', provenance: 'owner', actsForOwner: true, dryRunSinks: false, modelOverrides: []
      })
      const argCount = Object.keys(parsed.parsed.input).length
      const details = [argCount > 0 ? `${argCount} input arg(s)` : '', boundWorktreeId ? 'workspace bound' : '']
        .filter(Boolean)
        .join(' · ')
      return {
        startedRunId: run.runId,
        replyText: scrub(
          `Started pipeline **${sanitizePipelineInlineText(run.pipelineName, 64)}** · Run \`${sanitizePipelineInlineText(run.runId, 48)}\` (${sanitizePipelineInlineText(run.status, 24)})${details ? ` · ${details}` : ''}\nCheck live progress with \`/pipeline status ${sanitizePipelineInlineText(run.runId, 48)}\` or in **Automations → Pipelines**.`
        )
      }
    }
    if (parsed.action === 'status') {
      if (!parsed.runId) {
        const runs = await host.listRuns({ limit: 5 })
        if (runs.length === 0) {
          return { replyText: 'No pipeline runs recorded yet.' }
        }
        return {
          replyText: scrub([
            '**Recent Pipeline Runs**:',
            ...runs.map((r) => `- \`${sanitizePipelineInlineText(r.runId, 48)}\` [${sanitizePipelineInlineText(r.status, 24)}] **${sanitizePipelineInlineText(r.pipelineName, 48)}** ($${r.totalCostUsd.toFixed(4)})`)
          ].join('\n'))
        }
      }
      const run = await host.getRun(parsed.runId)
      if (!run) {
        return { replyText: scrub(`Pipeline run not found: \`${sanitizePipelineInlineText(parsed.runId, 48)}\`.`) }
      }
      return { replyText: scrub(formatPipelineRunStatusReply(run, await host.listStepExecutions(run.runId))) }
    }
    if (parsed.action === 'pause') {
      const run = await host.engine.pauseRun(parsed.runId, false)
      return { replyText: scrub(run ? `Pause requested for \`${sanitizePipelineInlineText(run.runId, 48)}\` (${sanitizePipelineInlineText(run.status, 24)}).` : `Pipeline run not found: \`${sanitizePipelineInlineText(parsed.runId, 48)}\`.`) }
    }
    if (parsed.action === 'resume') {
      const run = await host.engine.resumeRun(parsed.runId, parsed.note)
      return { replyText: scrub(run ? `Resumed \`${sanitizePipelineInlineText(run.runId, 48)}\` (${sanitizePipelineInlineText(run.status, 24)}).` : `Pipeline run not found: \`${sanitizePipelineInlineText(parsed.runId, 48)}\`.`) }
    }
    if (parsed.action === 'approve' || parsed.action === 'reject') {
      const decision = parsed.action === 'approve' ? 'approved' : 'rejected'
      const run = await host.engine.decideGate(parsed.runId, decision, parsed.note)
      return { replyText: scrub(run ? `${decision === 'approved' ? 'Approved' : 'Rejected'} \`${sanitizePipelineInlineText(run.runId, 48)}\` (${sanitizePipelineInlineText(run.status, 24)}).` : `Pipeline run not found: \`${sanitizePipelineInlineText(parsed.runId, 48)}\`.`) }
    }
    if (parsed.action === 'cancel') {
      const run = await host.engine.cancelRun(parsed.runId)
      return { replyText: scrub(run ? `Canceled \`${sanitizePipelineInlineText(run.runId, 48)}\`.` : `Pipeline run not found: \`${sanitizePipelineInlineText(parsed.runId, 48)}\`.`) }
    }
  } catch (err) {
    const msg = scrub(sanitizePipelineInlineText(err instanceof Error ? err.message : String(err), 200))
    return { replyText: `Pipeline command failed: ${msg}` }
  }
  return { replyText: PIPELINE_SLASH_USAGE_TEXT }
}
