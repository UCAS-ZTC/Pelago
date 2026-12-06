// Pure validation & payload assembly for Department/Bot Model Toolbox & Budget override forms.
import type { useTranslate } from '@/i18n/use-translate'
import type { BotAgent } from '../../../../shared/bots/bot-agent-ids'
import type {
  PelagoModelBudget,
  PelagoModelPolicy,
  PelagoRoutableTier,
  PelagoRoutingMode
} from '../../../../shared/ztc-bots/pelago-model-registry-schema'

export const POLICY_INHERIT_VALUE = '__inherit__'
export const MAX_DAILY_USD = 100_000
export const MAX_WEEKLY_OR_QUOTA = 1_000_000

type ParsedField = { ok: true; value?: number } | { ok: false }

function parseStrictPositive(raw: string, max: number): ParsedField {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: true, value: undefined }
  }
  const n = Number(trimmed)
  return Number.isFinite(n) && n > 0 && n <= max ? { ok: true, value: n } : { ok: false }
}

export function formatPolicyOverrideRpcError(
  err: unknown,
  t: ReturnType<typeof useTranslate>,
  fallback: string
): string {
  const msg = err instanceof Error ? err.message : ''
  if (/method_not_found|unknown method/i.test(msg)) {
    return t(
      'ztc.modelOverride.upgradeRequired',
      'This remote host needs Pelago v0.0.4 or newer to edit model policy overrides.'
    )
  }
  return msg || fallback
}

export function buildValidatedModelPolicyPayload(
  input: {
    initialPolicy?: PelagoModelPolicy | null
    routingMode: string
    maxTier: string
    externalMaxTier: string
    restrictAgents: boolean
    allowedAgents: BotAgent[]
    dailySoftUsd: string
    dailyHardUsd: string
    weeklyHardUsd: string
    dailyHardQuota: string
  },
  t: ReturnType<typeof useTranslate>
): { ok: true; payload: PelagoModelPolicy | null } | { ok: false; field: string; message: string } {
  if (input.restrictAgents && input.allowedAgents.length === 0) {
    return {
      ok: false,
      field: 'agents',
      message: t(
        'ztc.modelOverride.errEmptyAgents',
        'Select at least one allowed provider, or turn off provider restriction.'
      )
    }
  }
  const dSoft = parseStrictPositive(input.dailySoftUsd, MAX_DAILY_USD)
  const dHard = parseStrictPositive(input.dailyHardUsd, MAX_DAILY_USD)
  const wHard = parseStrictPositive(input.weeklyHardUsd, MAX_WEEKLY_OR_QUOTA)
  const qHard = parseStrictPositive(input.dailyHardQuota, MAX_WEEKLY_OR_QUOTA)
  const numErr = t(
    'ztc.modelOverride.errInvalidNumber',
    'Budget thresholds must be positive numbers within allowed limits.'
  )
  if (!dSoft.ok) {
    return { ok: false, field: 'dsoft', message: numErr }
  }
  if (!dHard.ok) {
    return { ok: false, field: 'dhard', message: numErr }
  }
  if (!wHard.ok) {
    return { ok: false, field: 'whard', message: numErr }
  }
  if (!qHard.ok) {
    return { ok: false, field: 'qhard', message: numErr }
  }
  if (dSoft.value !== undefined && dHard.value !== undefined && dSoft.value > dHard.value) {
    return {
      ok: false,
      field: 'dsoft',
      message: t('ztc.modelOverride.errSoftGtHard', 'Daily warn limit must be <= daily lock limit.')
    }
  }
  if (dHard.value !== undefined && wHard.value !== undefined && dHard.value > wHard.value) {
    return {
      ok: false,
      field: 'dhard',
      message: t(
        'ztc.modelOverride.errDailyGtWeekly',
        'Daily lock limit must be <= weekly lock limit.'
      )
    }
  }
  const prev = input.initialPolicy
  const prevWeeklySoft = prev?.budget?.weeklySoftUsd
  const preservedWeeklySoft =
    prevWeeklySoft !== undefined && (wHard.value === undefined || prevWeeklySoft <= wHard.value)
      ? prevWeeklySoft
      : wHard.value !== undefined && prevWeeklySoft !== undefined
        ? wHard.value
        : undefined
  const prevQuotaSoft = prev?.budget?.dailySoftQuotaUnits
  const preservedQuotaSoft =
    prevQuotaSoft !== undefined && (qHard.value === undefined || prevQuotaSoft <= qHard.value)
      ? prevQuotaSoft
      : qHard.value !== undefined && prevQuotaSoft !== undefined
        ? qHard.value
        : undefined
  const budget: PelagoModelBudget = {
    ...(preservedWeeklySoft !== undefined ? { weeklySoftUsd: preservedWeeklySoft } : {}),
    ...(preservedQuotaSoft !== undefined ? { dailySoftQuotaUnits: preservedQuotaSoft } : {}),
    ...(dSoft.value !== undefined ? { dailySoftUsd: dSoft.value } : {}),
    ...(dHard.value !== undefined ? { dailyHardUsd: dHard.value } : {}),
    ...(wHard.value !== undefined ? { weeklyHardUsd: wHard.value } : {}),
    ...(qHard.value !== undefined ? { dailyHardQuotaUnits: qHard.value } : {})
  }
  const next: PelagoModelPolicy = {
    ...(prev?.inheritParent !== undefined ? { inheritParent: prev.inheritParent } : {}),
    ...(prev?.tierChains ? { tierChains: prev.tierChains } : {}),
    ...(prev?.specialtyChains ? { specialtyChains: prev.specialtyChains } : {}),
    ...(prev?.taskRules ? { taskRules: prev.taskRules } : {}),
    ...(prev?.quotaFailover !== undefined ? { quotaFailover: prev.quotaFailover } : {}),
    ...(prev?.escalateOnFailure !== undefined ? { escalateOnFailure: prev.escalateOnFailure } : {}),
    ...(prev?.smartCheckpoint !== undefined ? { smartCheckpoint: prev.smartCheckpoint } : {}),
    ...(input.routingMode !== POLICY_INHERIT_VALUE
      ? { routingMode: input.routingMode as PelagoRoutingMode }
      : {}),
    ...(input.maxTier !== POLICY_INHERIT_VALUE
      ? { maxTier: input.maxTier as PelagoRoutableTier }
      : {}),
    ...(input.externalMaxTier !== POLICY_INHERIT_VALUE
      ? { externalMaxTier: input.externalMaxTier as PelagoRoutableTier }
      : {}),
    ...(input.restrictAgents ? { allowedAgents: input.allowedAgents } : {}),
    ...(Object.keys(budget).length > 0 ? { budget } : {})
  }
  return { ok: true, payload: Object.keys(next).length > 0 ? next : null }
}
