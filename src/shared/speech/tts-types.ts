// Shared lazy Zod schemas & types for Pelago's lightweight multi-provider Cloud TTS service.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const CLOUD_TTS_PROVIDERS = ['openai-compatible', 'doubao', 'dashscope'] as const
export type CloudTtsProviderId = (typeof CLOUD_TTS_PROVIDERS)[number]
export const CloudTtsProviderIdSchema = lazyZodSchema(() => z.enum(CLOUD_TTS_PROVIDERS))

export const CLOUD_TTS_FORMATS = ['mp3', 'opus', 'wav'] as const
export type CloudTtsAudioFormat = (typeof CLOUD_TTS_FORMATS)[number]
export const CloudTtsAudioFormatSchema = lazyZodSchema(() => z.enum(CLOUD_TTS_FORMATS))

const CONTROL_CHAR_RE = /\p{Cc}/u
const noControlChars = (val: string): boolean => !CONTROL_CHAR_RE.test(val)

export const CLOUD_TTS_MAX_TEXT_CHARS = 4096

export type CloudTtsConfig = {
  version: 1
  enabled: boolean
  provider: CloudTtsProviderId
  baseUrl?: string
  model: string
  voice: string
  speed: number
  format: CloudTtsAudioFormat
  /** Volcano Engine / Doubao App ID (required when provider === 'doubao'). */
  appId?: string
  /** Optional cluster name for Doubao TTS (default: volcano_tts). */
  cluster?: string
  /** Optional IM voice reply synthesis toggle (default OFF). */
  imVoiceReplyEnabled: boolean
  allowPrivateNetwork: boolean
}

export const CloudTtsConfigSchema = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(1).default(1),
    enabled: z.boolean().default(false),
    provider: z.enum(CLOUD_TTS_PROVIDERS).default('openai-compatible'),
    baseUrl: z.string().trim().max(512).refine(noControlChars).optional(),
    model: z.string().trim().min(1).max(128).refine(noControlChars).default('tts-1'),
    voice: z.string().trim().min(1).max(128).refine(noControlChars).default('alloy'),
    speed: z.number().min(0.5).max(2).default(1),
    format: z.enum(CLOUD_TTS_FORMATS).default('mp3'),
    appId: z.string().trim().max(128).refine(noControlChars).optional(),
    cluster: z.string().trim().max(128).refine(noControlChars).optional(),
    imVoiceReplyEnabled: z.boolean().default(false),
    allowPrivateNetwork: z.boolean().default(false)
  })
)

export function defaultCloudTtsConfig(): CloudTtsConfig {
  return {
    version: 1,
    enabled: false,
    provider: 'openai-compatible',
    model: 'tts-1',
    voice: 'alloy',
    speed: 1,
    format: 'mp3',
    imVoiceReplyEnabled: false,
    allowPrivateNetwork: false
  }
}

export type CloudTtsPublicStatus = CloudTtsConfig & {
  hasApiKey: boolean
  apiKeyTail?: string
  vaultProtected: boolean
  configured: boolean
}

export type CloudTtsSynthesizeResult = {
  audioBase64: string
  mimeType: string
  provider: CloudTtsProviderId
  voice: string
  charCount: number
}

export const PelagoTtsStatusParams = lazyZodSchema(() => z.strictObject({}))

export const PelagoTtsUpdateConfigParams = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean().optional(),
    provider: CloudTtsProviderIdSchema.optional(),
    baseUrl: z.string().trim().max(512).refine(noControlChars).nullable().optional(),
    model: z.string().trim().min(1).max(128).refine(noControlChars).optional(),
    voice: z.string().trim().min(1).max(128).refine(noControlChars).optional(),
    speed: z.number().min(0.5).max(2).optional(),
    format: CloudTtsAudioFormatSchema.optional(),
    appId: z.string().trim().max(128).refine(noControlChars).nullable().optional(),
    cluster: z.string().trim().max(128).refine(noControlChars).nullable().optional(),
    apiKey: z.string().max(512).nullable().optional(),
    resetKeyOnOriginChange: z.boolean().optional(),
    imVoiceReplyEnabled: z.boolean().optional(),
    allowPrivateNetwork: z.boolean().optional()
  })
)

export const PelagoTtsSynthesizeParams = lazyZodSchema(() =>
  z.strictObject({
    text: z.string().trim().min(1).max(CLOUD_TTS_MAX_TEXT_CHARS),
    voice: z.string().trim().min(1).max(128).refine(noControlChars).optional(),
    speed: z.number().min(0.5).max(2).optional(),
    format: CloudTtsAudioFormatSchema.optional()
  })
)
