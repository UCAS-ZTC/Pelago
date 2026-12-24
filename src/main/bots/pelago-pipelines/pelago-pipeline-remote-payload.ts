// Payload scrubbing, decoding, canonical JSON hashing, and claim extraction for remote A2A steps.
import type { PelagoA2aTask } from '../../../shared/pelago-a2a/pelago-a2a-contract'
import type { PelagoClaimInput } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { scrubA2aOutboundText } from '../../pelago-a2a/pelago-a2a-card-projector'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'

export function scrubRemoteValue(value: unknown, secrets: readonly string[], depth = 6): unknown {
  if (depth < 0) {
    return null
  }
  if (typeof value === 'string') {
    return scrubA2aOutboundText(value, secrets)
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubRemoteValue(item, secrets, depth - 1))
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype' && k !== 'absolutePath') {
        out[k] = scrubRemoteValue(v, secrets, depth - 1)
      }
    }
    return out
  }
  return value
}

/** Extracts candidate claims from a remote A2A task for local 0-Token zero-trust verification. */
export function extractClaimsFromA2aTask(
  mergedData: Record<string, unknown>,
  summaryText: string
): PelagoClaimInput[] {
  const claims: PelagoClaimInput[] = []
  const rawClaims = Array.isArray(mergedData.claims) ? mergedData.claims : []
  for (const entry of rawClaims.slice(0, 100)) {
    if (typeof entry === 'string' && entry.trim()) {
      claims.push({ extractionClass: 'remote_claim', extractionText: entry.trim().slice(0, 500) })
    } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>
      const text =
        typeof obj.extractionText === 'string'
          ? obj.extractionText.trim()
          : typeof obj.text === 'string'
            ? obj.text.trim()
            : ''
      if (text) {
        const cls =
          typeof obj.extractionClass === 'string' && obj.extractionClass.trim()
            ? obj.extractionClass.trim().slice(0, 64)
            : 'remote_claim'
        claims.push({ extractionClass: cls, extractionText: text.slice(0, 500) })
      }
    }
  }
  if (claims.length > 0) {
    return claims
  }
  // Fallback: split non-empty lines from remote summary text for deterministic alignment.
  for (const line of summaryText.split(/\r?\n/)) {
    const cleaned = line.replace(/^[\s\-*\u2022\d.)]+/, '').trim()
    if (cleaned.length >= 4 && claims.length < 40) {
      claims.push({ extractionClass: 'remote_statement', extractionText: cleaned.slice(0, 500) })
    }
  }
  return claims
}

export function decodeA2aTaskPayload(
  task: PelagoA2aTask,
  secrets: readonly string[]
): { summaryText: string; data: Record<string, unknown> } {
  const texts: string[] = []
  let data: Record<string, unknown> = {}
  const collectParts = (parts: unknown) => {
    if (!Array.isArray(parts)) {
      return
    }
    for (const part of parts) {
      if (!part || typeof part !== 'object' || Array.isArray(part)) {
        continue
      }
      const p = part as Record<string, unknown>
      if (p.kind === 'text' && typeof p.text === 'string' && p.text.trim()) {
        texts.push(scrubDirectToolText(p.text, secrets))
      } else if (
        p.kind === 'data' &&
        p.data &&
        typeof p.data === 'object' &&
        !Array.isArray(p.data) &&
        !hasForbiddenJsonKey(p.data)
      ) {
        const clean = scrubRemoteValue(p.data, secrets)
        if (clean && typeof clean === 'object' && !Array.isArray(clean)) {
          data = { ...data, ...(clean as Record<string, unknown>) }
        }
      }
    }
  }
  collectParts(task.status.message?.parts)
  if (Array.isArray(task.artifacts)) {
    for (const art of task.artifacts) {
      if (art && typeof art === 'object') {
        collectParts(art.parts)
      }
    }
  }
  const summaryText =
    texts.join('\n\n').trim() ||
    (typeof data.summary === 'string' ? data.summary : JSON.stringify(data).slice(0, 2_000))
  return { summaryText, data }
}

export function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJson)
  }
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key]
      if (entry !== undefined) {
        sorted[key] = canonicalizeJson(entry)
      }
    }
    return sorted
  }
  return value
}
