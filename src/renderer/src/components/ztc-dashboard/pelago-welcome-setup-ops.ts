// Pure async operations for Chief creation, approval detection, and upstream onboarding close.
import { assignPelagoBotOrg } from '@/components/pelago-org/pelago-org-client'
import type { Translate } from '@/i18n/use-translate'
import { createBot } from '@/lib/bot-catalog'
import { NewBotNameSchema, type BotAgent } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { OnboardingOutcome } from '../../../../shared/onboarding/onboarding-state-types'
import { syncOnboardingState } from '../onboarding/show-onboarding-event'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export type PendingCreatedChief = {
  hostId: string
  id: string
  name: string
  roleConfirmed: boolean
}

export function closeUpstreamOnboarding(outcome: OnboardingOutcome): void {
  const api = window.api?.onboarding
  if (!api?.update) {
    return
  }
  void api
    .update({
      closedAt: Date.now(),
      outcome,
      checklist: { dismissed: outcome === 'dismissed' }
    })
    .then((next) => syncOnboardingState(next))
    .catch(() => {
      // Self-healed on next launch by useOnboardingAndFeatureTips legacy reconciliation.
    })
}

export function isPendingApprovalResponse(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'pendingApproval' in value &&
    (value as { pendingApproval?: unknown }).pendingApproval === true
  )
}

export async function ensurePelagoChiefCreated(args: {
  t: Translate
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  chiefName: string
  defaultChiefName: string
  defaultBotAgent: BotAgent | undefined
  pendingRef: { current: PendingCreatedChief | null }
  allowFallbackName: boolean
  retainUntilLaunchDone: boolean
}): Promise<{ id: string; name: string; freshlyCreated: boolean }> {
  const { t, hostId, target, chiefName, defaultChiefName, defaultBotAgent, pendingRef } = args
  const candidateName =
    chiefName.trim().length > 0 ? chiefName.trim() : args.allowFallbackName ? defaultChiefName : ''
  if (!candidateName) {
    throw new Error(t('ztc.onboarding.step2.nameRequired', 'Please enter a Chief of Staff name.'))
  }
  const parsed = NewBotNameSchema.safeParse(candidateName)
  if (!parsed.success || parsed.data.trim().length === 0) {
    throw new Error(
      parsed.error?.issues[0]?.message ??
        t('ztc.onboarding.step2.createFailed', 'Failed to create Chief of Staff bot.')
    )
  }
  const chiefTitle = t('ztc.onboarding.step2.defaultChiefTitle', 'Chief of Staff')
  const existing = pendingRef.current
  if (existing && existing.hostId === hostId) {
    if (existing.roleConfirmed) {
      return { id: existing.id, name: existing.name, freshlyCreated: false }
    }
    await assignPelagoBotOrg({ botId: existing.id, role: 'chief', title: chiefTitle }, target)
    existing.roleConfirmed = true
    if (!args.retainUntilLaunchDone) {
      pendingRef.current = null
    }
    return { id: existing.id, name: existing.name, freshlyCreated: true }
  }

  const bot = await createBot(hostId, {
    name: parsed.data,
    ...(defaultBotAgent ? { agent: defaultBotAgent } : {}),
    org: { role: 'chief', title: chiefTitle }
  })
  const created: PendingCreatedChief = {
    hostId,
    id: bot.id,
    name: bot.name,
    roleConfirmed: bot.org?.role === 'chief'
  }
  // Retain across multi-step launch so retrying after a later failure never creates a duplicate Chief.
  pendingRef.current = created
  if (!created.roleConfirmed) {
    await assignPelagoBotOrg({ botId: created.id, role: 'chief', title: chiefTitle }, target)
    created.roleConfirmed = true
  }
  if (!args.retainUntilLaunchDone) {
    pendingRef.current = null
  }
  return { id: created.id, name: created.name, freshlyCreated: true }
}
