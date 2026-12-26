// Extended IM channel schemas: BlockedRingBuffer, DingTalk Stream, Email Draft-Only Inbox & Opt-In WeChat iLink.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type {
  ImBridgeChannelPublicConfig,
  ImBridgeConnectionState,
  ImBridgeOwnerBinding,
  ImBridgePushSubscriptions
} from './im-bridge-schemas'

const CONTROL_CHAR_RE = /\p{Cc}/u
const noControlChars = (val: string): boolean => !CONTROL_CHAR_RE.test(val)

export type BlockedSenderEntry = {
  id: string
  kind: 'user' | 'group'
  channel: string
  displayName?: string
  chatId?: string
  preview: string
  at: number
}

export const BlockedSenderEntrySchema = lazyZodSchema(() =>
  z.strictObject({
    id: z.string().trim().min(1).max(128).refine(noControlChars),
    kind: z.enum(['user', 'group']),
    channel: z.string().trim().min(1).max(32),
    displayName: z.string().trim().min(1).max(128).refine(noControlChars).optional(),
    chatId: z.string().trim().min(1).max(128).refine(noControlChars).optional(),
    preview: z.string().max(240),
    at: z.number().int().nonnegative()
  })
)

export type DingTalkChannelStoredConfig = {
  enabled: boolean
  clientId: string
  defaultBotId?: string
  allowPrivateNetwork: boolean
  useSystemProxy: boolean
  allowedUserIds?: string[]
  allowedChatIds?: string[]
  pushSubscriptions: ImBridgePushSubscriptions
  pairedOwner: ImBridgeOwnerBinding | null
}

export const DingTalkChannelStoredConfigSchema = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean().default(false),
    clientId: z.string().trim().max(128).refine(noControlChars).default(''),
    defaultBotId: z.string().trim().min(1).max(128).refine(noControlChars).optional(),
    allowPrivateNetwork: z.boolean().default(false),
    useSystemProxy: z.boolean().default(true),
    allowedUserIds: z.array(z.string().trim().min(1).max(128).refine(noControlChars)).max(100).optional(),
    allowedChatIds: z.array(z.string().trim().min(1).max(128).refine(noControlChars)).max(100).optional(),
    pushSubscriptions: z
      .strictObject({
        governanceApprovals: z.boolean().default(true),
        inlineToolApprovals: z.boolean().default(true),
        failFastAlerts: z.boolean().default(true),
        delegationReports: z.boolean().default(true),
        briefingDigests: z.boolean().default(false)
      })
      .default({
        governanceApprovals: true,
        inlineToolApprovals: true,
        failFastAlerts: true,
        delegationReports: true,
        briefingDigests: false
      }),
    pairedOwner: z
      .strictObject({
        ownerUserId: z.string().trim().min(1).max(128).refine(noControlChars),
        ownerDisplayName: z.string().trim().min(1).max(128).refine(noControlChars).optional(),
        dmChatId: z.string().trim().min(1).max(128).refine(noControlChars),
        pairedAt: z.number().int().nonnegative(),
        activeBotId: z.string().trim().min(1).max(128).refine(noControlChars).optional()
      })
      .nullable()
      .default(null)
  })
)

export type EmailDraftChannelStoredConfig = {
  enabled: boolean
  imapHost: string
  imapPort: number
  imapSecure: boolean
  username: string
  userAddress?: string
  pollIntervalSec: number
  /** Structural invariant: AI can NEVER autonomously send external emails; drafts only. */
  draftOnly: true
}

export const EmailDraftChannelStoredConfigSchema = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean().default(false),
    imapHost: z.string().trim().max(255).refine(noControlChars).default(''),
    imapPort: z.number().int().min(1).max(65535).default(993),
    imapSecure: z.boolean().default(true),
    username: z.string().trim().max(255).refine(noControlChars).default(''),
    userAddress: z.string().trim().max(255).refine(noControlChars).optional(),
    pollIntervalSec: z.number().int().min(30).max(3600).default(300),
    draftOnly: z.literal(true).default(true)
  })
)

export type EmailInboxItem = {
  id: string
  uid?: number
  from: string
  to: string[]
  subject: string
  freshText: string
  quotedText: string
  receivedAt: number
  messageId?: string
}

export type EmailDraftRecord = {
  id: string
  to: string[]
  cc?: string[]
  subject: string
  body: string
  inReplyTo?: string
  sourceEmailId?: string
  createdBy: 'ai' | 'human'
  status: 'draft_pending_human_review' | 'exported'
  canAutoSend: false
  createdAt: number
  updatedAt: number
}

export type WeixinIlinkChannelStoredConfig = {
  enabled: boolean
  /** Mandatory explicit opt-in consent flag for experimental personal WeChat iLink channel. */
  experimentalWeixinConsentAccepted: boolean
  experimentalWeixinConsentAcceptedAt?: number
  baseUrl?: string
  cdnBaseUrl?: string
  allowPrivateNetwork: boolean
  botId?: string
  userId?: string
  defaultBotId?: string
  pairedOwner: ImBridgeOwnerBinding | null
}

export const WeixinIlinkChannelStoredConfigSchema = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean().default(false),
    experimentalWeixinConsentAccepted: z.boolean().default(false),
    experimentalWeixinConsentAcceptedAt: z.number().int().nonnegative().optional(),
    baseUrl: z.string().trim().max(512).refine(noControlChars).optional(),
    cdnBaseUrl: z.string().trim().max(512).refine(noControlChars).optional(),
    allowPrivateNetwork: z.boolean().default(false),
    botId: z.string().trim().max(128).refine(noControlChars).optional(),
    userId: z.string().trim().max(128).refine(noControlChars).optional(),
    defaultBotId: z.string().trim().min(1).max(128).refine(noControlChars).optional(),
    pairedOwner: z
      .strictObject({
        ownerUserId: z.string().trim().min(1).max(128).refine(noControlChars),
        ownerDisplayName: z.string().trim().min(1).max(128).refine(noControlChars).optional(),
        dmChatId: z.string().trim().min(1).max(128).refine(noControlChars),
        pairedAt: z.number().int().nonnegative(),
        activeBotId: z.string().trim().min(1).max(128).refine(noControlChars).optional()
      })
      .nullable()
      .default(null)
  })
)

export type WeixinQrLoginState = {
  status: 'idle' | 'wait' | 'scanned' | 'confirmed' | 'expired' | 'error'
  qrUrl?: string
  error?: string
  cooldownUntil?: number
}

export type ExtendedChannelRuntimeStatus = {
  channel: 'dingtalk' | 'emailDraft' | 'weixinIlink'
  enabled: boolean
  configured: boolean
  state: ImBridgeConnectionState
  connectedAt?: number
  lastError?: string
  lastInboundAt?: number
  lastOutboundAt?: number
  botIdentity?: string
  cooldownUntil?: number
  pendingDraftCount?: number
  inboxCount?: number
}

export type ImBridgeExtendedSnapshotSection = {
  dingtalk?: ImBridgeChannelPublicConfig<DingTalkChannelStoredConfig>
  emailDraft?: ImBridgeChannelPublicConfig<EmailDraftChannelStoredConfig>
  weixinIlink?: ImBridgeChannelPublicConfig<WeixinIlinkChannelStoredConfig>
  extendedStatuses?: {
    dingtalk: ExtendedChannelRuntimeStatus
    emailDraft: ExtendedChannelRuntimeStatus
    weixinIlink: ExtendedChannelRuntimeStatus
  }
}

export function defaultDingTalkConfig(): DingTalkChannelStoredConfig {
  return {
    enabled: false,
    clientId: '',
    allowPrivateNetwork: false,
    useSystemProxy: true,
    pushSubscriptions: {
      governanceApprovals: true,
      inlineToolApprovals: true,
      failFastAlerts: true,
      delegationReports: true,
      briefingDigests: false
    },
    pairedOwner: null
  }
}

export function defaultEmailDraftConfig(): EmailDraftChannelStoredConfig {
  return {
    enabled: false,
    imapHost: '',
    imapPort: 993,
    imapSecure: true,
    username: '',
    pollIntervalSec: 300,
    draftOnly: true
  }
}

export function defaultWeixinIlinkConfig(): WeixinIlinkChannelStoredConfig {
  return {
    enabled: false,
    experimentalWeixinConsentAccepted: false,
    allowPrivateNetwork: false,
    pairedOwner: null
  }
}
