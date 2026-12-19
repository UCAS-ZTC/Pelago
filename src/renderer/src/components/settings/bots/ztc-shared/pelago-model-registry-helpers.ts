// Small pure helpers extracted from PelagoModelRegistryHubTab.
import type { PelagoModelPolicy } from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoModelCatalogSnapshot } from './pelago-model-registry-client'

export const MAX_MODEL_REGISTRY_IMPORT_BYTES = 2 * 1024 * 1024

export function isLegacyModelRegistryHostError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /method_not_found|unknown method|not implemented/i.test(msg)
}

export function hasConfiguredPolicyChains(policy: PelagoModelPolicy): boolean {
  return (
    Object.values(policy.tierChains ?? {}).some((c) => Array.isArray(c) && c.length > 0) ||
    Object.values(policy.specialtyChains ?? {}).some((c) => Array.isArray(c) && c.length > 0)
  )
}

export function exportModelOverridesJson(snapshot: PelagoModelCatalogSnapshot): void {
  const payload = JSON.stringify(
    { version: 1, overrides: snapshot.overrides, policy: snapshot.companyPolicy ?? {} },
    null,
    2
  )
  const blob = new Blob([payload], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'pelago-model-catalog-overrides.json'
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
