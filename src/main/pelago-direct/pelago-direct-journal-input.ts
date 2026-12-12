// Bounded journal identity, tool-argument JSON parsing, input scrubbing & answer formatting.
import { randomUUID } from 'node:crypto'
import type { BotAgent } from '../../shared/bot-types'
import { clampUtf8TextPrefix } from '../../shared/text/utf8-byte-limits'
import { hasForbiddenJsonKey } from '../../shared/ztc-events/ztc-json-path-evaluator'
import type { ModelFabricIrUsage } from '../model-fabric/model-fabric-ir-types'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

const MAX_JOURNAL_INPUT_STR_BYTES = 2 * 1024
const MAX_JOURNAL_INPUT_ENTRIES = 24

export function addDirectIrUsage(acc: ModelFabricIrUsage, next: ModelFabricIrUsage): void {
  acc.inputTokens += next.inputTokens
  acc.outputTokens += next.outputTokens
  acc.cacheReadTokens += next.cacheReadTokens
  acc.cacheCreationTokens += next.cacheCreationTokens
}

export function buildDirectJournalIdentity(
  agent: BotAgent,
  sessionId: string,
  recordId: string
): { provider: 'legacy'; agent: BotAgent; sessionId: string; recordId: string } {
  return { provider: 'legacy', agent, sessionId, recordId }
}

export function allocateUniqueCallId(rawId: string | undefined, seen: Set<string>): string {
  const base = rawId?.trim() || `call_${randomUUID()}`
  if (!seen.has(base)) {
    seen.add(base)
    return base
  }
  let n = 2
  while (seen.has(`${base}_${n}`)) {
    n += 1
  }
  const unique = `${base}_${n}`
  seen.add(unique)
  return unique
}

export function parseDirectToolArgsJson(
  raw: string
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: true, value: {} }
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      if (hasForbiddenJsonKey(parsed)) {
        return { ok: false, error: 'Tool arguments contain forbidden prototype keys.' }
      }
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(parsed)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
          continue
        }
        Object.defineProperty(out, k, {
          value: v,
          enumerable: true,
          writable: true,
          configurable: true
        })
      }
      return { ok: true, value: out }
    }
    return { ok: false, error: 'Tool arguments must decode to a JSON object.' }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON arguments.' }
  }
}

export function formatDirectQuestionAnswersText(
  answers: readonly { questionId: string; optionIds: string[]; other?: string }[],
  selectedOptionId: string | null,
  optionLabels?: ReadonlyMap<string, string>
): string {
  const labelOf = (id: string): string => optionLabels?.get(id) ?? id
  if (answers.length === 0) {
    return selectedOptionId
      ? `User selected: ${labelOf(selectedOptionId)}`
      : 'User answered with no selection.'
  }
  return answers
    .map((a) => {
      const picks = a.optionIds.length > 0 ? a.optionIds.map(labelOf).join(', ') : ''
      const other = a.other?.trim() ?? ''
      if (picks && other) {
        return `${picks} (${other})`
      }
      return picks || other || '(empty)'
    })
    .join('\n')
}

export function scrubAndBoundDirectInput(
  value: unknown,
  secrets: readonly string[],
  depth = 0
): unknown {
  if (depth > 4) {
    return '[nested]'
  }
  if (typeof value === 'string') {
    const scrubbed = scrubDirectToolText(value, secrets)
    const byteLen = Buffer.byteLength(scrubbed, 'utf8')
    return byteLen <= MAX_JOURNAL_INPUT_STR_BYTES
      ? scrubbed
      : `${clampUtf8TextPrefix(scrubbed, MAX_JOURNAL_INPUT_STR_BYTES)}… (${byteLen} bytes)`
  }
  if (Array.isArray(value)) {
    const sliced = value
      .slice(0, MAX_JOURNAL_INPUT_ENTRIES)
      .map((item) => scrubAndBoundDirectInput(item, secrets, depth + 1))
    if (value.length > MAX_JOURNAL_INPUT_ENTRIES) {
      sliced.push(`… (${value.length - MAX_JOURNAL_INPUT_ENTRIES} more)`)
    }
    return sliced
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
    const out: Record<string, unknown> = {}
    for (const [k, v] of entries.slice(0, MAX_JOURNAL_INPUT_ENTRIES)) {
      if (k === '__proto__') {
        continue
      }
      const safeKey = clampUtf8TextPrefix(scrubDirectToolText(k, secrets), 128)
      Object.defineProperty(out, safeKey, {
        value: scrubAndBoundDirectInput(v, secrets, depth + 1),
        enumerable: true,
        writable: true,
        configurable: true
      })
    }
    if (entries.length > MAX_JOURNAL_INPUT_ENTRIES) {
      out._omittedKeys = entries.length - MAX_JOURNAL_INPUT_ENTRIES
    }
    return out
  }
  return value
}

export function normalizeDirectQuestionOptions(
  raw: unknown,
  secrets: readonly string[]
): { id?: string; label: string; description?: string }[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const out: { id?: string; label: string; description?: string }[] = []
  for (const item of raw.slice(0, 16)) {
    if (typeof item === 'string') {
      const label = scrubDirectToolText(item, secrets).trim()
      if (label) {
        out.push({ label })
      }
      continue
    }
    if (!item || typeof item !== 'object' || !('label' in item) || typeof item.label !== 'string') {
      continue
    }
    const label = scrubDirectToolText(item.label, secrets).trim()
    if (!label) {
      continue
    }
    const id =
      'id' in item && typeof item.id === 'string'
        ? scrubDirectToolText(item.id, secrets).trim()
        : undefined
    const description =
      'description' in item && typeof item.description === 'string'
        ? scrubDirectToolText(item.description, secrets).trim()
        : undefined
    out.push({ ...(id ? { id } : {}), label, ...(description ? { description } : {}) })
  }
  return out
}
