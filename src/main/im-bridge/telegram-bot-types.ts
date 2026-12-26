// Lazy Zod-validated Telegram Bot API wire types & error class (zero unsafe type assertions).
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { UpstreamFetchFn } from '../model-fabric/model-fabric-pinned-fetch'
import type { TelegramOffsetStore } from './im-bridge-state-store'

export type TelegramUser = {
  id: number
  is_bot?: boolean
  username?: string
  first_name?: string
  last_name?: string
}

export const TelegramUserSchema = lazyZodSchema(() =>
  z.looseObject({
    id: z.number(),
    is_bot: z.boolean().optional(),
    username: z.string().optional(),
    first_name: z.string().optional(),
    last_name: z.string().optional()
  })
)

export type TelegramChat = {
  id: number
  type: 'private' | 'group' | 'supergroup' | 'channel'
  title?: string
}

export const TelegramChatSchema = lazyZodSchema(() =>
  z.looseObject({
    id: z.number(),
    type: z.enum(['private', 'group', 'supergroup', 'channel']),
    title: z.string().optional()
  })
)

export type TelegramMessage = {
  message_id: number
  from?: TelegramUser
  chat: TelegramChat
  date?: number
  text?: string
  caption?: string
  media_group_id?: string
  reply_to_message?: { message_id: number; from?: TelegramUser }
  photo?: unknown
  document?: unknown
  audio?: unknown
  voice?: unknown
  video?: unknown
  video_note?: unknown
  sticker?: unknown
  animation?: unknown
  contact?: unknown
  location?: unknown
  venue?: unknown
  poll?: unknown
}

export const TelegramMessageSchema = lazyZodSchema(() =>
  z.looseObject({
    message_id: z.number(),
    from: TelegramUserSchema.optional(),
    chat: TelegramChatSchema,
    date: z.number().optional(),
    text: z.string().optional(),
    caption: z.string().optional(),
    media_group_id: z.string().optional(),
    reply_to_message: z.looseObject({ message_id: z.number(), from: TelegramUserSchema.optional() }).optional()
  })
)

export type TelegramCallbackQuery = {
  id: string
  from: TelegramUser
  message?: TelegramMessage
  data?: string
}

export const TelegramCallbackQuerySchema = lazyZodSchema(() =>
  z.looseObject({
    id: z.string(),
    from: TelegramUserSchema,
    message: TelegramMessageSchema.optional(),
    data: z.string().optional()
  })
)

export type TelegramUpdate = {
  update_id: number
  message?: TelegramMessage
  callback_query?: TelegramCallbackQuery
}

export const TelegramUpdateSchema = lazyZodSchema(() =>
  z.looseObject({
    update_id: z.number(),
    message: TelegramMessageSchema.optional(),
    callback_query: TelegramCallbackQuerySchema.optional()
  })
)

export const TelegramUpdatesArraySchema = lazyZodSchema(() => z.array(TelegramUpdateSchema))

export const TelegramApiEnvelopeSchema = lazyZodSchema(() =>
  z.looseObject({
    ok: z.boolean(),
    result: z.unknown().optional(),
    error_code: z.number().optional(),
    description: z.string().optional(),
    parameters: z.looseObject({ retry_after: z.number().optional() }).optional()
  })
)

export type TelegramInlineButton = {
  text: string
  callback_data: string
}

export type TelegramBotCommand = { command: string; description: string }

export type TelegramPollerCallbacks = {
  onStatus: (
    state: 'connecting' | 'connected' | 'disconnected' | 'error',
    error?: string,
    botUsername?: string
  ) => void
  onCommandSync?: (result: { ok: boolean; count: number; error?: string }) => void
  onMessage: (message: TelegramMessage) => Promise<void> | void
  onCallbackQuery: (query: TelegramCallbackQuery) => Promise<void> | void
}

export type TelegramBotClientOptions = {
  botToken: string
  customBaseUrl?: string
  allowPrivateNetwork?: boolean
  commands?: readonly TelegramBotCommand[]
  fetchUpstream?: UpstreamFetchFn
  offsetStore?: TelegramOffsetStore
  callbacks: TelegramPollerCallbacks
}

export class TelegramApiError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
    readonly retryAfterSec?: number
  ) {
    super(message)
    this.name = 'TelegramApiError'
  }
}
