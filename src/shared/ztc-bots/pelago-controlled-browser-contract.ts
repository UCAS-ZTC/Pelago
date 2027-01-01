// Shared contracts, partition constant & owner-only RPC schemas for Controlled Built-in Browser (R2-2).
import * as z from 'zod'
import {
  SHARED_CARD_BROWSER_TOOL_NAMES,
  type SharedCardBrowserToolName
} from '../pelago-tools'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

/** Dedicated persistent Electron partition for built-in employee browser automation (isolated from user's `persist:orca-browser`). */
export const PELAGO_BOT_BROWSER_PARTITION = 'persist:pelago-bot-browser'

const SAFE_BROWSER_PROFILE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/

/** Normalizes an optional department/bot browser profile ID (`dept-<id>` or `bot-<id>`) for session partition isolation. */
export function normalizeControlledBrowserProfileId(raw?: string | null): string | null {
  if (typeof raw !== 'string') {
    return null
  }
  const trimmed = raw.trim()
  if (!trimmed) {
    return null
  }
  const safe = trimmed.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64)
  return SAFE_BROWSER_PROFILE_ID_RE.test(safe) ? safe : null
}

/** Resolves the isolated Electron partition for a specific department/bot profile or default owner profile. */
export function resolveControlledBrowserPartition(profileId?: string | null): string {
  const normalized = normalizeControlledBrowserProfileId(profileId)
  return normalized ? `${PELAGO_BOT_BROWSER_PARTITION}:${normalized}` : PELAGO_BOT_BROWSER_PARTITION
}

export const PELAGO_CONTROLLED_BROWSER_TOOL_NAMES: readonly SharedCardBrowserToolName[] =
  SHARED_CARD_BROWSER_TOOL_NAMES

export type PelagoControlledBrowserToolName = SharedCardBrowserToolName

const CONTROLLED_BROWSER_TOOL_SET: ReadonlySet<string> = new Set(
  PELAGO_CONTROLLED_BROWSER_TOOL_NAMES
)

const CONTROLLED_BROWSER_MUTATING_TOOL_SET: ReadonlySet<string> = new Set([
  'browser_click',
  'browser_type'
])

export function isPelagoControlledBrowserToolName(
  name: string
): name is PelagoControlledBrowserToolName {
  return CONTROLLED_BROWSER_TOOL_SET.has(name)
}

export function isPelagoControlledBrowserMutatingTool(name: string): boolean {
  return CONTROLLED_BROWSER_MUTATING_TOOL_SET.has(name)
}

export type PelagoControlledBrowserProfileKind = 'default' | 'department' | 'bot' | 'custom'

export type PelagoControlledBrowserProfileSummary = {
  /** Null represents the personal default partition (`persist:pelago-bot-browser`). */
  profileId: string | null
  kind: PelagoControlledBrowserProfileKind
  label: string
  partitionName: string
  signedInDomainCount: number
  signedInDomains: string[]
  activeBotPages: number
  persistedOnDisk: boolean
}

export type PelagoControlledBrowserProfilesResult = {
  available: boolean
  profiles: PelagoControlledBrowserProfileSummary[]
  totalSignedInDomainCount: number
}

export type PelagoControlledBrowserSessionStatus = {
  available: boolean
  partitionName: string
  profileId?: string
  signedInDomainCount: number
  signedInDomains: string[]
  activeBotPages: number
  loginWindowOpen: boolean
  /** Optional profile inventory for UI profile selector (default + departments + bots + persisted disk partitions). */
  profiles?: PelagoControlledBrowserProfileSummary[]
  totalSignedInDomainCount?: number
}

export type PelagoControlledBrowserOpenLoginResult = {
  ok: boolean
  openedUrl: string
  alreadyOpen: boolean
  profileId?: string
  error?: string
}

export type PelagoControlledBrowserClearResult = {
  ok: boolean
  clearedDomains: number
  closedBotPages: number
  clearedPartitions?: number
}

export const PelagoBrowserStatusParams = lazyZodSchema(() =>
  z.strictObject({
    profileId: z.string().trim().max(64).optional()
  })
)

export const PelagoBrowserListProfilesParams = lazyZodSchema(() => z.strictObject({}))

export const PelagoBrowserOpenLoginParams = lazyZodSchema(() =>
  z.strictObject({
    url: z.string().trim().max(2048).optional(),
    profileId: z.string().trim().max(64).optional(),
    profileLabel: z.string().trim().max(80).optional()
  })
)

export const PelagoBrowserClearSessionParams = lazyZodSchema(() =>
  z.strictObject({
    profileId: z.string().trim().max(64).optional()
  })
)
