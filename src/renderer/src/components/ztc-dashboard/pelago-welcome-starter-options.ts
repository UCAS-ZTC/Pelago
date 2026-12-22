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
const listeners = new Set<() => void>()

export function getPelagoBlueprintStarterRoles(): boolean {
  return deployStarterRoles
}

export function setPelagoBlueprintStarterRoles(next: boolean): void {
  if (deployStarterRoles === next) {
    return
  }
  deployStarterRoles = next
  for (const listener of listeners) {
    listener()
  }
}

export function getPelagoBlueprintStarterPipelines(): boolean {
  return deployStarterPipelines
}

export function setPelagoBlueprintStarterPipelines(next: boolean): void {
  if (deployStarterPipelines === next) {
    return
  }
  deployStarterPipelines = next
  for (const listener of listeners) {
    listener()
  }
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
