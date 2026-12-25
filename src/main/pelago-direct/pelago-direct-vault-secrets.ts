// Single-pass vault secret aggregation across IM Bridge, A2A, Credential Vault, Web Search, Local Webhook, and Model Fabric.
import { collectAllPelagoCredentialVaultSecrets } from '../bots/pelago-vault/pelago-credential-vault-store'
import { collectZtcLocalWebhookSecrets } from '../bots/ztc-events/ztc-local-webhook'
import { collectAllImBridgeVaultSecrets } from '../im-bridge/im-bridge-vault'
import { getHostModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import { collectAllPelagoA2aVaultSecrets } from '../pelago-a2a/pelago-a2a-vault'
import { canReadOpenAiSpeechApiKey, readOpenAiSpeechApiKey } from '../speech/openai-api-key-store'
import {
  canReadOpenAiCompatibleSpeechProvider,
  readOpenAiCompatibleSpeechProvider
} from '../speech/openai-compatible-speech-provider-store'
import { collectAllWebSearchVaultSecrets } from './pelago-web-search-vault'

async function collectSpeechVaultSecrets(): Promise<string[]> {
  const out: string[] = []
  try {
    if (await canReadOpenAiCompatibleSpeechProvider()) {
      const p = await readOpenAiCompatibleSpeechProvider()
      if (p?.apiKey.trim()) { out.push(p.apiKey.trim()) }
    }
  } catch {
    // Non-fatal.
  }
  try {
    if (await canReadOpenAiSpeechApiKey()) {
      const k = await readOpenAiSpeechApiKey()
      if (k.trim()) { out.push(k.trim()) }
    }
  } catch {
    // Non-fatal.
  }
  return out
}

/** Single-pass read of ALL stored Model Fabric, Web Search & IM Bridge secrets for shell sealing & scrubbing. */
export async function collectActiveModelFabricVaultSecrets(): Promise<string[]> {
  const combined = new Set<string>()
  for (const secret of [
    ...(await collectAllImBridgeVaultSecrets()),
    ...(await collectAllPelagoA2aVaultSecrets()),
    ...(await collectAllPelagoCredentialVaultSecrets()),
    ...(await collectAllWebSearchVaultSecrets()),
    ...(await collectZtcLocalWebhookSecrets()),
    ...(await collectSpeechVaultSecrets())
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
