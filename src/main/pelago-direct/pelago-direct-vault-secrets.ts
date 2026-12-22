// Single-pass vault secret aggregation across IM Bridge, A2A, Credential Vault, Web Search, and Model Fabric.
import { collectAllPelagoCredentialVaultSecrets } from '../bots/pelago-vault/pelago-credential-vault-store'
import { collectAllImBridgeVaultSecrets } from '../im-bridge/im-bridge-vault'
import { getHostModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import { collectAllPelagoA2aVaultSecrets } from '../pelago-a2a/pelago-a2a-vault'
import { collectAllWebSearchVaultSecrets } from './pelago-web-search-vault'

/** Single-pass read of ALL stored Model Fabric, Web Search & IM Bridge secrets for shell sealing & scrubbing. */
export async function collectActiveModelFabricVaultSecrets(): Promise<string[]> {
  const combined = new Set<string>()
  for (const secret of [
    ...(await collectAllImBridgeVaultSecrets()),
    ...(await collectAllPelagoA2aVaultSecrets()),
    ...(await collectAllPelagoCredentialVaultSecrets()),
    ...(await collectAllWebSearchVaultSecrets())
  ]) {
    const trimmed = secret.trim()
    if (trimmed.length >= 3) {
      combined.add(trimmed)
    }
  }
  try {
    const store = getHostModelFabricProviderStore()
    if (store.listAllVaultSecrets) {
      for (const secret of await store.listAllVaultSecrets()) {
        const trimmed = secret.trim()
        if (trimmed.length >= 3) {
          combined.add(trimmed)
        }
      }
      return [...combined]
    }
    const snapshot = await store.listProviders()
    const activeProviders = snapshot.providers.filter(
      (provider) => provider.authHeaderMode !== 'none' && provider.keys.length > 0
    )
    const allKeyGroups = await Promise.all(
      activeProviders.map((provider) => store.resolveActiveKeySecrets(provider.id).catch(() => []))
    )
    for (const keys of allKeyGroups) {
      for (const k of keys) {
        const trimmed = k.secret.trim()
        if (trimmed.length >= 3) {
          combined.add(trimmed)
        }
      }
    }
  } catch {
    // Return any already-collected secrets on partial failure.
  }
  return [...combined]
}
