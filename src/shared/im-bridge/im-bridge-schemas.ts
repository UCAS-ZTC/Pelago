// Shared lazy Zod schemas & types for Pelago's Bidirectional IM Remote Control Bridge (Feishu/Lark + Telegram).
import { z } from 'zod'
import { isForbiddenHostLabel } from '../model-fabric/model-fabric-url-normalization'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  defaultImBridgeVoiceConfig,
  ImBridgeVoiceConfigSchema,
  type ImBridgeVoiceConfig,
  type ImBridgeVoiceReadiness,
  type TelegramCommandSyncStatus
} from './im-bridge-diagnostics-schemas'
import type {
  BlockedSenderEntry,
  ImBridgeExtendedSnapshotSection
} from './im-bridge-extended-schemas'
export * from './im-bridge-diagnostics-schemas'
export * from './im-bridge-extended-schemas'

export const IM_BRIDGE_CHANNELS = ['feishu', 'telegram'] as const
export type ImBridgeChannelId = (typeof IM_BRIDGE_CHANNELS)[number]
export const ImBridgeChannelIdSchema = lazyZodSchema(() => z.enum(IM_BRIDGE_CHANNELS))

export const FEISHU_DOMAINS = ['feishu', 'lark'] as const
export type FeishuDomain = (typeof FEISHU_DOMAINS)[number]
export const FeishuDomainSchema = lazyZodSchema(() => z.enum(FEISHU_DOMAINS))

export const IM_BRIDGE_STATES = [
  'disabled',
  'disconnected',
  'connecting',
  'connected',
  'configured',
  'ready',
  'error'
] as const
export type ImBridgeConnectionState = (typeof IM_BRIDGE_STATES)[number]

const CONTROL_CHAR_RE = /\p{Cc}/u
const WHITESPACE_RE = /\s/

export const DEFAULT_IM_BRIEFING_TIME = '09:00'
export const IM_BRIEFING_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

export function isValidImBriefingTime(val: string): boolean {
  return IM_BRIEFING_TIME_RE.test(val.trim())
}

export function parseImBriefingTime(val?: string): { hour: number; minute: number } {
  const match = val ? IM_BRIEFING_TIME_RE.exec(val.trim()) : null
  if (!match) {
    return { hour: 9, minute: 0 }
  }
  return { hour: Number(match[1]), minute: Number(match[2]) }
}

function noControlChars(val: string): boolean {
  return !CONTROL_CHAR_RE.test(val)
}

/** Validates and normalizes an optional custom Feishu/Telegram HTTP(S) base URL. */
export function normalizeImBridgeBaseUrl(raw: string): string {
  if (CONTROL_CHAR_RE.test(raw)) {
    throw new Error('Base URL must not contain control characters.')
  }
  const trimmed = raw.trim()
  if (trimmed.length === 0 || WHITESPACE_RE.test(trimmed)) {
    throw new Error('Base URL cannot be empty or contain whitespace.')
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Base URL is malformed.')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported base URL scheme: ${parsed.protocol}`)
  }
  if (parsed.username || parsed.password) {
    throw new Error('Base URL must not contain embedded credentials.')
  }
  if (parsed.search || parsed.hash) {
    throw new Error('Base URL must not contain query strings or fragments.')
  }
  if (isForbiddenHostLabel(parsed.hostname)) {
    throw new Error(`Blocked base URL hostname: ${parsed.hostname}`)
  }
  const rawPath = trimmed.slice(parsed.origin.length)
  if (rawPath.split('/').some((seg) => seg === '..' || seg === '.')) {
    throw new Error('Base URL must not contain dot path segments.')
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '')
  return `${parsed.origin}${cleanPath}`
}

function isValidCustomBaseUrl(raw: string): boolean {
  try {
    normalizeImBridgeBaseUrl(raw)
    return true
  } catch {
    return false
  }
}

export type ImBridgePushSubscriptions = {
  governanceApprovals: boolean
  inlineToolApprovals: boolean
  failFastAlerts: boolean
  delegationReports: boolean
  briefingDigests: boolean
}

export function defaultImBridgePushSubscriptions(): ImBridgePushSubscriptions {
  return {
    governanceApprovals: true,
    inlineToolApprovals: true,
    failFastAlerts: true,
    delegationReports: true,
    briefingDigests: false
  }
}

export const ImBridgePushSubscriptionsSchema = lazyZodSchema(() =>
  z.strictObject({
    governanceApprovals: z.boolean().default(true),
    inlineToolApprovals: z.boolean().default(true),
    failFastAlerts: z.boolean().default(true),
    delegationReports: z.boolean().default(true),
    briefingDigests: z.boolean().default(false)
  })
)

export type ImBridgeOwnerBinding = {
  ownerUserId: string
  ownerDisplayName?: string
  dmChatId: string
  pairedAt: number
  activeBotId?: string
}

export const ImBridgeOwnerBindingSchema = lazyZodSchema(() =>
  z.strictObject({
    ownerUserId: z.string().trim().min(1).max(128).refine(noControlChars),
    ownerDisplayName: z.string().trim().min(1).max(128).refine(noControlChars).optional(),
    dmChatId: z.string().trim().min(1).max(128).refine(noControlChars),
    pairedAt: z.number().int().nonnegative(),
    activeBotId: z.string().trim().min(1).max(128).refine(noControlChars).optional()
  })
)

export type FeishuChannelStoredConfig = {
  enabled: boolean
  domain: FeishuDomain
  appId: string
  defaultBotId?: string
  customBaseUrl?: string
  allowPrivateNetwork: boolean
  useSystemProxy?: boolean
  briefingTime?: string
  replyInThread?: boolean
  allowedUserIds?: string[]
  allowedChatIds?: string[]
  pushSubscriptions: ImBridgePushSubscriptions
  pairedOwner: ImBridgeOwnerBinding | null
}

export const FeishuChannelStoredConfigSchema = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean().default(false),
    domain: z.enum(FEISHU_DOMAINS).default('feishu'),
    appId: z.string().trim().max(128).refine(noControlChars).default(''),
    defaultBotId: z.string().trim().min(1).max(128).refine(noControlChars).optional(),
    customBaseUrl: z.string().trim().min(1).max(512).refine(isValidCustomBaseUrl).optional(),
    allowPrivateNetwork: z.boolean().default(false),
    useSystemProxy: z.boolean().optional(),
    briefingTime: z.string().trim().regex(IM_BRIEFING_TIME_RE).optional(),
    replyInThread: z.boolean().optional(),
    allowedUserIds: z.array(z.string().trim().min(1).max(128).refine(noControlChars)).max(100).optional(),
    allowedChatIds: z.array(z.string().trim().min(1).max(128).refine(noControlChars)).max(100).optional(),
    pushSubscriptions: ImBridgePushSubscriptionsSchema.default(defaultImBridgePushSubscriptions),
    pairedOwner: ImBridgeOwnerBindingSchema.nullable().default(null)
  })
)

export type TelegramChannelStoredConfig = {
  enabled: boolean
  defaultBotId?: string
  customBaseUrl?: string
  allowPrivateNetwork: boolean
  useSystemProxy: boolean
  botUsername?: string
  briefingTime?: string
  replyInThread?: boolean
  allowedUserIds?: string[]
  allowedChatIds?: string[]
  pushSubscriptions: ImBridgePushSubscriptions
  pairedOwner: ImBridgeOwnerBinding | null
}

export const TelegramChannelStoredConfigSchema = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean().default(false),
    defaultBotId: z.string().trim().min(1).max(128).refine(noControlChars).optional(),
    customBaseUrl: z.string().trim().min(1).max(512).refine(isValidCustomBaseUrl).optional(),
    allowPrivateNetwork: z.boolean().default(false),
    useSystemProxy: z.boolean().default(true),
    botUsername: z.string().trim().min(1).max(128).refine(noControlChars).optional(),
    briefingTime: z.string().trim().regex(IM_BRIEFING_TIME_RE).optional(),
    replyInThread: z.boolean().optional(),
    allowedUserIds: z.array(z.string().trim().min(1).max(128).refine(noControlChars)).max(100).optional(),
    allowedChatIds: z.array(z.string().trim().min(1).max(128).refine(noControlChars)).max(100).optional(),
    pushSubscriptions: ImBridgePushSubscriptionsSchema.default(defaultImBridgePushSubscriptions),
    pairedOwner: ImBridgeOwnerBindingSchema.nullable().default(null)
  })
)

export type ImBridgeConfigFile = {
  version: 1
  feishu: FeishuChannelStoredConfig
  telegram: TelegramChannelStoredConfig
  voice?: ImBridgeVoiceConfig
}

export const ImBridgeConfigFileSchema = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(1),
    feishu: FeishuChannelStoredConfigSchema,
    telegram: TelegramChannelStoredConfigSchema,
    voice: ImBridgeVoiceConfigSchema.optional()
  })
)

export function defaultImBridgeConfigFile(): ImBridgeConfigFile {
  return {
    version: 1,
    feishu: { enabled: false, domain: 'feishu', appId: '', allowPrivateNetwork: false, useSystemProxy: true, pushSubscriptions: defaultImBridgePushSubscriptions(), pairedOwner: null },
    telegram: { enabled: false, allowPrivateNetwork: false, useSystemProxy: true, pushSubscriptions: defaultImBridgePushSubscriptions(), pairedOwner: null },
    voice: defaultImBridgeVoiceConfig()
  }
}

export type ImBridgeChannelPublicConfig<T> = T & {
  hasSecret: boolean
  secretTail?: string
}

export type ImBridgeActivePairingInfo = {
  code: string
  expiresAt: number
  attemptsRemaining: number
}

export type ImBridgeChannelRuntimeStatus = {
  channel: ImBridgeChannelId
  enabled: boolean
  configured: boolean
  state: ImBridgeConnectionState
  connectedAt?: number
  lastError?: string
  lastInboundAt?: number
  lastOutboundAt?: number
  botIdentity?: string
  commandSync?: TelegramCommandSyncStatus
  pairedOwner: ImBridgeOwnerBinding | null
  activePairing: { expiresAt: number; attemptsRemaining: number } | null
  pendingReplyCount?: number
  pendingPromptCount?: number
  blockedSenders?: BlockedSenderEntry[]
}

export type ImBridgeSnapshot = ImBridgeExtendedSnapshotSection & {
  feishu: ImBridgeChannelPublicConfig<FeishuChannelStoredConfig>
  telegram: ImBridgeChannelPublicConfig<TelegramChannelStoredConfig>
  voice?: ImBridgeVoiceConfig
  voiceReadiness?: ImBridgeVoiceReadiness
  statuses: Record<ImBridgeChannelId, ImBridgeChannelRuntimeStatus>
  vaultProtected: boolean
  durableStoreReady?: boolean
  recoveredFromBackup: boolean
  recoveryReason?: string
}

export const IM_BRIDGE_MAX_SECRET_LENGTH = 512

export function isSafeImChannelId(value: string): value is ImBridgeChannelId {
  return value === 'feishu' || value === 'telegram'
}

export function validateRawImSecret(raw: string, channel?: ImBridgeChannelId): string {
  if (CONTROL_CHAR_RE.test(raw)) {
    throw new Error('Secret must not contain control characters.')
  }
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    throw new Error('Secret cannot be empty.')
  }
  if (trimmed.length > IM_BRIDGE_MAX_SECRET_LENGTH) {
    throw new Error(`Secret exceeds maximum length (${IM_BRIDGE_MAX_SECRET_LENGTH}).`)
  }
  if (WHITESPACE_RE.test(trimmed)) {
    throw new Error('Secret must not contain whitespace.')
  }
  if (channel === 'telegram' && /[/?#]/.test(trimmed)) {
    throw new Error('Telegram bot token must not contain URL delimiters.')
  }
  return trimmed
}

export function maskImSecretTail(secret: string | null | undefined): string | undefined {
  if (!secret) {
    return undefined
  }
  const trimmed = secret.trim()
  if (trimmed.length <= 8) {
    return '••••'
  }
  return trimmed.slice(-4)
}

export function resolveFeishuBaseUrl(domain: FeishuDomain, customBaseUrl?: string): string {
  if (customBaseUrl?.trim()) {
    return normalizeImBridgeBaseUrl(customBaseUrl)
  }
  return domain === 'lark' ? 'https://open.larksuite.com' : 'https://open.feishu.cn'
}

export function resolveTelegramBaseUrl(customBaseUrl?: string): string {
  if (customBaseUrl?.trim()) {
    return normalizeImBridgeBaseUrl(customBaseUrl)
  }
  return 'https://api.telegram.org'
}
