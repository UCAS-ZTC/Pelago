// Built-in zero-token IM event pushes (fail-fast alerts, delegation reports, briefing digests).
import {
  IM_BRIDGE_CHANNELS,
  type ImBridgeChannelId,
  type ImBridgeConfigFile,
  type ImBridgePushSubscriptions
} from '../../shared/im-bridge/im-bridge-schemas'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import type { PelagoDigestLocale } from '../../shared/ztc-bots/pelago-operating-digest-rpc'
import { pelagoSystemNoteText } from '../../shared/ztc-bots/pelago-system-note'
import type { ZtcEventEnvelope } from '../../shared/ztc-events/ztc-event-types'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import { sanitizeImInlineText } from './im-bridge-command-format'
import { imProblemEvent, imPushWords, named } from './im-bridge-event-push-words'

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

/** Who reads the message, and what the event's employee is called. */
export type ImPushReader = {
  locale?: PelagoDigestLocale
  botName?: (botId: string) => string | null
}

function readStringField(obj: Record<string, unknown>, key: string): string {
  const val = obj[key]
  return typeof val === 'string' ? val.trim() : ''
}

function scrub(text: string, secrets: readonly string[]): string {
  return scrubDirectToolText(text, secrets)
}

/** Whether the owner hears of this problem from this event, not from another one about the same failure. */
function toldHere(event: ZtcEventEnvelope): boolean {
  if (event.type === 'bot.turn.failed') {
    // The delegated or scheduled task it belongs to says so, by the task's name.
    return event.payload.delegationHandled !== true && event.payload.automationHandled !== true
  }
  return !(
    event.type === 'pipeline.gate.failed' &&
    (event.payload.onFail === 'loop_continue' || event.payload.onFail === 'pause')
  )
}

/** Classifies a runtime event into a scrubbed built-in IM push (always scrubs BEFORE slicing/sanitizing). */
export function classifyBuiltInImPush(
  event: ZtcEventEnvelope,
  secrets: readonly string[] = [],
  { locale = 'en', botName }: ImPushReader = {}
): BuiltinPushClassification | null {
  const words = imPushWords(locale)
  const shortText = (raw: string): string => sanitizeImInlineText(scrub(raw, secrets), 96)
  const longText = (raw: string, limit: number): string =>
    sliceAtCodeUnitLimit(scrub(raw, secrets).trim(), limit)
  const line = (label: string, text: string): string => `**${label}**: ${text}`
  const workflowName = shortText(
    readStringField(event.payload, 'pipelineName') || words.someWorkflow
  )
  const taskName = shortText(
    readStringField(event.payload, 'title') ||
      readStringField(event.payload, 'automationName') ||
      words.someTask
  )

  if (event.type === 'pipeline.run.paused' && event.payload.pausedReason === 'gate_escalated') {
    // Subpipeline parent pauses delegate approval to the child run; skip misleading parent approve command.
    if (event.payload.skipApprovalProposal === true) {
      return null
    }
    const question =
      readStringField(event.payload, 'prompt') ||
      readStringField(event.result, 'prompt') ||
      readStringField(event.payload, 'title') ||
      words.noReason
    const runId = sanitizeImInlineText(
      scrub(readStringField(event.payload, 'runId') || event.subject || 'run', secrets),
      48
    )
    const commands = [
      `/pipeline approve ${runId}`,
      `/pipeline resume ${runId} <${words.feedback}>`,
      `/pipeline reject ${runId}`
    ]
    return {
      toggle: 'failFastAlerts',
      severity: 'warning',
      title: named(words.workflowWaits, workflowName),
      body: [
        line(words.question, longText(question, 520)),
        line(words.commands, commands.map((command) => `\`${command}\``).join(' · '))
      ].join('\n')
    }
  }
  const problem = imProblemEvent(event.type)
  if (problem) {
    if (!toldHere(event)) {
      return null
    }
    const employee = botName?.(readStringField(event.payload, 'botId')) || words.someEmployee
    const name =
      problem === 'bot.turn.failed'
        ? shortText(employee)
        : problem === 'pipeline.run.failed' || problem === 'pipeline.gate.failed'
          ? workflowName
          : taskName
    const reason =
      readStringField(event.result, 'error') ||
      readStringField(event.result, 'reason') ||
      readStringField(event.payload, 'reason') ||
      readStringField(event.result, 'outputPreview') ||
      words.noReason
    return {
      toggle: 'failFastAlerts',
      severity: problem === 'delegation.stalled' ? 'warning' : 'critical',
      title: named(words.problems[problem], name),
      body: line(words.reason, longText(pelagoSystemNoteText(reason, locale), 600))
    }
  }
  if (event.type === 'pipeline.run.completed') {
    const rawOut = event.result.output
    const nestedSummary =
      rawOut &&
      typeof rawOut === 'object' &&
      !Array.isArray(rawOut) &&
      'summary' in rawOut &&
      typeof rawOut.summary === 'string'
        ? rawOut.summary.trim()
        : ''
    const summary = nestedSummary || readStringField(event.result, 'summary') || words.finished
    const costUsd = typeof event.result.costUsd === 'number' ? event.result.costUsd : null
    return {
      toggle: 'delegationReports',
      severity: 'info',
      title: named(words.workflowDone, workflowName),
      body: [
        line(words.result, longText(summary, 700)),
        ...(costUsd === null ? [] : [line(words.cost, `$${costUsd.toFixed(4)}`)])
      ].join('\n')
    }
  }
  if (DELEGATION_REPORT_EVENTS.has(event.type)) {
    const summary =
      readStringField(event.result, 'summary') ||
      readStringField(event.result, 'outputPreview') ||
      readStringField(event.payload, 'summary') ||
      words.finished
    return {
      toggle: 'delegationReports',
      severity: 'info',
      title:
        event.type === 'delegation.batch.completed'
          ? words.tasksDone
          : named(words.taskReported, taskName),
      body: line(words.result, longText(summary, 700))
    }
  }
  if (event.type === 'automation.completed') {
    const preview = readStringField(event.result, 'outputPreview')
    return preview
      ? {
          toggle: 'briefingDigests',
          severity: 'info',
          title: named(words.scheduledDone, taskName),
          body: longText(preview, 900)
        }
      : null
  }
  return null
}

function toggleForEventType(event: ZtcEventEnvelope): keyof ImBridgePushSubscriptions | null {
  if (event.type === 'pipeline.run.paused' && event.payload.pausedReason === 'gate_escalated') {
    return 'failFastAlerts'
  }
  if (imProblemEvent(event.type)) {
    return toldHere(event) ? 'failFastAlerts' : null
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
      getLocale?: () => PelagoDigestLocale
      botName?: (botId: string) => string | null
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
    const classified = classifyBuiltInImPush(event, secrets, {
      locale: this.deps.getLocale?.(),
      botName: this.deps.botName
    })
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
