// Action executor for a single matched ZtcEventRoute (`wake_bot`, `patch_card`, `upsert_card`, etc.).
import { randomUUID } from 'node:crypto'
import { fenceQuotedText, inlineUntrusted } from '../../../shared/quoted-text-fence'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  ZTC_CARD_STATUSES,
  type ZtcCardStatus
} from '../../../shared/ztc-cards/ztc-card-types'
import {
  readZtcEventPath,
  renderZtcObjectTemplate,
  renderZtcSafePromptTemplate,
  renderZtcShellTemplate,
  renderZtcTemplate
} from '../../../shared/ztc-events/ztc-event-matcher'
import type {
  ZtcEventDispatchRecord,
  ZtcEventEnvelope,
  ZtcEventRoute,
  ZtcEventRule
} from '../../../shared/ztc-events/ztc-event-types'
import type { ZtcCardsHost } from '../ztc-cards/ztc-cards-host'

export type ZtcEventActionExecutorDeps = {
  botCards: Pick<ZtcCardsHost, 'upsert' | 'patchPoint'>
  resolveBotId?: (selector: string, actorBotId?: string) => string
  wakeBot: (input: {
    botId: string
    prompt: string
    target: 'chat' | 'new_chat'
    event: ZtcEventEnvelope
  }) => Promise<string>
  runAutomation: (automationId: string) => Promise<string>
  runCommand: (input: {
    command: string
    cwd?: string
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
  }) => Promise<string>
}

function asCardStatus(raw: string | undefined): ZtcCardStatus | undefined {
  const trimmed = raw?.trim()
  return trimmed ? ZTC_CARD_STATUSES.find((status) => status === trimmed) : undefined
}

function parseStrictFiniteNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const num = Number(raw.trim())
    return Number.isFinite(num) ? num : null
  }
  return null
}

function resolveCardOwnerBotId(
  deps: ZtcEventActionExecutorDeps,
  action: { shared?: boolean; ownerBotId?: string },
  event: ZtcEventEnvelope
): string {
  const raw = action.shared ? ZTC_CARD_SHARED_OWNER_ID : (action.ownerBotId ?? ZTC_CARD_SHARED_OWNER_ID)
  return raw === ZTC_CARD_SHARED_OWNER_ID
    ? ZTC_CARD_SHARED_OWNER_ID
    : (deps.resolveBotId?.(raw, event.actorBotId) ?? raw)
}

function renderRunPipelineInput(
  inputTemplate: Record<string, unknown> | undefined,
  event: ZtcEventEnvelope
): Record<string, unknown> {
  if (inputTemplate) {
    return renderZtcObjectTemplate(inputTemplate, event)
  }
  const safeResult: Record<string, unknown> = {}
  if (event.result && typeof event.result === 'object' && !Array.isArray(event.result)) {
    for (const [k, v] of Object.entries(event.result)) {
      if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
        safeResult[k] = v
      }
    }
  }
  return {
    ...safeResult,
    eventType: event.type,
    subject: event.subject ?? (typeof safeResult.subject === 'string' ? safeResult.subject : ''),
    result: event.result
  }
}

function eventEnvVars(event: ZtcEventEnvelope): Record<string, string> {
  return {
    ORCA_EVENT_ID: event.eventId,
    ORCA_EVENT_TYPE: event.type,
    ORCA_EVENT_SOURCE: event.source,
    ORCA_EVENT_SUBJECT: event.subject ?? '',
    ORCA_EVENT_CORRELATION_ID: event.correlationId,
    ORCA_EVENT_DEPTH: String(event.depth),
    ORCA_EVENT_RESULT_JSON: JSON.stringify(event.result).slice(0, 16_384),
    ORCA_EVENT_JSON: JSON.stringify(event).slice(0, 32_768)
  }
}

export async function executeZtcEventRoute(
  deps: ZtcEventActionExecutorDeps,
  rule: ZtcEventRule,
  route: ZtcEventRoute,
  event: ZtcEventEnvelope
): Promise<ZtcEventDispatchRecord> {
  const startedAt = Date.now()
  const { action } = route
  try {
    let summary = ''
    if (action.kind === 'wake_bot') {
      const rendered = renderZtcSafePromptTemplate(action.promptTemplate, event)
      const header = `[Event: ${inlineUntrusted(event.type)} · rule: ${inlineUntrusted(rule.name)} · correlation: ${inlineUntrusted(event.correlationId)} · depth: ${event.depth}]`
      const prompt = [
        rendered,
        '',
        header,
        fenceQuotedText(JSON.stringify({ payload: event.payload, result: event.result }, null, 2))
      ].join('\n')
      summary = await deps.wakeBot({
        botId: action.botId,
        prompt,
        target: action.target ?? 'chat',
        event
      })
    } else if (action.kind === 'patch_card') {
      const rawY = readZtcEventPath(event, action.yPath)
      const y = parseStrictFiniteNumber(rawY)
      if (y === null) {
        throw new Error(`patch_card yPath "${action.yPath}" did not resolve to a finite number.`)
      }
      const x =
        renderZtcTemplate(action.xTemplate, event).trim() ||
        new Date(event.occurredAt).toISOString()
      const detailMd = action.detailMarkdownTemplate ? renderZtcTemplate(action.detailMarkdownTemplate, event) : undefined
      const card = await deps.botCards.patchPoint({
        cardId: action.cardId,
        ownerBotId: resolveCardOwnerBotId(deps, action, event),
        blockId: action.blockId,
        seriesId: action.seriesId,
        seriesName: action.seriesName,
        x,
        y,
        status: asCardStatus(action.statusTemplate ? renderZtcTemplate(action.statusTemplate, event) : undefined),
        subtitle: action.subtitleTemplate ? renderZtcTemplate(action.subtitleTemplate, event) : undefined,
        drillDown: detailMd
          ? { title: action.detailTitleTemplate ? renderZtcTemplate(action.detailTitleTemplate, event) : `${action.seriesId} @ ${x}`, markdown: detailMd }
          : undefined,
        maxPoints: action.maxPoints
      })
      summary = `Patched card "${card.cardId}" (${action.seriesId} @ ${x} = ${y}) -> v${card.version}`
    } else if (action.kind === 'upsert_card') {
      const card = await deps.botCards.upsert({
        cardId: action.cardId,
        ownerBotId: resolveCardOwnerBotId(deps, action, event),
        title: renderZtcTemplate(action.titleTemplate, event),
        subtitle: action.subtitleTemplate ? renderZtcTemplate(action.subtitleTemplate, event) : undefined,
        status: asCardStatus(action.statusTemplate ? renderZtcTemplate(action.statusTemplate, event) : undefined),
        tags: action.tags,
        blocks: [{ type: 'markdown', content: renderZtcTemplate(action.markdownTemplate, event) }]
      })
      summary = `Upserted card "${card.cardId}" -> v${card.version}`
    } else if (action.kind === 'run_automation') {
      summary = await deps.runAutomation(action.automationId)
    } else if (action.kind === 'run_command') {
      const command = renderZtcShellTemplate(action.command, event)
      const outcome = await deps.runCommand({
        command,
        cwd: action.cwd,
        timeoutMs: action.timeoutMs,
        env: eventEnvVars(event)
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
      const title = action.titleTemplate ? renderZtcTemplate(action.titleTemplate, event).trim() : undefined
      const message = renderZtcTemplate(action.messageTemplate, event).trim()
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
      summary = await deps.runPipeline({
        pipelineId: action.pipelineId,
        input: renderRunPipelineInput(action.inputTemplate, event),
        worktreeId: action.worktreeId,
        event,
        ruleId: rule.id
      })
    }
    return {
      dispatchId: `dsp-${randomUUID()}`,
      eventId: event.eventId,
      correlationId: event.correlationId,
      ruleId: rule.id,
      ruleName: rule.name,
      routeId: route.id,
      routeName: route.name,
      actionKind: action.kind,
      status: 'ok',
      summary,
      startedAt,
      finishedAt: Date.now()
    }
  } catch (error: unknown) {
    return {
      dispatchId: `dsp-${randomUUID()}`,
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
