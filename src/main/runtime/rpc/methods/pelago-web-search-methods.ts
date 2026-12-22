// Strictly local-desktop owner-only RPC methods for Pelago Controlled Web Search providers & connectivity tests.
import {
  PelagoWebSearchGetConfigParams,
  PelagoWebSearchSaveConfigParams,
  PelagoWebSearchTestParams,
  validateWebSearchApiKey,
  type PelagoWebSearchTestResult
} from '../../../../shared/ztc-bots/pelago-web-search-config'
import { readZtcSharedDefaults } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { scrubDirectToolText } from '../../../pelago-direct/pelago-direct-output-sanitizer'
import { collectActiveModelFabricVaultSecrets } from '../../../pelago-direct/pelago-direct-vault-secrets'
import { executeControlledWebSearch } from '../../../pelago-direct/pelago-direct-web-search'
import { getHostPelagoWebSearchConfigStore } from '../../../pelago-direct/pelago-web-search-vault'
import { defineMethod, InvalidArgumentError } from '../core'
import { localDesktopOwnerOnly } from './bots-caller-gates'

export const PELAGO_WEB_SEARCH_METHODS = [
  defineMethod({
    name: 'pelago.webSearch.getConfig',
    permission: 'workspace',
    params: PelagoWebSearchGetConfigParams,
    handler: async (_params, context) => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can inspect Controlled Web Search provider settings.'
      )
      return getHostPelagoWebSearchConfigStore().getConfig()
    }
  }),

  defineMethod({
    name: 'pelago.webSearch.saveConfig',
    permission: 'workspace',
    params: PelagoWebSearchSaveConfigParams,
    handler: async (params, context) => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can modify Controlled Web Search provider settings.'
      )
      try {
        const snapshot = await getHostPelagoWebSearchConfigStore().saveConfig(params)
        context.runtime.notifyBotsChanged({ kinds: ['settings'] })
        return snapshot
      } catch (err) {
        const raw = err instanceof Error ? err.message : 'Failed to save Controlled Web Search configuration.'
        const draftSecret = typeof params.apiKey === 'string' && params.apiKey.trim() ? [params.apiKey.trim()] : []
        throw new InvalidArgumentError(scrubDirectToolText(raw, draftSecret))
      }
    }
  }),

  defineMethod({
    name: 'pelago.webSearch.test',
    permission: 'workspace',
    params: PelagoWebSearchTestParams,
    handler: async (params, context): Promise<PelagoWebSearchTestResult> => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can run a Controlled Web Search connectivity test.'
      )
      const store = getHostPelagoWebSearchConfigStore()
      const saved = await store.resolveRuntimeConfig(params.provider)
      const provider = params.provider ?? saved.provider
      const rawDraftKey = typeof params.apiKey === 'string' ? params.apiKey.trim() : ''
      let apiKey: string | null = saved.apiKey
      if (rawDraftKey.length > 0) {
        try {
          apiKey = validateWebSearchApiKey(rawDraftKey)
        } catch (err) {
          return {
            ok: false,
            provider,
            resultCount: 0,
            latencyMs: 0,
            error: err instanceof Error ? err.message : 'Invalid search API key format.'
          }
        }
      }
      const searxngBaseUrl =
        params.searxngBaseUrl !== undefined ? params.searxngBaseUrl : saved.searxngBaseUrl
      const [defaults, allVaultSecrets] = await Promise.all([
        readZtcSharedDefaults().catch(() => null),
        collectActiveModelFabricVaultSecrets().catch(() => [])
      ])
      const scrubSecrets = apiKey ? [...allVaultSecrets, apiKey] : allVaultSecrets
      const query = params.query?.trim() || 'Pelago AI workspace'
      const startedAt = Date.now()
      try {
        const outcome = await executeControlledWebSearch({
          query,
          maxResults: 3,
          domainPolicy: {
            allowedDomains: defaults?.webAccessAllowedDomains ?? [],
            blockedDomains: defaults?.webAccessBlockedDomains ?? []
          },
          vaultSecrets: scrubSecrets,
          searchConfig: { provider, apiKey, searxngBaseUrl }
        })
        const first = outcome.results[0]
        return {
          ok: true,
          provider: outcome.provider,
          resultCount: outcome.results.length,
          latencyMs: Date.now() - startedAt,
          ...(first
            ? {
                sampleTitle: scrubDirectToolText(first.title, scrubSecrets),
                sampleUrl: scrubDirectToolText(first.url, scrubSecrets)
              }
            : {})
        }
      } catch (err) {
        const raw = err instanceof Error ? err.message : String(err)
        return {
          ok: false,
          provider,
          resultCount: 0,
          latencyMs: Date.now() - startedAt,
          error: scrubDirectToolText(raw, scrubSecrets)
        }
      }
    }
  })
] as const
