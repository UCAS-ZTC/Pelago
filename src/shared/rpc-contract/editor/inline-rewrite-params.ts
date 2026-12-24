import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import {
  OptionalString,
  requiredString,
  requiredStringAllowingEmpty
} from '../rpc-param-primitives'

export const PELAGO_IDE_INLINE_REWRITE_METHOD = 'pelago.ide.inlineRewrite' as const
export const PELAGO_IDE_INLINE_REWRITE_CANCEL_METHOD = 'pelago.ide.inlineRewriteCancel' as const
export const PELAGO_IDE_INLINE_REWRITE_DELTA_EVENT = 'pelago.ide.inlineRewriteDelta' as const

const MAX_INLINE_REWRITE_CONTEXT_CHARS = 200_000
const MAX_INLINE_REWRITE_INSTRUCTION_CHARS = 16_384

export const PelagoIdeInlineRewriteParams = lazyZodSchema(() =>
  z.object({
    requestId: requiredString('Missing requestId').pipe(z.string().max(128)),
    filePath: OptionalString,
    language: OptionalString,
    prefix: requiredStringAllowingEmpty('Missing prefix').pipe(
      z.string().max(MAX_INLINE_REWRITE_CONTEXT_CHARS)
    ),
    selectedText: requiredStringAllowingEmpty('Missing selectedText').pipe(
      z.string().max(MAX_INLINE_REWRITE_CONTEXT_CHARS)
    ),
    suffix: requiredStringAllowingEmpty('Missing suffix').pipe(
      z.string().max(MAX_INLINE_REWRITE_CONTEXT_CHARS)
    ),
    instruction: requiredString('Missing instruction')
      .pipe(z.string().max(MAX_INLINE_REWRITE_INSTRUCTION_CHARS))
      .refine((v) => v.trim().length > 0, { message: 'Instruction cannot be empty' }),
    providerId: OptionalString,
    modelId: OptionalString
  })
)

export const PelagoIdeInlineRewriteCancelParams = lazyZodSchema(() =>
  z.object({
    requestId: requiredString('Missing requestId').pipe(z.string().max(128))
  })
)

export type PelagoIdeInlineRewriteInput = z.infer<typeof PelagoIdeInlineRewriteParams>
export type PelagoIdeInlineRewriteCancelInput = z.infer<typeof PelagoIdeInlineRewriteCancelParams>

export type PelagoIdeInlineRewriteDeltaEvent = {
  type: 'delta'
  event: typeof PELAGO_IDE_INLINE_REWRITE_DELTA_EVENT
  requestId: string
  delta: string
  text: string
  modelId: string
  providerId: string
}

export type PelagoIdeInlineRewriteResult = {
  requestId: string
  text: string
  aborted?: boolean
  modelId?: string
  providerId?: string
}

export type PelagoIdeInlineRewriteDoneEvent = PelagoIdeInlineRewriteResult & {
  type: 'done'
}

export type PelagoIdeInlineRewriteStreamFrame =
  | PelagoIdeInlineRewriteDeltaEvent
  | PelagoIdeInlineRewriteDoneEvent

export type PelagoIdeInlineRewriteCancelResult = {
  requestId: string
  cancelled: boolean
}
