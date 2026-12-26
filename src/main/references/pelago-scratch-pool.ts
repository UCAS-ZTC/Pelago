// 30-minute ephemeral `scratch` reference pool with immutable `cited_at` permanent preservation.
import { randomBytes } from 'node:crypto'
import type {
  PelagoScratchKind,
  PelagoScratchPayload,
  PelagoScratchReference
} from '../../shared/references/pelago-reference-contracts'
import {
  PELAGO_SCRATCH_MAX_TEXT_CHARS,
  PELAGO_SCRATCH_REMIND_BEFORE_MS,
  PELAGO_SCRATCH_TTL_MS
} from '../../shared/references/pelago-reference-kinds'
import {
  extractPelagoInlineReferences,
  formatPelagoReferenceUri,
  parsePelagoReferenceUri,
  sanitizePelagoReferenceLabel
} from '../../shared/references/pelago-reference-uri'
import type { PelagoReferenceStore } from './pelago-reference-store'

export type CreatePelagoScratchInput = {
  kind: PelagoScratchKind
  label?: string | null
  payload: PelagoScratchPayload
  sessionId?: string | null
  workspaceId?: string | null
}

export type SweepPelagoScratchResult = {
  readonly expired: readonly PelagoScratchReference[]
  readonly expiring: readonly PelagoScratchReference[]
}

const HTTP_URL_RE = /^https?:\/\//i

function extractScratchId(idOrUri: string): string | null {
  const trimmed = idOrUri.trim()
  if (!trimmed) {
    return null
  }
  const parsed = parsePelagoReferenceUri(trimmed)
  if (parsed) {
    return parsed.kind === 'scratch' ? parsed.id : null
  }
  return /^scr-[a-f0-9]{6,32}$/i.test(trimmed) ? trimmed : null
}

function buildValidatedPayload(input: CreatePelagoScratchInput): {
  payload: PelagoScratchPayload
  fallbackLabel: string
} {
  const payload: PelagoScratchPayload = {}
  switch (input.kind) {
    case 'text': {
      const text = (input.payload.text ?? '').replace(/\r\n/g, '\n').trim()
      if (!text) {
        throw new Error('Scratch text reference cannot be empty.')
      }
      payload.text = text.slice(0, PELAGO_SCRATCH_MAX_TEXT_CHARS)
      if (input.payload.url) { payload.url = input.payload.url.trim() }
      if (input.payload.title) { payload.title = input.payload.title.trim() }
      return { payload, fallbackLabel: (text.split('\n', 1)[0] ?? text).slice(0, 48) }
    }
    case 'web': {
      const url = (input.payload.url ?? '').trim()
      if (!HTTP_URL_RE.test(url)) { throw new Error('Scratch web reference requires an http(s) URL.') }
      payload.url = url
      const title = (input.payload.title ?? '').trim()
      if (title) { payload.title = title }
      const text = (input.payload.text ?? '').replace(/\r\n/g, '\n').trim()
      if (text) { payload.text = text.slice(0, PELAGO_SCRATCH_MAX_TEXT_CHARS) }
      return { payload, fallbackLabel: title || url }
    }
    case 'file': {
      const parsed = input.payload.fileUri ? parsePelagoReferenceUri(input.payload.fileUri) : null
      if (!parsed || parsed.kind !== 'file') {
        throw new Error('Scratch file reference requires a valid pelago://file/... URI.')
      }
      payload.fileUri = parsed.uri
      return { payload, fallbackLabel: parsed.segments.at(-1) ?? parsed.id }
    }
    case 'image': {
      const url = (input.payload.url ?? '').trim()
      if (!url) { throw new Error('Scratch image reference requires a URL or path.') }
      payload.url = url
      if (input.payload.filename) { payload.filename = input.payload.filename.trim() }
      if (input.payload.mediaType) { payload.mediaType = input.payload.mediaType.trim() }
      return { payload, fallbackLabel: payload.filename || 'image clip' }
    }
  }
}

export class PelagoScratchPool {
  constructor(
    private readonly store: PelagoReferenceStore,
    private readonly onChanged?: (uri?: string) => void
  ) {}

  /** Stores a transient clip with a 30-minute TTL (`pelago://scratch/<id>`). */
  create(input: CreatePelagoScratchInput, now = Date.now()): PelagoScratchReference {
    const { payload, fallbackLabel } = buildValidatedPayload(input)
    const id = `scr-${randomBytes(5).toString('hex')}`
    const label = sanitizePelagoReferenceLabel(input.label || fallbackLabel)
    const created = this.store.insertScratch({
      id,
      kind: input.kind,
      label,
      payload,
      sessionId: input.sessionId ?? null,
      workspaceId: input.workspaceId ?? null,
      createdAt: now,
      expiresAt: now + PELAGO_SCRATCH_TTL_MS
    })
    this.onChanged?.(created.uri)
    return created
  }

  get(idOrUri: string, now = Date.now()): PelagoScratchReference | null {
    const id = extractScratchId(idOrUri)
    if (!id) {
      return null
    }
    this.sweepExpired(now)
    return this.store.getScratch(id)
  }

  list(options: { includeExpired?: boolean; limit?: number; now?: number } = {}): PelagoScratchReference[] {
    this.sweepExpired(options.now ?? Date.now())
    return this.store.listScratch({
      includeExpired: options.includeExpired,
      limit: options.limit
    })
  }

  /**
   * Immutable Preservation on Citation:
   * The moment a scratch clip is cited in a sent message, stamp `cited_at` and clear `expires_at`
   * so historical messages NEVER break with missing `pelago://scratch/...` links.
   */
  markCited(
    idOrUri: string,
    sessionId: string,
    now = Date.now(),
    messageId?: string
  ): PelagoScratchReference | null {
    const id = extractScratchId(idOrUri)
    if (!id) {
      return null
    }
    const existing = this.store.getScratch(id)
    if (!existing) {
      return null
    }
    if (existing.expiredAt !== null && existing.citedAt === null) {
      // Already expired & emptied before ever being cited: cannot resurrect emptied payload.
      return existing
    }
    const updated = this.store.updateScratch(id, {
      citedAt: existing.citedAt ?? now,
      citedInSessionId: existing.citedInSessionId ?? sessionId,
      expiresAt: null,
      promotedUri: existing.promotedUri ?? existing.uri
    })
    if (updated) {
      this.store.recordBacklink({
        referenceUri: updated.uri,
        sourceSessionId: sessionId,
        sourceMessageId: messageId ?? `cite-${now}`,
        label: updated.label,
        citedAt: now
      })
      this.onChanged?.(updated.uri)
    }
    return updated
  }

  /**
   * Scans an outgoing/persisted message for `pelago://` tokens:
   * records backlinks for all references and permanently pins every cited `pelago://scratch/<id>`.
   */
  citeReferencesInMessage(input: {
    text: string
    sessionId: string
    messageId: string
    now?: number
  }): { citedScratchIds: string[]; referencedUris: string[] } {
    const now = input.now ?? Date.now()
    const tokens = extractPelagoInlineReferences(input.text)
    const citedScratchIds: string[] = []
    const referencedUris: string[] = []
    const seen = new Set<string>()
    for (const token of tokens) {
      if (seen.has(token.ref.uri)) {
        continue
      }
      seen.add(token.ref.uri)
      referencedUris.push(token.ref.uri)
      this.store.recordBacklink({
        referenceUri: token.ref.uri,
        sourceSessionId: input.sessionId,
        sourceMessageId: input.messageId,
        label: token.label,
        citedAt: now
      })
      if (token.ref.kind === 'scratch') {
        const pinned = this.markCited(token.ref.id, input.sessionId, now, input.messageId)
        if (pinned && pinned.citedAt !== null) {
          citedScratchIds.push(pinned.id)
        }
      }
    }
    return { citedScratchIds, referencedUris }
  }

  /**
   * Retires a scratch item from the active tray:
   * - If uncited, deletes the row completely.
   * - If cited, preserves the payload immutably (never breaks historical conversations).
   */
  delete(idOrUri: string, now = Date.now()): { deleted: boolean; preservedBecauseCited: boolean } {
    const id = extractScratchId(idOrUri)
    if (!id) {
      return { deleted: false, preservedBecauseCited: false }
    }
    const existing = this.store.getScratch(id)
    if (!existing) {
      return { deleted: false, preservedBecauseCited: false }
    }
    const cited = existing.citedAt !== null || this.store.hasBacklink(existing.uri)
    if (cited) {
      this.store.updateScratch(id, {
        citedAt: existing.citedAt ?? now,
        expiresAt: null,
        expiredAt: existing.expiredAt ?? now
      })
      this.onChanged?.(existing.uri)
      return { deleted: false, preservedBecauseCited: true }
    }
    const deleted = this.store.deleteScratchRow(id)
    if (deleted) {
      this.onChanged?.(formatPelagoReferenceUri('scratch', id))
    }
    return { deleted, preservedBecauseCited: false }
  }

  /**
   * Expires uncited clips past their 30-min TTL (empties payload, keeps tombstone row for honest resolution)
   * and preserves cited clips intact. Idempotent & zero-timer friendly.
   */
  sweepExpired(now = Date.now()): SweepPelagoScratchResult {
    const expired: PelagoScratchReference[] = []
    const expiring: PelagoScratchReference[] = []
    const rows = this.store.listScratch({ includeExpired: false, limit: 200 })
    for (const row of rows) {
      if (row.expiresAt === null) {
        continue
      }
      const cited = row.citedAt !== null || this.store.hasBacklink(row.uri)
      if (cited) {
        // Cited items are permanently preserved and cleared of TTL expiry.
        this.store.updateScratch(row.id, {
          citedAt: row.citedAt ?? now,
          expiresAt: null,
          promotedUri: row.promotedUri ?? row.uri
        })
        continue
      }
      if (row.expiresAt <= now) {
        const retired = this.store.updateScratch(row.id, {
          expiredAt: now,
          expiresAt: null,
          payload: {}
        })
        if (retired) {
          expired.push(retired)
          this.onChanged?.(retired.uri)
        }
      } else if (row.expiresAt - now <= PELAGO_SCRATCH_REMIND_BEFORE_MS && row.remindedAt === null) {
        const reminded = this.store.updateScratch(row.id, { remindedAt: now })
        if (reminded) {
          expiring.push(reminded)
        }
      }
    }
    return { expired, expiring }
  }
}
