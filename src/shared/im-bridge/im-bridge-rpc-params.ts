// Lazy Zod RPC parameter schemas for `pelago.im.*` owner-only remote control bridge methods.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  FeishuDomainSchema,
  IM_BRIDGE_MAX_SECRET_LENGTH,
  IM_BRIEFING_TIME_RE,
  ImBridgeChannelIdSchema
} from './im-bridge-schemas'

const CONTROL_CHAR_RE = /\p{Cc}/u
const noControlChars = (val: string): boolean => !CONTROL_CHAR_RE.test(val)

const PushSubscriptionsPatchSchema = lazyZodSchema(() =>
  z.strictObject({
    governanceApprovals: z.boolean().optional(),
    inlineToolApprovals: z.boolean().optional(),
    failFastAlerts: z.boolean().optional(),
    delegationReports: z.boolean().optional(),
    briefingDigests: z.boolean().optional()
  })
)

export const PelagoImStatusParams = lazyZodSchema(() => z.strictObject({}))

export const PelagoImUpdateFeishuParams = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean().optional(),
    domain: FeishuDomainSchema.optional(),
    appId: z.string().trim().max(128).refine(noControlChars).optional(),
    appSecret: z.string().max(IM_BRIDGE_MAX_SECRET_LENGTH).nullable().optional(),
    defaultBotId: z.string().trim().max(128).refine(noControlChars).nullable().optional(),
    customBaseUrl: z.string().trim().max(512).nullable().optional(),
    allowPrivateNetwork: z.boolean().optional(),
    useSystemProxy: z.boolean().optional(),
    briefingTime: z.string().trim().regex(IM_BRIEFING_TIME_RE).nullable().optional(),
    replyInThread: z.boolean().optional(),
    allowedUserIds: z.array(z.string().trim().min(1).max(128).refine(noControlChars)).max(100).optional(),
    allowedChatIds: z.array(z.string().trim().min(1).max(128).refine(noControlChars)).max(100).optional(),
    pushSubscriptions: PushSubscriptionsPatchSchema.optional()
  })
)

export const PelagoImUpdateTelegramParams = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean().optional(),
    botToken: z.string().max(IM_BRIDGE_MAX_SECRET_LENGTH).nullable().optional(),
    defaultBotId: z.string().trim().max(128).refine(noControlChars).nullable().optional(),
    customBaseUrl: z.string().trim().max(512).nullable().optional(),
    allowPrivateNetwork: z.boolean().optional(),
    useSystemProxy: z.boolean().optional(),
    briefingTime: z.string().trim().regex(IM_BRIEFING_TIME_RE).nullable().optional(),
    replyInThread: z.boolean().optional(),
    allowedUserIds: z.array(z.string().trim().min(1).max(128).refine(noControlChars)).max(100).optional(),
    allowedChatIds: z.array(z.string().trim().min(1).max(128).refine(noControlChars)).max(100).optional(),
    pushSubscriptions: PushSubscriptionsPatchSchema.optional()
  })
)

export const PelagoImStartPairingParams = lazyZodSchema(() =>
  z.strictObject({
    channel: ImBridgeChannelIdSchema
  })
)

export const PelagoImRevokePairingParams = lazyZodSchema(() =>
  z.strictObject({
    channel: ImBridgeChannelIdSchema
  })
)

export const PelagoImTestSendParams = lazyZodSchema(() =>
  z.strictObject({
    channel: ImBridgeChannelIdSchema,
    message: z.string().trim().min(1).max(1000).optional()
  })
)

export const PelagoImSendBriefingParams = lazyZodSchema(() =>
  z.strictObject({
    channel: ImBridgeChannelIdSchema
  })
)

export const PelagoImReconnectParams = lazyZodSchema(() =>
  z.strictObject({
    channel: ImBridgeChannelIdSchema.optional()
  })
)

export const PelagoImDiagnoseParams = lazyZodSchema(() =>
  z.strictObject({
    channel: ImBridgeChannelIdSchema
  })
)

const BCP47_LANGUAGE_HINT_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/

export const PelagoImUpdateVoiceParams = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean().optional(),
    languageHint: z.string().trim().min(2).max(24).regex(BCP47_LANGUAGE_HINT_RE).nullable().optional()
  })
)

export const PelagoImApproveBlockedSenderParams = lazyZodSchema(() =>
  z.strictObject({
    channel: ImBridgeChannelIdSchema,
    kind: z.enum(['user', 'group']),
    id: z.string().trim().min(1).max(128).refine(noControlChars)
  })
)

export const PelagoImDismissBlockedSenderParams = lazyZodSchema(() =>
  z.strictObject({
    channel: ImBridgeChannelIdSchema,
    kind: z.enum(['user', 'group']),
    id: z.string().trim().min(1).max(128).refine(noControlChars)
  })
)

export const PelagoImUpdateDingTalkParams = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean().optional(),
    clientId: z.string().trim().max(128).refine(noControlChars).optional(),
    clientSecret: z.string().max(IM_BRIDGE_MAX_SECRET_LENGTH).nullable().optional(),
    defaultBotId: z.string().trim().max(128).refine(noControlChars).nullable().optional(),
    allowPrivateNetwork: z.boolean().optional(),
    useSystemProxy: z.boolean().optional(),
    pushSubscriptions: PushSubscriptionsPatchSchema.optional()
  })
)

export const PelagoImUpdateEmailDraftParams = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean().optional(),
    imapHost: z.string().trim().max(255).refine(noControlChars).optional(),
    imapPort: z.number().int().min(1).max(65535).optional(),
    imapSecure: z.boolean().optional(),
    username: z.string().trim().max(255).refine(noControlChars).optional(),
    password: z.string().max(IM_BRIDGE_MAX_SECRET_LENGTH).nullable().optional(),
    userAddress: z.string().trim().max(255).refine(noControlChars).nullable().optional(),
    pollIntervalSec: z.number().int().min(30).max(3600).optional()
  })
)

export const PelagoImListEmailDraftsParams = lazyZodSchema(() => z.strictObject({}))

export const PelagoImCreateEmailDraftParams = lazyZodSchema(() =>
  z.strictObject({
    to: z.array(z.string().trim().min(1).max(255).refine(noControlChars)).min(1).max(20),
    cc: z.array(z.string().trim().min(1).max(255).refine(noControlChars)).max(20).optional(),
    subject: z.string().trim().min(1).max(500).refine(noControlChars),
    body: z.string().min(1).max(50_000),
    inReplyTo: z.string().trim().max(255).refine(noControlChars).optional(),
    sourceEmailId: z.string().trim().max(128).refine(noControlChars).optional()
  })
)

export const PelagoImDeleteEmailDraftParams = lazyZodSchema(() =>
  z.strictObject({
    draftId: z.string().trim().min(1).max(128).refine(noControlChars)
  })
)

export const PelagoImExportEmailDraftParams = lazyZodSchema(() =>
  z.strictObject({
    draftId: z.string().trim().min(1).max(128).refine(noControlChars)
  })
)

export const PelagoImIngestEmailParams = lazyZodSchema(() =>
  z.strictObject({
    uid: z.number().int().nonnegative().optional(),
    from: z.string().trim().min(1).max(255).refine(noControlChars),
    to: z.array(z.string().trim().min(1).max(255).refine(noControlChars)).max(20).optional(),
    subject: z.string().trim().max(500).refine(noControlChars),
    body: z.string().max(200_000),
    receivedAt: z.number().int().nonnegative().optional(),
    messageId: z.string().trim().max(255).refine(noControlChars).optional(),
    userAddress: z.string().trim().max(255).refine(noControlChars).optional()
  })
)

export const PelagoImListEmailInboxParams = lazyZodSchema(() =>
  z.strictObject({
    limit: z.number().int().min(1).max(200).optional()
  })
)

export const PelagoImUpdateWeixinParams = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean().optional(),
    experimentalWeixinConsentAccepted: z.boolean().optional(),
    defaultBotId: z.string().trim().max(128).refine(noControlChars).nullable().optional(),
    baseUrl: z.string().trim().max(512).refine(noControlChars).nullable().optional(),
    allowPrivateNetwork: z.boolean().optional(),
    resetKeyOnOriginChange: z.boolean().optional()
  })
)

export const PelagoImWeixinQrParams = lazyZodSchema(() =>
  z.strictObject({
    action: z.enum(['start', 'poll', 'logout'])
  })
)
