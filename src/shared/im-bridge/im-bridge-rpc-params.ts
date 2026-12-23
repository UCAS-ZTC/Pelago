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
