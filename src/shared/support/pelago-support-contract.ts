// Shared RPC contracts and DTOs for Pelago Zero-Privilege Self-Defending Support Assistant (W2-06).
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const SUPPORT_SESSION_TTL_MS = 30 * 60_000
export const SUPPORT_SESSION_MAX_TURNS = 40
export const SUPPORT_BUNDLE_SCHEMA_VERSION = 'pelago-support-bundle.v1' as const

export const SupportLocaleSchema = lazyZodSchema(() => z.enum(['en', 'zh', 'zh-Hant']))
export type SupportLocale = 'en' | 'zh' | 'zh-Hant'

export const PelagoSupportCreateSessionParams = lazyZodSchema(() =>
  z
    .object({
      locale: z.enum(['en', 'zh', 'zh-Hant']).optional()
    })
    .strict()
)

export const PelagoSupportDestroySessionParams = lazyZodSchema(() =>
  z
    .object({
      sessionId: z.string().trim().min(1).max(128)
    })
    .strict()
)

export const PelagoSupportSendMessageParams = lazyZodSchema(() =>
  z
    .object({
      sessionId: z.string().trim().min(1).max(128),
      text: z.string().min(1).max(8_000),
      locale: z.enum(['en', 'zh', 'zh-Hant']).optional(),
      mode: z.enum(['auto', 'offline']).optional(),
      includeHealthContext: z.boolean().optional()
    })
    .strict()
)

export const PelagoSupportHealthSnapshotParams = lazyZodSchema(() =>
  z
    .object({
      locale: z.enum(['en', 'zh', 'zh-Hant']).optional()
    })
    .strict()
)

export const PelagoSupportBuildBundleParams = lazyZodSchema(() =>
  z
    .object({
      locale: z.enum(['en', 'zh', 'zh-Hant']).optional(),
      sessionId: z.string().trim().min(1).max(128).optional(),
      excludedSectionIds: z.array(z.string().trim().min(1).max(64)).max(32).optional(),
      excludedFieldKeys: z.array(z.string().trim().min(1).max(128)).max(256).optional()
    })
    .strict()
)

export type SupportDefenseDirection = 'inbound' | 'outbound'
export type SupportDefenseSeverity = 'warn' | 'block' | 'terminate'

export type SupportDefenseFlag = {
  direction: SupportDefenseDirection
  severity: SupportDefenseSeverity
  rule: string
  reason: string
}

export type SupportFailureCategory =
  | 'proxy_tls'
  | 'missing_api_key'
  | 'ollama_unreachable'
  | 'windows_openssh_stall'
  | 'im_token_expired'
  | 'disk_sqlite_bloat'
  | 'hook_gate_blocked'
  | 'browser_readiness'
  | 'wsl_readiness'
  | 'general'

export type SupportSubsystemId =
  | 'environment'
  | 'model-routing'
  | 'im-bridge'
  | 'storage'
  | 'ssh-wsl'
  | 'controlled-browser'

export type SupportSubsystemStatus =
  | 'healthy'
  | 'degraded'
  | 'error'
  | 'unconfigured'
  | 'unavailable'

export type SupportSubsystemHealth = {
  id: SupportSubsystemId
  name: string
  status: SupportSubsystemStatus
  summary: string
  details: Record<string, string | number | boolean | null>
  detectedIssues: SupportFailureCategory[]
}

export type SupportTriageCard = {
  id: string
  category: SupportFailureCategory
  severity: 'info' | 'warn' | 'error'
  title: string
  rootCause: string
  evidence: string[]
  steps: string[]
  settingsHint?: string
  readonlyCommand?: string
}

export type SupportHealthSnapshot = {
  collectedAt: number
  appVersion: string
  platform: string
  arch: string
  nodeVersion: string
  subsystems: SupportSubsystemHealth[]
  triageCards: SupportTriageCard[]
  dlpRedactionCount: number
}

export type SupportSessionInfo = {
  sessionId: string
  createdAt: number
  lastActivityAt: number
  expiresAt: number
  ttlMs: number
  turnCount: number
  maxTurns: number
  terminatedReason: string | null
  /** Structural invariant: support sessions always run with zero tools. */
  toolsCount: 0
}

export type SupportSessionMessage = {
  id: string
  role: 'user' | 'assistant'
  text: string
  createdAt: number
  mode: 'online' | 'offline'
  triageCards?: SupportTriageCard[]
  flags?: SupportDefenseFlag[]
}

export type SupportFallbackReason =
  | 'offline_requested'
  | 'no_model'
  | 'model_failed'
  | 'budget_locked'

export type SupportSendMessageResult = {
  session: SupportSessionInfo
  blocked: boolean
  outboundFlags: SupportDefenseFlag[]
  inboundFlags: SupportDefenseFlag[]
  reply: SupportSessionMessage | null
  fallbackReason?: SupportFallbackReason
}

export type SupportBundleField = {
  key: string
  label: string
  value: string
  redactedCount: number
}

export type SupportBundleSection = {
  id: string
  title: string
  summary: string
  fields: SupportBundleField[]
}

export type SupportDiagnosticBundle = {
  schemaVersion: typeof SUPPORT_BUNDLE_SCHEMA_VERSION
  generatedAt: number
  locale: SupportLocale
  dlpRedactionCount: number
  vaultSecretsScrubbed: number
  sections: SupportBundleSection[]
  jsonText: string
  markdownText: string
}
