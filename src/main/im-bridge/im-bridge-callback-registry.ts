// CSPRNG opaque short callback token registry (<= 64 UTF-8 bytes, owner-bound, single-use per target).
import { randomBytes } from 'node:crypto'
import { BoundedMap } from '../../shared/collections/bounded-map'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'

const MAX_CALLBACK_TOKENS = 2048
export const GOVERNANCE_CALLBACK_TTL_MS = 48 * 60 * 60_000
export const INLINE_PROMPT_CALLBACK_TTL_MS = 30 * 60_000

export type ImCallbackPayload =
  | {
      targetKind: 'governance'
      targetKey: string
      proposalId: string
      decision: 'approved' | 'rejected'
      screenAskId?: string
    }
  | {
      targetKind: 'governance_retry_note'
      targetKey: string
      proposalId: string
      runId: string
      screenAskId?: string
      expectedStepExecId?: string
      isHumanApproval?: boolean
    }
  | {
      targetKind: 'governance_retry_note_cancel'
      targetKey: string
      proposalId: string
    }
  | {
      targetKind: 'inline_approval'
      targetKey: string
      sessionId: string
      itemId: string
      screenAskId?: string
      optionId?: string
      fallbackCancel?: true
      actionLabel: string
    }
  | {
      targetKind: 'external_cli_ask'
      targetKey: string
      askId: string
      screenAskId: string
      decision: 'allow' | 'deny'
      actionLabel: string
    }
  | {
      targetKind: 'inline_question'
      targetKey: string
      sessionId: string
      itemId: string
      screenAskId?: string
      questionId: string
      optionId: string
      actionLabel: string
    }
  | {
      targetKind: 'inline_question_toggle'
      targetKey: string
      sessionId: string
      itemId: string
      screenAskId?: string
      questionId: string
      optionId: string
      actionLabel: string
    }
  | {
      targetKind: 'inline_question_submit'
      targetKey: string
      sessionId: string
      itemId: string
      screenAskId?: string
      questionId: string
    }
  | {
      targetKind: 'inline_question_text'
      targetKey: string
      sessionId: string
      itemId: string
      screenAskId?: string
      questionId: string
    }
  | {
      targetKind: 'inline_question_cancel'
      targetKey: string
      sessionId: string
      itemId: string
      screenAskId?: string
    }

function isNonTerminalCallbackKind(kind: ImCallbackPayload['targetKind']): boolean {
  return (
    kind === 'inline_question_toggle' ||
    kind === 'inline_question_text' ||
    kind === 'governance_retry_note' ||
    kind === 'governance_retry_note_cancel'
  )
}

export type StoredImCallbackEntry = ImCallbackPayload & {
  token: string
  channel: ImBridgeChannelId
  ownerUserId: string
  expiresAt: number
}

export type ImCallbackConsumeResult =
  | { ok: true; entry: StoredImCallbackEntry }
  | { ok: false; reason: 'unknown' | 'expired' | 'unauthorized' }

export class ImBridgeCallbackRegistry {
  private readonly tokensByTarget = new Map<string, Set<string>>()
  private readonly byToken = new BoundedMap<string, StoredImCallbackEntry>({
    maxEntries: MAX_CALLBACK_TOKENS,
    onEvict: (entry, token) => {
      const set = this.tokensByTarget.get(entry.targetKey)
      if (set) {
        set.delete(token)
        if (set.size === 0) {
          this.tokensByTarget.delete(entry.targetKey)
        }
      }
    }
  })
  private readonly now: () => number
  private onChange?: () => void

  constructor(options?: { now?: () => number; onChange?: () => void }) {
    this.now = options?.now ?? Date.now
    this.onChange = options?.onChange
  }

  setOnChange(listener?: () => void): void {
    this.onChange = listener
  }

  /** Exports all non-expired callback entries for atomic disk persistence. */
  exportEntries(now = this.now()): StoredImCallbackEntry[] {
    const out: StoredImCallbackEntry[] = []
    for (const entry of this.byToken.values()) {
      if (entry.expiresAt > now) {
        out.push({ ...entry })
      }
    }
    return out
  }

  /** Hydrates persisted non-expired callback entries on startup without overwriting newer live tokens. */
  hydrateEntries(entries: readonly StoredImCallbackEntry[], now = this.now()): void {
    for (const entry of entries) {
      if (entry.expiresAt <= now || this.byToken.has(entry.token)) {
        continue
      }
      this.byToken.set(entry.token, { ...entry })
      let set = this.tokensByTarget.get(entry.targetKey)
      if (!set) {
        set = new Set()
        this.tokensByTarget.set(entry.targetKey, set)
      }
      set.add(entry.token)
    }
  }

  /** Mints an opaque CSPRNG `im:<12-char-base64url>` token (15 bytes, well below Telegram's 64-byte limit). */
  issue(
    channel: ImBridgeChannelId,
    ownerUserId: string,
    payload: ImCallbackPayload,
    ttlMs?: number
  ): string {
    const token = `im:${randomBytes(9).toString('base64url')}`
    const defaultTtl =
      payload.targetKind === 'governance' || payload.targetKind === 'governance_retry_note'
        ? GOVERNANCE_CALLBACK_TTL_MS
        : INLINE_PROMPT_CALLBACK_TTL_MS
    const entry: StoredImCallbackEntry = {
      ...payload,
      token,
      channel,
      ownerUserId,
      expiresAt: this.now() + (ttlMs ?? defaultTtl)
    }
    this.byToken.set(token, entry)
    let set = this.tokensByTarget.get(payload.targetKey)
    if (!set) {
      set = new Set()
      this.tokensByTarget.set(payload.targetKey, set)
    }
    set.add(token)
    this.onChange?.()
    return token
  }

  /** Atomically validates owner+channel+TTL and consumes ALL sibling tokens for the same target. */
  consume(
    token: string,
    channel: ImBridgeChannelId,
    senderUserId: string
  ): ImCallbackConsumeResult {
    const entry = this.byToken.get(token)
    if (!entry) {
      return { ok: false, reason: 'unknown' }
    }
    if (entry.channel !== channel || entry.ownerUserId !== senderUserId) {
      return { ok: false, reason: 'unauthorized' }
    }
    if (this.now() >= entry.expiresAt) {
      this.invalidateTarget(entry.targetKey)
      return { ok: false, reason: 'expired' }
    }
    if (!isNonTerminalCallbackKind(entry.targetKind)) {
      this.invalidateTarget(entry.targetKey)
    }
    return { ok: true, entry }
  }

  /** Invalidates every issued token associated with `targetKey` (e.g. after Desktop resolution). */
  invalidateTarget(targetKey: string): void {
    const set = this.tokensByTarget.get(targetKey)
    if (!set) {
      return
    }
    for (const tok of set) {
      this.byToken.delete(tok)
    }
    this.tokensByTarget.delete(targetKey)
    this.onChange?.()
  }

  /** Invalidates every issued token for `(targetKey, channel)` only, preserving sibling channels' cards. */
  invalidateTargetChannel(targetKey: string, channel: ImBridgeChannelId): void {
    const set = this.tokensByTarget.get(targetKey)
    if (!set) {
      return
    }
    let removed = false
    for (const tok of Array.from(set)) {
      if (this.byToken.get(tok)?.channel === channel) {
        this.byToken.delete(tok)
        set.delete(tok)
        removed = true
      }
    }
    if (set.size === 0) {
      this.tokensByTarget.delete(targetKey)
    }
    if (removed) {
      this.onChange?.()
    }
  }

  /** Invalidates every issued token bound to a specific channel (e.g. on revokePairing / re-pair). */
  invalidateChannel(channel: ImBridgeChannelId): void {
    const tokensToRemove: string[] = []
    for (const [token, entry] of this.byToken.entries()) {
      if (entry.channel === channel) {
        tokensToRemove.push(token)
      }
    }
    for (const token of tokensToRemove) {
      const entry = this.byToken.get(token)
      this.byToken.delete(token)
      if (entry) {
        const set = this.tokensByTarget.get(entry.targetKey)
        if (set) {
          set.delete(token)
          if (set.size === 0) {
            this.tokensByTarget.delete(entry.targetKey)
          }
        }
      }
    }
    if (tokensToRemove.length > 0) {
      this.onChange?.()
    }
  }

  clear(): void {
    this.byToken.clear()
    this.tokensByTarget.clear()
  }
}
