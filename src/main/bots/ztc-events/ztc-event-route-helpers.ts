// Pure input-template, card-owner, and event-env helpers for ZtcEventRoute execution.
import {
  ZTC_CARD_SHARED_OWNER_ID,
  ZTC_CARD_STATUSES,
  type ZtcCardStatus
} from '../../../shared/ztc-cards/ztc-card-types'
import { renderZtcObjectTemplate } from '../../../shared/ztc-events/ztc-event-matcher'
import type { ZtcEventEnvelope } from '../../../shared/ztc-events/ztc-event-types'

const LEGACY_CARD_STATUS_ALIASES: Readonly<Record<string, ZtcCardStatus>> = {
  alert: 'error',
  critical: 'error',
  high: 'error',
  danger: 'error',
  failed: 'error',
  fail: 'error',
  warning: 'warn',
  attention: 'warn',
  medium: 'warn',
  caution: 'warn',
  success: 'ok',
  healthy: 'ok',
  normal: 'ok',
  passed: 'ok',
  pass: 'ok'
}

export function asCardStatus(raw: string | undefined): ZtcCardStatus | undefined {
  const normalized = raw?.trim().toLowerCase()
  if (!normalized) {
    return undefined
  }
  return (
    ZTC_CARD_STATUSES.find((status) => status === normalized) ??
    LEGACY_CARD_STATUS_ALIASES[normalized]
  )
}

export function parseStrictFiniteNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const num = Number(raw.trim())
    return Number.isFinite(num) ? num : null
  }
  return null
}

export function resolveCardOwnerBotId(
  resolveBotId: ((selector: string, actorBotId?: string) => string) | undefined,
  action: { shared?: boolean; ownerBotId?: string },
  event: ZtcEventEnvelope
): string {
  const raw = action.shared ? ZTC_CARD_SHARED_OWNER_ID : (action.ownerBotId ?? ZTC_CARD_SHARED_OWNER_ID)
  return raw === ZTC_CARD_SHARED_OWNER_ID
    ? ZTC_CARD_SHARED_OWNER_ID
    : (resolveBotId?.(raw, event.actorBotId) ?? raw)
}

function copySafePlainRecord(raw: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
        out[k] = v
      }
    }
  }
  return out
}

export function renderRunPipelineInput(
  inputTemplate: Record<string, unknown> | undefined,
  event: ZtcEventEnvelope
): Record<string, unknown> {
  if (inputTemplate) {
    return renderZtcObjectTemplate(inputTemplate, event)
  }
  const safePayload = copySafePlainRecord(event.payload)
  const safeResult = copySafePlainRecord(event.result)
  return {
    ...safePayload,
    ...safeResult,
    eventType: event.type,
    subject:
      event.subject ??
      (typeof safeResult.subject === 'string'
        ? safeResult.subject
        : typeof safePayload.subject === 'string'
          ? safePayload.subject
          : ''),
    payload: safePayload,
    result: safeResult
  }
}

export function buildEventEnvVars(event: ZtcEventEnvelope): Record<string, string> {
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
