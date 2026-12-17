// Prototype-safe JSON-path predicate matcher, template renderer, and structured result extractor for ZTC Events.
import type { ZtcEventCondition, ZtcEventEnvelope } from './ztc-event-types'
import {
  bindSafeShellTemplateEnv,
  evaluateJsonCondition,
  readSafeJsonPath,
  renderSafeJsonTemplate,
  renderSafeObjectFromContext,
  renderSafePromptFromContext,
  renderSafeShellFromContext
} from './ztc-json-path-evaluator'

const ORCA_RESULT_FENCE = /^[ \t]*(`{3,})orca-result[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\1[ \t]*$/gim

function envelopeToRoot(envelope: ZtcEventEnvelope): Record<string, unknown> {
  return {
    event: {
      eventId: envelope.eventId,
      type: envelope.type,
      source: envelope.source,
      occurredAt: envelope.occurredAt,
      correlationId: envelope.correlationId,
      depth: envelope.depth,
      actorBotId: envelope.actorBotId,
      subject: envelope.subject
    },
    type: envelope.type,
    source: envelope.source,
    subject: envelope.subject,
    actorBotId: envelope.actorBotId,
    correlationId: envelope.correlationId,
    depth: envelope.depth,
    payload: envelope.payload,
    result: envelope.result
  }
}

/** Reads a dot-separated path from an event envelope without traversing prototype properties. */
export function readZtcEventPath(envelope: ZtcEventEnvelope, rawPath: string): unknown {
  return readSafeJsonPath(envelopeToRoot(envelope), rawPath)
}

export function matchesZtcEventType(patterns: readonly string[], eventType: string): boolean {
  for (const pattern of patterns) {
    if (pattern === '*' || pattern === eventType) {
      return true
    }
    if (pattern.endsWith('.*')) {
      const prefix = pattern.slice(0, -1)
      if (eventType.startsWith(prefix)) {
        return true
      }
    }
  }
  return false
}

export function evaluateZtcCondition(
  condition: ZtcEventCondition | undefined,
  envelope: ZtcEventEnvelope
): boolean {
  return evaluateJsonCondition(condition, envelopeToRoot(envelope))
}

export function renderZtcTemplate(template: string, envelope: ZtcEventEnvelope): string {
  return renderSafeJsonTemplate(template, envelopeToRoot(envelope), envelope.occurredAt)
}

/** Renders a prompt template while sanitizing untrusted event interpolations against prompt injection. */
export function renderZtcSafePromptTemplate(template: string, envelope: ZtcEventEnvelope): string {
  return renderSafePromptFromContext(template, envelopeToRoot(envelope), envelope.occurredAt)
}

/** Renders a shell command template by quoting every interpolated event value safely. */
export function renderZtcShellTemplate(
  template: string,
  envelope: ZtcEventEnvelope,
  platform: NodeJS.Platform = process.platform
): string {
  return renderSafeShellFromContext(
    template,
    envelopeToRoot(envelope),
    platform,
    envelope.occurredAt
  )
}

/** Binds every `{{expr}}` placeholder in an event shell command to quote-safe `PELAGO_ARG_*` env vars. */
export function bindZtcShellTemplateEnv(
  template: string,
  envelope: ZtcEventEnvelope,
  platform: NodeJS.Platform = process.platform
): { command: string; envVars: Record<string, string> } {
  return bindSafeShellTemplateEnv(template, envelopeToRoot(envelope), platform, envelope.occurredAt)
}

export function renderZtcObjectTemplate(
  template: Record<string, unknown>,
  envelope: ZtcEventEnvelope
): Record<string, unknown> {
  return renderSafeObjectFromContext(template, envelopeToRoot(envelope), envelope.occurredAt)
}

/** Extracts the last valid JSON object inside an ```orca-result ... ``` fenced block. */
export function extractZtcStructuredResult(
  text: string | null | undefined
): Record<string, unknown> | null {
  if (!text) {
    return null
  }
  let lastValid: Record<string, unknown> | null = null
  for (const match of text.matchAll(ORCA_RESULT_FENCE)) {
    const raw = match[2]?.trim()
    if (!raw) {
      continue
    }
    try {
      const parsed: unknown = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified non-null plain object.
        lastValid = parsed as Record<string, unknown>
      }
    } catch {
      // Ignore malformed fenced blocks; keep scanning for a valid trailing block.
    }
  }
  return lastValid
}
