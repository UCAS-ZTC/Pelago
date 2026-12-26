// Ephemeral 6-digit CSPRNG one-time pairing state machine (5m TTL, 5-try global lockout, P2P-only).
import { randomInt, timingSafeEqual } from 'node:crypto'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type {
  ImBridgeActivePairingInfo,
  ImBridgeChannelId,
  ImBridgeOwnerBinding
} from '../../shared/im-bridge/im-bridge-schemas'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import type { ImBridgeConfigStore } from './im-bridge-config-store'

export const IM_PAIRING_TTL_MS = 5 * 60_000
export const IM_PAIRING_MAX_ATTEMPTS = 5
const SIX_DIGIT_RE = /^\d{6}$/
const CONTROL_CHAR_RE = /\p{Cc}/u
const CONTROL_CHAR_GLOBAL_RE = /\p{Cc}+/gu

type PendingPairingEntry = {
  code: string
  expiresAt: number
  failedAttempts: number
}

export type ImPairingVerifyOutcome =
  | { status: 'paired'; owner: ImBridgeOwnerBinding }
  | { status: 'group_rejected' }
  | { status: 'invalid_sender' }
  | { status: 'no_active_code' }
  | { status: 'expired' }
  | { status: 'invalid'; attemptsRemaining: number }
  | { status: 'locked' }

function constantTimeCodeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.byteLength !== bufB.byteLength) {
    return false
  }
  return timingSafeEqual(bufA, bufB)
}

function isSafeBindingId(raw: string): boolean {
  const trimmed = raw.trim()
  return trimmed.length >= 1 && trimmed.length <= 128 && !CONTROL_CHAR_RE.test(trimmed)
}

function sanitizeDisplayName(raw: string | undefined): string | undefined {
  if (!raw) {
    return undefined
  }
  const clean = raw.replace(CONTROL_CHAR_GLOBAL_RE, ' ').replace(/\s+/g, ' ').trim()
  return clean ? sliceAtCodeUnitLimit(clean, 128) : undefined
}

export type ImBridgePairingChannelId = ImBridgeChannelId | 'weixinIlink'

export type ImPairingCodeCheckOutcome =
  | { status: 'verified' }
  | { status: 'no_active_code' }
  | { status: 'expired' }
  | { status: 'invalid'; attemptsRemaining: number }
  | { status: 'locked' }

export class ImBridgePairingStore {
  private readonly pending = new Map<ImBridgePairingChannelId, PendingPairingEntry>()
  private readonly generation = new Map<ImBridgePairingChannelId, number>()
  private readonly channelQueues = new Map<string, Promise<void>>()
  private readonly now: () => number

  constructor(
    private readonly configStore: Pick<ImBridgeConfigStore, 'setPairedOwner'>,
    options?: { now?: () => number }
  ) {
    this.now = options?.now ?? Date.now
  }

  private bumpGeneration(channel: ImBridgePairingChannelId): number {
    const next = (this.generation.get(channel) ?? 0) + 1
    this.generation.set(channel, next)
    return next
  }

  /** Generates a fresh 6-digit CSPRNG pairing code (replaces any prior code on this channel). */
  startPairing(channel: ImBridgePairingChannelId): ImBridgeActivePairingInfo {
    this.bumpGeneration(channel)
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
    const expiresAt = this.now() + IM_PAIRING_TTL_MS
    this.pending.set(channel, { code, expiresAt, failedAttempts: 0 })
    return { code, expiresAt, attemptsRemaining: IM_PAIRING_MAX_ATTEMPTS }
  }

  /** Returns public pairing metadata (never exposes the raw code outside `startPairing`). */
  getPublicPairingState(
    channel: ImBridgePairingChannelId
  ): { expiresAt: number; attemptsRemaining: number } | null {
    const entry = this.pending.get(channel)
    if (!entry) {
      return null
    }
    if (this.now() >= entry.expiresAt) {
      this.pending.delete(channel)
      return null
    }
    return {
      expiresAt: entry.expiresAt,
      attemptsRemaining: Math.max(0, IM_PAIRING_MAX_ATTEMPTS - entry.failedAttempts)
    }
  }

  clearPending(channel: ImBridgePairingChannelId): void {
    this.bumpGeneration(channel)
    this.pending.delete(channel)
  }

  private consumePendingCodeLocked(
    channel: ImBridgePairingChannelId,
    rawCode: string
  ):
    | { status: 'verified'; entry: PendingPairingEntry; consumedGen: number; now: number }
    | Exclude<ImPairingCodeCheckOutcome, { status: 'verified' }> {
    const entry = this.pending.get(channel)
    if (!entry) {
      return { status: 'no_active_code' }
    }
    const now = this.now()
    if (now >= entry.expiresAt) {
      this.pending.delete(channel)
      return { status: 'expired' }
    }
    const candidate = rawCode.trim()
    const matched = SIX_DIGIT_RE.test(candidate) && constantTimeCodeEqual(candidate, entry.code)
    if (!matched) {
      entry.failedAttempts += 1
      if (entry.failedAttempts >= IM_PAIRING_MAX_ATTEMPTS) {
        this.pending.delete(channel)
        return { status: 'locked' }
      }
      return {
        status: 'invalid',
        attemptsRemaining: IM_PAIRING_MAX_ATTEMPTS - entry.failedAttempts
      }
    }
    const consumedGen = this.bumpGeneration(channel)
    this.pending.delete(channel)
    return { status: 'verified', entry, consumedGen, now }
  }

  /** Verifies and consumes an active owner-initiated CSPRNG 6-digit pairing challenge (single-use, 5-try lockout). */
  verifyPairingCode(
    channel: ImBridgePairingChannelId,
    rawCode: string
  ): Promise<ImPairingCodeCheckOutcome> {
    return runKeyedSerializedOperation(this.channelQueues, channel, async () => {
      const outcome = this.consumePendingCodeLocked(channel, rawCode)
      return outcome.status === 'verified' ? { status: 'verified' } : outcome
    })
  }

  /** Verifies `/pair <code>` strictly in P2P DM; invalidates globally after 5 failures or single use. */
  verifyAndBind(
    channel: ImBridgeChannelId,
    input: {
      rawCode: string
      senderUserId: string
      senderDisplayName?: string
      dmChatId: string
      isPrivateChat: boolean
    }
  ): Promise<ImPairingVerifyOutcome> {
    return runKeyedSerializedOperation(this.channelQueues, channel, async () => {
      if (!input.isPrivateChat) {
        return { status: 'group_rejected' }
      }
      if (!isSafeBindingId(input.senderUserId) || !isSafeBindingId(input.dmChatId)) {
        return { status: 'invalid_sender' }
      }
      const checked = this.consumePendingCodeLocked(channel, input.rawCode)
      if (checked.status !== 'verified') {
        return checked
      }
      const { entry, consumedGen, now } = checked
      const displayName = sanitizeDisplayName(input.senderDisplayName)
      const owner: ImBridgeOwnerBinding = {
        ownerUserId: input.senderUserId.trim(),
        ...(displayName ? { ownerDisplayName: displayName } : {}),
        dmChatId: input.dmChatId.trim(),
        pairedAt: now
      }
      try {
        await this.configStore.setPairedOwner(channel, owner)
      } catch (err) {
        if (this.generation.get(channel) === consumedGen && this.now() < entry.expiresAt) {
          this.pending.set(channel, entry)
        }
        throw err
      }
      return { status: 'paired', owner }
    })
  }

  revokePairing(channel: ImBridgeChannelId): Promise<void> {
    return runKeyedSerializedOperation(this.channelQueues, channel, async () => {
      this.bumpGeneration(channel)
      this.pending.delete(channel)
      await this.configStore.setPairedOwner(channel, null)
    })
  }
}

export type ImSenderAllowlist = {
  allowedUserIds?: readonly string[]
  allowedChatIds?: readonly string[]
}

/** Fail-closed sender verification: true ONLY for the paired owner DM or explicitly approved allowlist user/group. */
export function isVerifiedPairedOwnerMessage(
  pairedOwner: ImBridgeOwnerBinding | null,
  input: { senderUserId: string; chatId: string; isPrivateChat: boolean },
  allowlist?: ImSenderAllowlist
): boolean {
  if (!input.senderUserId || !input.chatId) {
    return false
  }
  if (input.isPrivateChat) {
    if (
      pairedOwner &&
      input.senderUserId === pairedOwner.ownerUserId &&
      input.chatId === pairedOwner.dmChatId
    ) {
      return true
    }
    return Boolean(allowlist?.allowedUserIds?.includes(input.senderUserId))
  }
  return Boolean(allowlist?.allowedChatIds?.includes(input.chatId))
}
