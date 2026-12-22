// Built-in zero-token IM event pushes (fail-fast alerts, delegation reports, briefing digests).
import {
  IM_BRIDGE_CHANNELS,
  type ImBridgeChannelId,
  type ImBridgeConfigFile,
  type ImBridgePushSubscriptions
} from '../../shared/im-bridge/im-bridge-schemas'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import type { ZtcEventEnvelope } from '../../shared/ztc-events/ztc-event-types'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import { sanitizeImInlineText } from './im-bridge-command-format'

const FAIL_FAST_EVENTS = new Set([
  'delegation.failed',
  'delegation.escalated',
  'delegation.stalled',
  'bot.turn.failed',
  'pipeline.run.failed',
  'pipeline.gate.failed'
])

const DELEGATION_REPORT_EVENTS = new Set([
  'delegation.reported',
  'delegation.batch.completed',
  'pipeline.run.completed'
])

type BuiltinPushClassification = {
  toggle: keyof ImBridgePushSubscriptions
  severity: 'info' | 'warning' | 'critical'
  title: string
  body: string
}

function readStringField(obj: Record<string, unknown>, key: string): string {
  const val = obj[key]
  return typeof val === 'string' ? val.trim() : ''
}

function scrub(text: string, secrets: readonly string[]): string {
  return scrubDirectToolText(text, secrets)
}

/** Classifies a runtime event into a scrubbed built-in IM push (always scrubs BEFORE slicing/sanitizing). */
export function classifyBuiltInImPush(
  event: ZtcEventEnvelope,
  secrets: readonly string[] = []
): BuiltinPushClassification | null {
  if (event.type === 'pipeline.run.paused' && event.payload.pausedReason === 'gate_escalated') {
    // Subpipeline parent pauses delegate approval to the child run; skip misleading parent approve command.
    if (event.payload.skipApprovalProposal === true) {
      return null
    }
    const rawName =
      readStringField(event.payload, 'pipelineName') ||
      readStringField(event.payload, 'pipelineId') ||
      'SOP Pipeline'
    const rawRunId = readStringField(event.payload, 'runId') || event.subject || 'run'
    const rawDetail =
      readStringField(event.payload, 'prompt') ||
      readStringField(event.result, 'prompt') ||
      readStringField(event.payload, 'title') ||
      'Loop or gate escalated for owner review.'
    const safeName = sanitizeImInlineText(scrub(rawName, secrets), 80)
    const safeRunId = sanitizeImInlineText(scrub(rawRunId, secrets), 48)
    const safeDetail = sliceAtCodeUnitLimit(scrub(rawDetail, secrets).trim(), 520)
    return {
      toggle: 'failFastAlerts',
      severity: 'warning',
      title: `Pipeline Escalated · ${safeName}`,
      body: [
        `**Run**: \`${safeRunId}\``,
        `**Detail**: ${safeDetail}`,
        `**Actions**: \`/pipeline approve ${safeRunId}\` · \`/pipeline resume ${safeRunId} <feedback>\` · \`/pipeline reject ${safeRunId}\``
      ].join('\n')
    }
  }
  if (FAIL_FAST_EVENTS.has(event.type)) {
    if (event.type === 'bot.turn.failed' && event.payload.delegationHandled === true) {
      return null
    }
    if (
      event.type === 'pipeline.gate.failed' &&
      (event.payload.onFail === 'loop_continue' || event.payload.onFail === 'pause')
    ) {
      return null
    }
    const rawReason =
      readStringField(event.result, 'error') ||
      readStringField(event.result, 'reason') ||
      readStringField(event.payload, 'reason') ||
      readStringField(event.result, 'outputPreview') ||
      'Execution failed.'
    const rawSubject = readStringField(event.payload, 'title') || event.subject || event.source || 'Pelago'
    const safeSubject = sanitizeImInlineText(scrub(rawSubject, secrets), 96)
    const safeReason = sliceAtCodeUnitLimit(scrub(rawReason, secrets).trim(), 600)
    return {
      toggle: 'failFastAlerts',
      severity: event.type === 'delegation.stalled' ? 'warning' : 'critical',
      title: `Alert · ${event.type}`,
      body: [`**Source**: \`${safeSubject}\``, `**Detail**: ${safeReason}`].join('\n')
    }
  }
  if (event.type === 'pipeline.run.completed') {
    const rawName =
      readStringField(event.payload, 'pipelineName') ||
      readStringField(event.payload, 'pipelineId') ||
      event.subject ||
      'SOP Pipeline'
    const rawOut = event.result.output
    const nestedSummary =
      rawOut &&
      typeof rawOut === 'object' &&
      !Array.isArray(rawOut) &&
      'summary' in rawOut &&
      typeof rawOut.summary === 'string'
        ? rawOut.summary.trim()
        : ''
    const rawSummary = nestedSummary || readStringField(event.result, 'summary') || 'Completed.'
    const costUsd = typeof event.result.costUsd === 'number' ? event.result.costUsd : null
    const safeName = sanitizeImInlineText(scrub(rawName, secrets), 96)
    const safeSummary = sliceAtCodeUnitLimit(scrub(rawSummary, secrets).trim(), 700)
    const lines = [`**Pipeline**: ${safeName}`]
    if (costUsd !== null) {
      lines.push(`**Cost**: $${costUsd.toFixed(4)}`)
    }
    lines.push(`**Summary**: ${safeSummary}`)
    return {
      toggle: 'delegationReports',
      severity: 'info',
      title: `Pipeline Completed · ${safeName}`,
      body: lines.join('\n')
    }
  }
  if (DELEGATION_REPORT_EVENTS.has(event.type)) {
    const rawTitle = readStringField(event.payload, 'title') || event.subject || 'Delegation update'
    const rawSummary =
      readStringField(event.result, 'summary') ||
      readStringField(event.result, 'outputPreview') ||
      readStringField(event.payload, 'summary') ||
      'Completed.'
    const safeTitle = sanitizeImInlineText(scrub(rawTitle, secrets), 120)
    const safeSummary = sliceAtCodeUnitLimit(scrub(rawSummary, secrets).trim(), 700)
    return {
      toggle: 'delegationReports',
      severity: 'info',
      title:
        event.type === 'delegation.batch.completed'
          ? 'Batch Delegations Completed'
          : 'Delegation Reported',
      body: [`**Task**: ${safeTitle}`, `**Summary**: ${safeSummary}`].join('\n')
    }
  }
  if (event.type === 'automation.completed') {
    const rawName =
      readStringField(event.payload, 'automationName') || event.subject || 'Automation'
    const rawPreview = readStringField(event.result, 'outputPreview')
    if (!rawPreview) {
      return null
    }
    const safeName = sanitizeImInlineText(scrub(rawName, secrets), 80)
    const safePreview = sliceAtCodeUnitLimit(scrub(rawPreview, secrets).trim(), 900)
    return {
      toggle: 'briefingDigests',
      severity: 'info',
      title: `Briefing · ${safeName}`,
      body: safePreview
    }
  }
  return null
}

function toggleForEventType(event: ZtcEventEnvelope): keyof ImBridgePushSubscriptions | null {
  if (event.type === 'pipeline.run.paused' && event.payload.pausedReason === 'gate_escalated') {
    return 'failFastAlerts'
  }
  if (FAIL_FAST_EVENTS.has(event.type)) {
    return event.type === 'bot.turn.failed' && event.payload.delegationHandled === true
      ? null
      : 'failFastAlerts'
  }
  if (DELEGATION_REPORT_EVENTS.has(event.type)) {
    return 'delegationReports'
  }
  if (event.type === 'automation.completed') {
    return 'briefingDigests'
  }
  return null
}

export class ImBridgeEventPush {
  private unsubscribe: (() => void) | null = null
  private disposed = false

  constructor(
    private readonly deps: {
      onEventEmitted: (listener: (event: ZtcEventEnvelope) => void) => () => void
      readConfig: () => Promise<ImBridgeConfigFile>
      deliverNotice: (input: {
        channel: ImBridgeChannelId
        dmChatId: string
        title: string
        body: string
        severity: 'info' | 'warning' | 'critical'
      }) => Promise<void>
      collectSecrets?: () => Promise<string[]>
    }
  ) {}

  start(): void {
    if (this.disposed || this.unsubscribe) {
      return
    }
    this.unsubscribe = this.deps.onEventEmitted((event) => {
      void this.handleEvent(event).catch(() => undefined)
    })
  }

  dispose(): void {
    this.disposed = true
    this.unsubscribe?.()
    this.unsubscribe = null
  }

  private async handleEvent(event: ZtcEventEnvelope): Promise<void> {
    if (this.disposed) {
      return
    }
    const toggle = toggleForEventType(event)
    if (!toggle) {
      return
    }
    const config = await this.deps.readConfig().catch(() => null)
    if (!config || this.disposed) {
      return
    }
    const targets: { channel: ImBridgeChannelId; dmChatId: string }[] = []
    const hasApprovalCard =
      event.type === 'pipeline.run.paused' &&
      event.payload.pausedReason === 'gate_escalated' &&
      typeof event.payload.approvalProposalId === 'string' &&
      event.payload.approvalProposalId.length > 0
    for (const ch of IM_BRIDGE_CHANNELS) {
      const cfg = config[ch]
      if (hasApprovalCard && cfg.pushSubscriptions.governanceApprovals) {
        // Skip duplicate escalation notice on channels that already received the interactive gate card.
        continue
      }
      if (cfg.enabled && cfg.pairedOwner && cfg.pushSubscriptions[toggle]) {
        targets.push({ channel: ch, dmChatId: cfg.pairedOwner.dmChatId })
      }
    }
    if (targets.length === 0) {
      return
    }
    const secrets = await (
      this.deps.collectSecrets ?? collectActiveModelFabricVaultSecrets
    )().catch(() => [])
    if (this.disposed) {
      return
    }
    const classified = classifyBuiltInImPush(event, secrets)
    if (!classified) {
      return
    }
    await Promise.allSettled(
      targets.map((t) =>
        this.deps.deliverNotice({
          channel: t.channel,
          dmChatId: t.dmChatId,
          title: classified.title,
          body: classified.body,
          severity: classified.severity
        })
      )
    )
  }
}
