// Action executor for a single matched ZtcEventRoute (`wake_bot`, `patch_card`, `upsert_card`, etc.).
import { randomUUID } from 'node:crypto'
import {
  bindZtcShellTemplateEnv,
  readZtcEventPath,
  renderZtcObjectTemplate,
  renderZtcTemplate
} from '../../../shared/ztc-events/ztc-event-matcher'
import type { EventWordsLocale } from '../../../shared/ztc-events/ztc-event-result-words'
import {
  buildEventWakeMessage,
  eventForReaders
} from '../../../shared/ztc-events/ztc-event-wake-message'
import type {
  ZtcEventDispatchRecord,
  ZtcEventEnvelope,
  ZtcEventRoute,
  ZtcEventRule
} from '../../../shared/ztc-events/ztc-event-types'
import type { ZtcCardsHost } from '../ztc-cards/ztc-cards-host'
import {
  asCardStatus,
  buildEventEnvVars,
  parseStrictFiniteNumber,
  renderRunPipelineInput,
  resolveCardOwnerBotId
} from './ztc-event-route-helpers'

export type ZtcEventActionExecutorDeps = {
  botCards: Pick<ZtcCardsHost, 'upsert' | 'patchPoint'>
  resolveBotId?: (selector: string, actorBotId?: string) => string
  /** The owner's language, for the words Pelago adds itself. */
  locale?: () => EventWordsLocale
  wakeBot: (input: {
    botId: string
    prompt: string
    target: 'chat' | 'new_chat'
    event: ZtcEventEnvelope
  }) => Promise<
    | string
    | {
        summary: string
        botId?: string
        sessionId?: string
        target?: 'chat' | 'new_chat'
        messageId?: string
      }
  >
  runAutomation: (automationId: string) => Promise<string>
  runCommand: (input: {
    command: string
    cwd?: string
    worktreeId?: string
    timeoutMs?: number
    env?: Record<string, string>
  }) => Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }>
  emitChained: (input: {
    type: string
    source: string
    subject?: string
    actorBotId?: string
    payload?: Record<string, unknown>
    result?: Record<string, unknown>
    correlationId: string
    parentEventId: string
    rootKey: string
    depth: number
  }) => Promise<unknown>
  notifyIm?: (input: {
    channels?: readonly ('feishu' | 'telegram')[]
    title?: string
    message: string
    severity?: 'info' | 'warning' | 'critical'
    event: ZtcEventEnvelope
  }) => Promise<string>
  runPipeline?: (input: {
    pipelineId: string
    input: Record<string, unknown>
    worktreeId?: string
    event: ZtcEventEnvelope
    ruleId?: string
    dispatchId?: string
    allowTrustedTools?: boolean
  }) => Promise<
    | string
    | {
        summary: string
        runId?: string
        pipelineId?: string
        warning?: string
        asyncPending?: boolean
      }
  >
}

export async function executeZtcEventRoute(
  deps: ZtcEventActionExecutorDeps,
  rule: ZtcEventRule,
  route: ZtcEventRoute,
  event: ZtcEventEnvelope
): Promise<ZtcEventDispatchRecord> {
  const startedAt = Date.now()
  const dispatchId = `dsp-${randomUUID()}`
  const { action } = route
  const locale = deps.locale?.() ?? 'en'
  // Cards and messages are read by people; conditions, commands and follow-up events use the event as it came.
  const shown = eventForReaders(event, locale)
  try {
    let summary = ''
    let metadata: Record<string, unknown> | undefined
    if (action.kind === 'wake_bot') {
      const prompt = buildEventWakeMessage(rule, action.promptTemplate, event, locale)
      const wakeTarget = action.target ?? 'chat'
      const outcome = await deps.wakeBot({
        botId: action.botId,
        prompt,
        target: wakeTarget,
        event
      })
      if (typeof outcome === 'string') {
        summary = outcome
      } else {
        summary = outcome.summary
        metadata = {
          ...(outcome.botId ? { botId: outcome.botId } : {}),
          ...(outcome.sessionId ? { sessionId: outcome.sessionId } : {}),
          ...(outcome.messageId ? { messageId: outcome.messageId } : {}),
          target: outcome.target ?? wakeTarget
        }
      }
    } else if (action.kind === 'patch_card') {
      const rawY = readZtcEventPath(event, action.yPath)
      const y = parseStrictFiniteNumber(rawY)
      if (y === null) {
        throw new Error(`patch_card yPath "${action.yPath}" did not resolve to a finite number.`)
      }
      const x =
        renderZtcTemplate(action.xTemplate, shown).trim() ||
        new Date(event.occurredAt).toISOString()
      const detailMd = action.detailMarkdownTemplate ? renderZtcTemplate(action.detailMarkdownTemplate, shown) : undefined
      const card = await deps.botCards.patchPoint({
        cardId: action.cardId,
        ownerBotId: resolveCardOwnerBotId(deps.resolveBotId, action, event),
        blockId: action.blockId,
        seriesId: action.seriesId,
        seriesName: action.seriesName,
        x,
        y,
        status: asCardStatus(action.statusTemplate ? renderZtcTemplate(action.statusTemplate, shown) : undefined),
        subtitle: action.subtitleTemplate ? renderZtcTemplate(action.subtitleTemplate, shown) : undefined,
        drillDown: detailMd
          ? { title: action.detailTitleTemplate ? renderZtcTemplate(action.detailTitleTemplate, shown) : `${action.seriesId} @ ${x}`, markdown: detailMd }
          : undefined,
        maxPoints: action.maxPoints
      })
      summary = `Patched card "${card.cardId}" (${action.seriesId} @ ${x} = ${y}) -> v${card.version}`
    } else if (action.kind === 'upsert_card') {
      const card = await deps.botCards.upsert({
        cardId: action.cardId,
        ownerBotId: resolveCardOwnerBotId(deps.resolveBotId, action, event),
        title: renderZtcTemplate(action.titleTemplate, shown),
        subtitle: action.subtitleTemplate ? renderZtcTemplate(action.subtitleTemplate, shown) : undefined,
        status: asCardStatus(action.statusTemplate ? renderZtcTemplate(action.statusTemplate, shown) : undefined),
        tags: action.tags,
        blocks: [{ type: 'markdown', content: renderZtcTemplate(action.markdownTemplate, shown) }]
      })
      summary = `Upserted card "${card.cardId}" -> v${card.version}`
    } else if (action.kind === 'run_automation') {
      summary = await deps.runAutomation(action.automationId)
    } else if (action.kind === 'run_command') {
      const bound = bindZtcShellTemplateEnv(action.command, event, process.platform)
      const renderedCwd = action.cwd ? renderZtcTemplate(action.cwd, event).trim() || undefined : undefined
      const outcome = await deps.runCommand({
        command: bound.command,
        cwd: renderedCwd,
        worktreeId: action.worktreeId,
        timeoutMs: action.timeoutMs,
        env: { ...buildEventEnvVars(event), ...bound.envVars }
      })
      if (outcome.timedOut || outcome.exitCode !== 0) {
        throw new Error(
          outcome.timedOut
            ? 'Command timed out'
            : `Command failed (exitCode=${outcome.exitCode ?? 'null'}): ${outcome.stderr.trim().slice(0, 240)}`
        )
      }
      let parsedResult: Record<string, unknown> = { exitCode: outcome.exitCode, stdout: outcome.stdout.trim() }
      try {
        const maybeJson: unknown = JSON.parse(outcome.stdout.trim())
        if (maybeJson && typeof maybeJson === 'object' && !Array.isArray(maybeJson)) {
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified plain JSON object.
          parsedResult = maybeJson as Record<string, unknown>
        }
      } catch { /* Plain text stdout: keep default wrapper. */ }
      summary = `Command exited 0 (${outcome.stdout.trim().slice(0, 80)})`
      if (action.emitResultEventType) {
        await deps.emitChained({
          type: action.emitResultEventType,
          source: `rule:${rule.id}`,
          subject: event.subject,
          actorBotId: event.actorBotId,
          payload: { parentType: event.type, command: action.command, exitCode: outcome.exitCode },
          result: parsedResult,
          correlationId: event.correlationId,
          parentEventId: event.eventId,
          rootKey: event.rootKey,
          depth: event.depth + 1
        })
      }
    } else if (action.kind === 'emit_event') {
      const payload = action.payloadTemplate ? renderZtcObjectTemplate(action.payloadTemplate, event) : {}
      await deps.emitChained({
        type: action.eventType,
        source: `rule:${rule.id}`,
        subject: action.subjectTemplate ? renderZtcTemplate(action.subjectTemplate, event) : event.subject,
        actorBotId: event.actorBotId,
        payload,
        result: payload,
        correlationId: event.correlationId,
        parentEventId: event.eventId,
        rootKey: event.rootKey,
        depth: event.depth + 1
      })
      summary = `Emitted chained event "${action.eventType}"`
    } else if (action.kind === 'notify_im') {
      if (!deps.notifyIm) {
        throw new Error('IM Bridge notification handler is unavailable on this host.')
      }
      const title = action.titleTemplate ? renderZtcTemplate(action.titleTemplate, shown).trim() : undefined
      const message = renderZtcTemplate(action.messageTemplate, shown).trim()
      if (!message) {
        throw new Error('notify_im messageTemplate rendered to empty text.')
      }
      summary = await deps.notifyIm({
        ...(action.channels ? { channels: action.channels } : {}),
        ...(title ? { title } : {}),
        message,
        ...(action.severity ? { severity: action.severity } : {}),
        event
      })
    } else if (action.kind === 'run_pipeline') {
      if (!deps.runPipeline) {
        throw new Error('SOP Pipeline runner is unavailable on this host.')
      }
      const pipeOutcome = await deps.runPipeline({
        pipelineId: action.pipelineId,
        input: renderRunPipelineInput(action.inputTemplate, event),
        worktreeId: action.worktreeId,
        event,
        ruleId: rule.id,
        dispatchId,
        allowTrustedTools: action.allowTrustedTools === true
      })
      if (typeof pipeOutcome === 'string') {
        summary = pipeOutcome
      } else {
        summary = pipeOutcome.summary
        metadata = {
          ...(pipeOutcome.runId ? { runId: pipeOutcome.runId } : {}),
          ...(pipeOutcome.pipelineId ? { pipelineId: pipeOutcome.pipelineId } : {}),
          ...(pipeOutcome.warning ? { warning: pipeOutcome.warning } : {}),
          ...(pipeOutcome.asyncPending ? { asyncPending: true } : {})
        }
      }
    }
    return {
      dispatchId,
      eventId: event.eventId,
      correlationId: event.correlationId,
      ruleId: rule.id,
      ruleName: rule.name,
      routeId: route.id,
      routeName: route.name,
      actionKind: action.kind,
      status: 'ok',
      summary,
      ...(metadata && Object.keys(metadata).length > 0 ? { metadata } : {}),
      startedAt,
      finishedAt: Date.now()
    }
  } catch (error: unknown) {
    return {
      dispatchId,
      eventId: event.eventId,
      correlationId: event.correlationId,
      ruleId: rule.id,
      ruleName: rule.name,
      routeId: route.id,
      routeName: route.name,
      actionKind: action.kind,
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
      startedAt,
      finishedAt: Date.now()
    }
  }
}
