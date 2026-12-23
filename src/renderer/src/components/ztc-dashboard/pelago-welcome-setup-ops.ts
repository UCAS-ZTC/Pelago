// Pure async operations for Chief creation, approval detection, and upstream onboarding close.
import { toast } from 'sonner'
import {
  assignPelagoBotOrg,
  fetchPelagoDesktopBriefingStatus,
  savePelagoGovernanceSettings
} from '@/components/pelago-org/pelago-org-client'
import { publishPelagoOrgTerminology } from '@/components/pelago-org/pelago-org-display'
import type { Translate } from '@/i18n/use-translate'
import { createBot } from '@/lib/bot-catalog'
import { NewBotNameSchema, type Bot, type BotAgent } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { OnboardingOutcome } from '../../../../shared/onboarding/onboarding-state-types'
import { syncOnboardingState } from '../onboarding/show-onboarding-event'
import { applyWelcomeBlueprintActivation } from './pelago-blueprint-context'
import { applyPelagoCompanyBlueprint } from './pelago-company-blueprint-runner'
import type { PelagoCompanyBlueprint } from './pelago-company-blueprints'
import { startPelagoPipelineRun } from '../pelago-pipelines/pelago-pipelines-client'
import {
  checkWelcomeModelFabricReady,
  getPelagoBlueprintStarterPipelines,
  getPelagoBlueprintStarterRoles,
  getPelagoWelcomeEnableDailyBriefing,
  getPelagoWelcomeRunFirstStarter,
  isDirectModelFabricNotReady,
  resolvePelagoBotLanguage,
  type PelagoBotLanguage
} from './pelago-welcome-starter-options'
import type { PelagoBuiltinTerminologyPreset } from './PelagoWelcomeBlueprintStep'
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
  botLanguage?: PelagoBotLanguage
  skipFirstRun?: boolean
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
  const chiefTitle =
    defaultChiefName.trim() || t('ztc.onboarding.step2.defaultChiefTitle', 'Chief of Staff')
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

  const botLanguage = args.botLanguage ?? resolvePelagoBotLanguage(t)
  const basePayload = {
    name: parsed.data,
    ...(defaultBotAgent ? { agent: defaultBotAgent } : {}),
    org: { role: 'chief' as const, title: chiefTitle }
  }
  let bot
  try {
    bot = await createBot(hostId, {
      ...basePayload,
      botLanguage,
      ...(args.skipFirstRun ? { skipFirstRun: true } : {})
    })
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    if (/botLanguage|skipFirstRun|unrecognized_key|invalid_argument/i.test(msg)) {
      bot = await createBot(hostId, basePayload)
    } else {
      throw error
    }
  }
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

export function formatWelcomeBlueprintToast(
  t: Translate,
  blueprintTitle: string,
  createdUnits: number,
  createdBots: number,
  createdPipelines = 0
): string | null {
  if (createdPipelines > 0 && createdUnits > 0 && createdBots > 0) {
    return t('pelago.onboarding.launch.blueprintWithPipelinesToast', 'Deployed “{{name}}” ({{units}} units, {{bots}} employees, {{pipelines}} starter workflows).', { name: blueprintTitle, units: createdUnits, bots: createdBots, pipelines: createdPipelines })
  }
  if (createdPipelines > 0 && createdUnits === 0 && createdBots === 0) {
    return t('pelago.onboarding.launch.blueprintPipelinesOnlyToast', 'Installed {{pipelines}} starter workflow(s) for “{{name}}”.', { name: blueprintTitle, pipelines: createdPipelines })
  }
  if (createdUnits > 0 && createdBots > 0) {
    if (createdUnits === 1 && createdBots === 1) { return t('pelago.onboarding.launch.blueprintWithOneUnitOneBotToast', 'Deployed “{{name}}” (1 unit, 1 employee).', { name: blueprintTitle }) }
    if (createdBots === 1) { return t('pelago.onboarding.launch.blueprintWithOneBotToast', 'Deployed “{{name}}” ({{units}} units, 1 employee).', { name: blueprintTitle, units: createdUnits }) }
    if (createdUnits === 1) { return t('pelago.onboarding.launch.blueprintWithOneUnitToast', 'Deployed “{{name}}” (1 unit, {{bots}} employees).', { name: blueprintTitle, bots: createdBots }) }
    return t('pelago.onboarding.launch.blueprintWithBotsToast', 'Deployed “{{name}}” ({{units}} units, {{bots}} employees).', { name: blueprintTitle, units: createdUnits, bots: createdBots })
  }
  if (createdUnits > 0) {
    return createdUnits === 1
      ? t('ztc.onboarding.launch.blueprintToastOne', 'Deployed “{{name}}” (1 unit).', { name: blueprintTitle })
      : t('ztc.onboarding.launch.blueprintToast', 'Deployed “{{name}}” ({{count}} units).', { name: blueprintTitle, count: createdUnits })
  }
  if (createdBots > 0) {
    return createdBots === 1
      ? t('pelago.onboarding.launch.blueprintBotsOnlyToastOne', 'Created 1 starter employee for “{{name}}”.', { name: blueprintTitle })
      : t('pelago.onboarding.launch.blueprintBotsOnlyToast', 'Created {{bots}} starter employees for “{{name}}”.', { name: blueprintTitle, bots: createdBots })
  }
  return null
}

/** Runs terminology save, auto-Chief creation (blank or blueprint without starter roles), and blueprint deployment. */
export async function executeWelcomeLaunchOps(args: {
  t: Translate
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  isSameHost: () => boolean
  chiefBot: Bot | null
  chiefName: string
  defaultChiefName: string
  existingCompanyName: string
  defaultBotAgent: BotAgent | undefined
  selectedBlueprint: PelagoCompanyBlueprint | null
  createStarterRoles?: boolean
  terminologyPreset: PelagoBuiltinTerminologyPreset
  terminologyDirty: boolean
  pendingRef: { current: PendingCreatedChief | null }
  onClearBlueprint: () => void
  onClearTerminologyDirty: () => void
}): Promise<'ok' | 'host-changed'> {
  const { t, hostId, target, isSameHost } = args
  if (args.terminologyDirty) {
    const trimmedCompany = args.existingCompanyName.trim()
    const payload = {
      preset: args.terminologyPreset,
      ...(trimmedCompany ? { companyName: trimmedCompany } : {})
    }
    const saveRes = await savePelagoGovernanceSettings({ orgTerminology: payload }, target)
    if (!isSameHost()) {
      return 'host-changed'
    }
    if (isPendingApprovalResponse(saveRes)) {
      toast.info(
        t(
          'ztc.onboarding.launch.termsPendingApproval',
          'Terminology change queued for approval under current governance policy.'
        )
      )
    } else {
      publishPelagoOrgTerminology(hostId, payload)
    }
    args.onClearTerminologyDirty()
  }

  const shouldDeployStarterRoles = args.createStarterRoles ?? getPelagoBlueprintStarterRoles()
  const shouldDeployStarterPipelines = getPelagoBlueprintStarterPipelines()
  const needsAutoChief = !args.chiefBot && (!args.selectedBlueprint || !shouldDeployStarterRoles)
  const wantsRunFirstStarter = Boolean(args.selectedBlueprint) && getPelagoWelcomeRunFirstStarter()
  const needsModelCheck =
    needsAutoChief || (Boolean(args.selectedBlueprint) && shouldDeployStarterRoles) || wantsRunFirstStarter
  const fabricReady = needsModelCheck ? await checkWelcomeModelFabricReady(target) : null
  if (!isSameHost()) {
    return 'host-changed'
  }
  const fabricNotReady = isDirectModelFabricNotReady(args.defaultBotAgent, fabricReady)
  let createdAnyBot = false

  if (needsAutoChief) {
    try {
      const created = await ensurePelagoChiefCreated({
        t,
        hostId,
        target,
        chiefName: args.chiefName,
        defaultChiefName: args.defaultChiefName,
        defaultBotAgent: args.defaultBotAgent,
        skipFirstRun: fabricNotReady,
        pendingRef: args.pendingRef,
        allowFallbackName: true,
        retainUntilLaunchDone: true
      })
      if (!isSameHost()) {
        return 'host-changed'
      }
      if (created.freshlyCreated) {
        createdAnyBot = true
        toast.success(
          t('ztc.onboarding.step2.createdToast', 'Created Chief of Staff “{{name}}”.', {
            name: created.name
          })
        )
      }
    } catch (chiefErr) {
      if (!args.selectedBlueprint && fabricNotReady) {
        toast.warning(
          t(
            'pelago.onboarding.launch.chiefSkippedNoModel',
            'Skipped automatic Chief of Staff creation because no model provider is configured yet. Add a provider in Models & Keys, then hire your Chief anytime.'
          )
        )
      } else {
        throw chiefErr
      }
    }
  }

  if (args.selectedBlueprint) {
    const bpRes = await applyPelagoCompanyBlueprint(args.selectedBlueprint, target, t, isSameHost, {
      createStarterRoles: shouldDeployStarterRoles,
      createStarterPipelines: shouldDeployStarterPipelines,
      hostId
    })
    if (!isSameHost()) {
      return 'host-changed'
    }
    if (bpRes.createdBotsCount > 0) { createdAnyBot = true }
    await applyWelcomeBlueprintActivation({
      enableDailyBriefing: getPelagoWelcomeEnableDailyBriefing(), runFirstStarter: wantsRunFirstStarter,
      fabricNotReady, firstPipelineId: bpRes.deployedPipelineIds?.[0], isSameHost,
      saveDailyBriefing: async () => {
        const s = (await fetchPelagoDesktopBriefingStatus(target).catch(() => null))?.schedule
        return savePelagoGovernanceSettings({ operatingDigestSchedule: { dailyEnabled: true, dailyTime: s?.dailyTime ?? '09:00', catchUpMissed: s?.catchUpMissed ?? true, pinGenerated: s?.pinGenerated ?? true } }, target)
      },
      runStarter: (pipelineId) => startPelagoPipelineRun({ pipelineId }, target),
      onActivationWarning: (kind, err) => {
        const fb = kind === 'briefing' ? t('pelago.digest.schedule.saveFailed', 'Failed to save scheduled briefing settings.') : t('pelago.blueprints.activated.runFailedToast', 'Could not start starter workflow.')
        toast.warning(err instanceof Error ? err.message : fb)
      }
    })
    const bpToast = formatWelcomeBlueprintToast(
      t, t(args.selectedBlueprint.titleKey, args.selectedBlueprint.titleFallback),
      bpRes.createdCount, bpRes.createdBotsCount, bpRes.createdPipelinesCount
    )
    if (bpToast) { toast.success(bpToast) }
    args.onClearBlueprint()
  }

  if (fabricNotReady && createdAnyBot) {
    toast.warning(
      t(
        'pelago.onboarding.launch.fabricNotReadyNotice',
        'No Model Routing Center provider is ready yet — add an API key or local model in Models & Keys before chatting with Pelago Direct employees.'
      )
    )
  }
  return isSameHost() ? 'ok' : 'host-changed'
}
