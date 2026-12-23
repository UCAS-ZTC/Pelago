// Shared lazy Zod schemas & types for IM Bridge diagnostics, Telegram command telemetry & mobile voice settings.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { ImBridgeChannelId } from './im-bridge-schemas'

export const IM_DIAGNOSTIC_CHECK_STATUSES = ['pass', 'warn', 'fail', 'skipped'] as const
export type ImDiagnosticCheckStatus = (typeof IM_DIAGNOSTIC_CHECK_STATUSES)[number]

export type ImDiagnosticCheckItem = {
  id: string
  status: ImDiagnosticCheckStatus
  label: string
  detail?: string
  missingScopes?: string[]
  actionUrl?: string
}

export type ImChannelDiagnosticReport = {
  channel: ImBridgeChannelId
  checkedAt: number
  ok: boolean
  summary: string
  botIdentity?: string
  missingScopes?: string[]
  consoleUrl?: string
  checks: ImDiagnosticCheckItem[]
}

export type TelegramCommandSyncStatus = {
  syncedCount?: number
  syncedAt?: number
  lastError?: string
}

export type ImBridgeVoiceConfig = {
  enabled: boolean
  languageHint?: string
}

export function defaultImBridgeVoiceConfig(): ImBridgeVoiceConfig {
  return { enabled: true }
}

const BCP47_LANGUAGE_HINT_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/

export const ImBridgeVoiceConfigSchema = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean().default(true),
    languageHint: z
      .string()
      .trim()
      .min(2)
      .max(24)
      .regex(BCP47_LANGUAGE_HINT_RE)
      .optional()
  })
)

export type ImBridgeVoiceSourceKind =
  | 'local-speech'
  | 'speech-provider'
  | 'openai-key'
  | 'model-routing-center'
  | 'none'

export type ImBridgeVoiceReadiness = {
  configured: boolean
  enabled: boolean
  sourceKind: ImBridgeVoiceSourceKind
  sourceLabel?: string
  model?: string
  languageHint?: string
}
