// RPC parameter schema and response contract for host-side Pelago Operating Digest generation (`pelago.digest.generate`).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  PELAGO_OPERATING_DIGEST_MODES,
  type PelagoOperatingDigestMode
} from './ztc-shared-defaults-schema'
import type {
  PelagoDigestPeriod,
  PelagoDigestUpsertPayload,
  PelagoOperatingDigestStats
} from './pelago-operating-digest'

export const PELAGO_DIGEST_LOCALES = ['en', 'zh', 'zh-Hant'] as const
export type PelagoDigestLocale = (typeof PELAGO_DIGEST_LOCALES)[number]

export type PelagoDigestFallbackReason =
  | 'no_model'
  | 'chief_paused'
  | 'budget_locked'
  | 'timeout'
  | 'llm_error'

export const PelagoDigestGenerateParams = lazyZodSchema(() =>
  z.strictObject({
    period: z.enum(['daily', 'weekly']).default('daily'),
    mode: z.enum(PELAGO_OPERATING_DIGEST_MODES).optional(),
    locale: z.enum(PELAGO_DIGEST_LOCALES).optional(),
    pinned: z.boolean().optional(),
    preserveSpan: z.boolean().optional(),
    upsertCard: z.boolean().optional()
  })
)

export const PelagoDigestStatusParams = lazyZodSchema(() => z.strictObject({}))

export type PelagoDigestGenerateInput = z.infer<typeof PelagoDigestGenerateParams>

export type PelagoDigestGenerateResponse = {
  period: PelagoDigestPeriod
  modeRequested: PelagoOperatingDigestMode
  modeUsed: PelagoOperatingDigestMode
  fallbackReason: PelagoDigestFallbackReason | null
  authorName: string | null
  modelLabel: string | null
  hasActivity: boolean
  stats: PelagoOperatingDigestStats
  aiNarrative: string | null
  cardPayload: PelagoDigestUpsertPayload
  summaryText: string
  imMarkdown: string
  degraded: boolean
}
