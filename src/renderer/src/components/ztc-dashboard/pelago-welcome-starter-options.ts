// Shared blueprint starter-role toggle, bot-language resolver, and Model Fabric readiness helper for Welcome Wizard.
import { useSyncExternalStore } from 'react'
import { listModelFabricProviders } from '@/components/settings/bots/ztc-shared/pelago-model-fabric-client'
import { isLegacyModelFabricRpcError } from '@/components/settings/bots/ztc-shared/pelago-model-fabric-labels'
import { isModelFabricReady } from '@/pelago-shell/pelago-ide-agent-readiness'
import { useAppStore } from '@/store/index'
import type { BotAgent } from '../../../../shared/bot-types'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export type PelagoBotLanguage = 'zh' | 'zh-Hant' | 'en'

let deployStarterRoles = true
let deployStarterPipelines = true
let enableDailyBriefingOnLaunch = true
let runFirstStarterOnLaunch = false
const listeners = new Set<() => void>()

const notifyOptions = () => {
  for (const listener of listeners) {
    listener()
  }
}

export function getPelagoBlueprintStarterRoles(): boolean {
  return deployStarterRoles
}

export function setPelagoBlueprintStarterRoles(next: boolean): void {
  if (deployStarterRoles === next) {
    return
  }
  deployStarterRoles = next
  notifyOptions()
}

export function getPelagoBlueprintStarterPipelines(): boolean {
  return deployStarterPipelines
}

export function setPelagoBlueprintStarterPipelines(next: boolean): void {
  if (deployStarterPipelines === next) {
    return
  }
  deployStarterPipelines = next
  notifyOptions()
}

export function getPelagoWelcomeEnableDailyBriefing(): boolean {
  return enableDailyBriefingOnLaunch
}

export function setPelagoWelcomeEnableDailyBriefing(next: boolean): void {
  if (enableDailyBriefingOnLaunch === next) {
    return
  }
  enableDailyBriefingOnLaunch = next
  notifyOptions()
}

export function getPelagoWelcomeRunFirstStarter(): boolean {
  return runFirstStarterOnLaunch
}

export function setPelagoWelcomeRunFirstStarter(next: boolean): void {
  if (runFirstStarterOnLaunch === next) {
    return
  }
  runFirstStarterOnLaunch = next
  notifyOptions()
}

export function resetPelagoWelcomeActivationOptions(): void {
  if (enableDailyBriefingOnLaunch === true && runFirstStarterOnLaunch === false) {
    return
  }
  enableDailyBriefingOnLaunch = true
  runFirstStarterOnLaunch = false
  notifyOptions()
}

function subscribeStarterRoles(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function usePelagoBlueprintStarterRoles(): boolean {
  return useSyncExternalStore(subscribeStarterRoles, getPelagoBlueprintStarterRoles, () => true)
}

export function usePelagoBlueprintStarterPipelines(): boolean {
  return useSyncExternalStore(subscribeStarterRoles, getPelagoBlueprintStarterPipelines, () => true)
}

export function usePelagoWelcomeEnableDailyBriefing(): boolean {
  return useSyncExternalStore(subscribeStarterRoles, getPelagoWelcomeEnableDailyBriefing, () => true)
}

export function usePelagoWelcomeRunFirstStarter(): boolean {
  return useSyncExternalStore(subscribeStarterRoles, getPelagoWelcomeRunFirstStarter, () => false)
}

/** Resolves the botLanguage (`zh` | `zh-Hant` | `en`) matching the active Pelago UI language. */
export function resolvePelagoBotLanguage(
  t: (key: string, fallback: string) => string,
  uiLanguage?: string | null
): PelagoBotLanguage {
  const fromCatalog = t('pelago.meta.localeCode', '')
  if (fromCatalog === 'zh' || fromCatalog === 'zh-Hant' || fromCatalog === 'en') {
    return fromCatalog
  }
  const raw = (uiLanguage ?? useAppStore.getState()?.settings?.uiLanguage ?? '')
    .trim()
    .toLowerCase()
  if (raw.startsWith('zh')) {
    return raw.includes('hant') || raw.includes('tw') || raw.includes('hk') ? 'zh-Hant' : 'zh'
  }
  return 'en'
}

/** Returns true/false when Model Fabric state is known, or null on legacy hosts / transient errors. */
export async function checkWelcomeModelFabricReady(
  target: ZtcCardsRuntimeTarget
): Promise<boolean | null> {
  try {
    const res = await listModelFabricProviders(target)
    return isModelFabricReady(res.providers, res.routeGroups ?? [])
  } catch (err: unknown) {
    if (isLegacyModelFabricRpcError(err)) {
      return null
    }
    return null
  }
}

export function isDirectModelFabricNotReady(
  defaultBotAgent: BotAgent | undefined,
  fabricReady: boolean | null
): boolean {
  return (
    (defaultBotAgent === undefined || defaultBotAgent === 'pelago-direct') && fabricReady === false
  )
}
