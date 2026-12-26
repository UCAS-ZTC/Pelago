// Verbatim-verified temporalIndex linking `pelago://` references to exact source excerpts and dates.
import { createHash } from 'node:crypto'
import type {
  PelagoTemporalIndexEntry,
  PelagoTemporalState
} from '../../shared/references/pelago-reference-contracts'
import {
  extractPelagoInlineReferences,
  parsePelagoReferenceUri
} from '../../shared/references/pelago-reference-uri'
import type { PelagoReferenceStore } from './pelago-reference-store'

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const ISO_DATE_SCAN_RE = /\b(\d{4}-\d{2}-\d{2})\b/g
const MAX_QUOTE_CHARS = 2400

export type TemporalClaimInput = {
  referenceUri: string
  excerptQuote: string
  state: PelagoTemporalState
  eventDate?: string | null
  dueDate?: string | null
  completedDate?: string | null
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

export function isValidIsoCalendarDay(raw: string | null | undefined): raw is string {
  if (!raw || !ISO_DATE_RE.test(raw)) {
    return false
  }
  const parsed = Date.parse(`${raw}T00:00:00.000Z`)
  if (!Number.isFinite(parsed)) {
    return false
  }
  return new Date(parsed).toISOString().slice(0, 10) === raw
}

export function computeTemporalSourceHash(sourceText: string, sourceSentAt: number): string {
  return sha256Hex(JSON.stringify([sourceText, sourceSentAt]))
}

/** Verifies that an entry's quote is a verbatim contiguous substring of `sourceText` and hashes match. */
export function verifyTemporalEntryAgainstSource(
  entry: Pick<PelagoTemporalIndexEntry, 'excerptQuote' | 'sourceHash' | 'state' | 'completedDate'>,
  sourceText: string,
  sourceSentAt?: number
): { valid: boolean; reason?: string } {
  if (!entry.excerptQuote || !sourceText.includes(entry.excerptQuote)) {
    return { valid: false, reason: 'Excerpt quote is not a verbatim substring of the original source.' }
  }
  if (entry.state !== 'completed' && entry.completedDate !== null) {
    return { valid: false, reason: 'Non-completed claim cannot carry a completedDate.' }
  }
  if (sourceSentAt !== undefined) {
    const expectedHash = computeTemporalSourceHash(sourceText, sourceSentAt)
    if (entry.sourceHash !== expectedHash) {
      return { valid: false, reason: 'Original source text hash diverged since indexing.' }
    }
  }
  return { valid: true }
}

/**
 * Extracts deterministic 0-token verbatim excerpts around each `pelago://` inline reference
 * in `sourceText`, capturing any explicit ISO calendar dates (`YYYY-MM-DD`) within that excerpt.
 */
export function extractDeterministicTemporalClaims(sourceText: string): TemporalClaimInput[] {
  const tokens = extractPelagoInlineReferences(sourceText)
  if (tokens.length === 0) {
    return []
  }
  const claims: TemporalClaimInput[] = []
  const seen = new Set<string>()
  for (const token of tokens) {
    if (seen.has(token.ref.uri)) {
      continue
    }
    seen.add(token.ref.uri)
    const lineStart = sourceText.lastIndexOf('\n', token.start)
    const lineEnd = sourceText.indexOf('\n', token.end)
    const start = lineStart === -1 ? 0 : lineStart + 1
    const end = lineEnd === -1 ? sourceText.length : lineEnd
    let quote = sourceText.slice(start, end)
    if (quote.length > MAX_QUOTE_CHARS) {
      const half = Math.floor(MAX_QUOTE_CHARS / 2)
      const sliceStart = Math.max(start, token.start - half)
      const sliceEnd = Math.min(end, sliceStart + MAX_QUOTE_CHARS)
      quote = sourceText.slice(sliceStart, sliceEnd)
    }
    if (!quote.trim()) {
      continue
    }
    const dates: string[] = []
    for (const m of quote.matchAll(ISO_DATE_SCAN_RE)) {
      if (m[1] && isValidIsoCalendarDay(m[1])) {
        dates.push(m[1])
      }
    }
    claims.push({
      referenceUri: token.ref.uri,
      excerptQuote: quote,
      state: 'cited',
      eventDate: dates[0] ?? null,
      dueDate: dates[1] ?? null,
      completedDate: null
    })
  }
  return claims
}

export class PelagoTemporalIndex {
  constructor(private readonly store: PelagoReferenceStore) {}

  /**
   * Validates and records verbatim-grounded temporal links for a message.
   * Fail-closed: rejects any claim whose `excerptQuote` is not an exact contiguous substring
   * of `sourceText`, or whose `completedDate` violates `state === 'completed'`.
   */
  indexMessageClaims(input: {
    sessionId: string
    messageId: string
    sourceText: string
    sourceSentAt: number
    claims: readonly TemporalClaimInput[]
    now?: number
  }): {
    indexed: PelagoTemporalIndexEntry[]
    rejected: { referenceUri: string; reason: string }[]
  } {
    const now = input.now ?? Date.now()
    const sourceHash = computeTemporalSourceHash(input.sourceText, input.sourceSentAt)
    const indexed: PelagoTemporalIndexEntry[] = []
    const rejected: { referenceUri: string; reason: string }[] = []

    for (const claim of input.claims) {
      const parsedUri = parsePelagoReferenceUri(claim.referenceUri)
      if (!parsedUri) {
        rejected.push({ referenceUri: claim.referenceUri, reason: 'Invalid pelago:// reference URI.' })
        continue
      }
      const quote = claim.excerptQuote
      if (!quote || quote.length > MAX_QUOTE_CHARS || !input.sourceText.includes(quote)) {
        rejected.push({
          referenceUri: parsedUri.uri,
          reason: 'Quote is not a verbatim contiguous substring of original source text.'
        })
        continue
      }
      const eventDate = claim.eventDate ?? null
      const dueDate = claim.dueDate ?? null
      const completedDate = claim.completedDate ?? null
      if (
        (eventDate !== null && !isValidIsoCalendarDay(eventDate)) ||
        (dueDate !== null && !isValidIsoCalendarDay(dueDate)) ||
        (completedDate !== null && !isValidIsoCalendarDay(completedDate))
      ) {
        rejected.push({ referenceUri: parsedUri.uri, reason: 'Invalid ISO YYYY-MM-DD date value.' })
        continue
      }
      if (claim.state !== 'completed' && completedDate !== null) {
        rejected.push({
          referenceUri: parsedUri.uri,
          reason: 'Only completed claims may specify a completedDate.'
        })
        continue
      }
      const entry: PelagoTemporalIndexEntry = {
        id: sha256Hex(
          JSON.stringify([input.sessionId, input.messageId, parsedUri.uri, quote, claim.state])
        ).slice(0, 32),
        referenceUri: parsedUri.uri,
        sessionId: input.sessionId,
        messageId: input.messageId,
        sourceHash,
        excerptQuote: quote,
        eventDate,
        dueDate,
        completedDate,
        state: claim.state,
        recordedAt: now,
        sourceSentAt: input.sourceSentAt,
        verifiedVerbatim: true
      }
      indexed.push(entry)
    }

    if (indexed.length > 0) {
      this.store.upsertTemporalEntries(indexed)
    }
    return { indexed, rejected }
  }

  /** Automatically indexes all `pelago://` citations in a message using 0-token verbatim excerpts. */
  indexMessageReferences(input: {
    sessionId: string
    messageId: string
    sourceText: string
    sourceSentAt: number
    now?: number
  }): PelagoTemporalIndexEntry[] {
    const claims = extractDeterministicTemporalClaims(input.sourceText)
    if (claims.length === 0) {
      return []
    }
    return this.indexMessageClaims({ ...input, claims }).indexed
  }

  query(filter: {
    referenceUri?: string
    sessionId?: string
    startDate?: string
    endDate?: string
    limit?: number
  }): PelagoTemporalIndexEntry[] {
    return this.store.queryTemporalEntries(filter)
  }
}
