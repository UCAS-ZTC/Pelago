// Regression suite for Model Fabric v0.1.20 audit fixes (#3, #4, #7, #8, #9, #10).
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { ModelFabricRouteGroup } from '../../shared/model-fabric/model-fabric-routing-schemas'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import type { PelagoModelClassificationOverride } from '../../shared/ztc-bots/pelago-model-registry-schema'
import * as mainHttpClient from '../network/http-client'
import { CacheAffinityCoordinator } from './model-fabric-cache-affinity'
import { extractUpstreamErrorMessage } from './model-fabric-gateway-errors'
import { createGatewayUsageFinisher } from './model-fabric-gateway-usage-finisher'
import type { ModelFabricIrRequest } from './model-fabric-ir-types'
import { KeyCooldownTracker } from './model-fabric-key-cooldown'
import { KeyHealthTracker } from './model-fabric-key-health'
import { createGuardedUpstreamFetch } from './model-fabric-pinned-fetch'
import { encodeIrForProtocol } from './model-fabric-protocol-bridge'
import {
  estimateTargetEffectiveCostPer1M,
  selectRouteGroupCandidates
} from './model-fabric-route-group-selector'
import { dispatchWithKeyFailover } from './model-fabric-upstream-dispatch'
import { isBotRecordEligibleForModelFabric } from './model-fabric-usage-costing'

function makeProvider(overrides: Partial<ModelFabricProvider> = {}): ModelFabricProvider {
  return {
    id: 'prov-a',
    label: 'Provider A',
    presetId: 'custom',
    protocol: 'openai-chat',
    baseUrl: 'https://api.example.com/v1',
    authHeaderMode: 'bearer',
    enabled: true,
    keys: [
      { keyId: 'k1', label: 'k1', maskedTail: '…1', enabled: true, order: 0, addedAt: 1 },
      { keyId: 'k2', label: 'k2', maskedTail: '…2', enabled: true, order: 1, addedAt: 2 }
    ],
    models: [{ id: 'gpt-4o-mini', enabled: true }],
    failover: { cooldownMs: 60_000, maxAttempts: 2 },
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('[P0-3] HTTP 429/529 status preservation & providerId/modelId eligibility', () => {
  it('preserves [HTTP 429]/[HTTP 529] prefixes on upstream error messages', () => {
    const cn429 = extractUpstreamErrorMessage(
      JSON.stringify({ error: { message: '当前并发超限，请稍后重试' } }),
      429
    )
    expect(cn429).toContain('[HTTP 429]')
    expect(cn429).toContain('并发超限')

    const anthropic529 = extractUpstreamErrorMessage(
      JSON.stringify({ error: { message: 'Overloaded' } }),
      529
    )
    expect(anthropic529).toContain('[HTTP 529]')
    expect(anthropic529).toContain('Overloaded')
  })

  it('recognizes providerId/modelId sessionModel as eligible for bot.modelFabric', () => {
    const bot = {
      id: 'bot-1',
      agent: 'pelago-direct',
      modelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' }
    } as unknown as Bot
    expect(
      isBotRecordEligibleForModelFabric(bot, {
        sessionId: 's-1',
        provider: 'pelago-direct',
        options: { model: 'deepseek/deepseek-chat' }
      })
    ).toBe(true)
    expect(
      isBotRecordEligibleForModelFabric(bot, {
        sessionId: 's-1',
        provider: 'pelago-direct',
        options: { model: 'other/gpt-4o' }
      })
    ).toBe(false)
  })
})

describe('[P0-4] Protocol encoders strip reasoning effort for non-reasoning models', () => {
  it('strips reasoning fields for non-reasoning targets across all 4 protocols while retaining for reasoning models', () => {
    const ir: ModelFabricIrRequest = {
      model: 'gpt-4o-mini',
      system: ['Be helpful.'],
      messages: [{ role: 'user', parts: [{ kind: 'text', text: 'Hi' }] }],
      tools: [],
      reasoningEffort: 'high',
      thinkingBudgetTokens: 16_000,
      stream: false
    }

    const chatNonReason = encodeIrForProtocol('openai-chat', ir, 'gpt-4o-mini') as Record<string, unknown>
    expect(chatNonReason.reasoning_effort).toBeUndefined()
    const chatReason = encodeIrForProtocol('openai-chat', ir, 'gpt-5') as Record<string, unknown>
    expect(chatReason.reasoning_effort).toBe('high')

    const respNonReason = encodeIrForProtocol('openai-responses', ir, 'gpt-4o-mini') as Record<string, unknown>
    expect(respNonReason.reasoning).toBeUndefined()
    const respReason = encodeIrForProtocol('openai-responses', ir, 'o3') as Record<string, unknown>
    expect(respReason.reasoning).toMatchObject({ effort: 'high' })

    const anthNonReason = encodeIrForProtocol('anthropic-messages', ir, 'claude-3-haiku') as Record<string, unknown>
    expect(anthNonReason.thinking).toBeUndefined()
    const anthReason = encodeIrForProtocol('anthropic-messages', ir, 'claude-sonnet-4') as Record<string, unknown>
    expect(anthReason.thinking).toBeDefined()

    const gemNonReason = encodeIrForProtocol('gemini', ir, 'gemini-2.0-flash') as Record<string, unknown>
    expect((gemNonReason.generationConfig as Record<string, unknown> | undefined)?.thinkingConfig).toBeUndefined()
    const gemReason = encodeIrForProtocol('gemini', ir, 'gemini-2.5-pro') as Record<string, unknown>
    expect((gemReason.generationConfig as Record<string, unknown> | undefined)?.thinkingConfig).toBeDefined()
  })
})

describe('[P1-14] Model Fabric proxy pipeline & SSRF precheck under proxy', () => {
  it('routes valid public domains via Electron proxySession despite failing local DNS while blocking IMDS, single-label, and DNS rebinding', async () => {
    const proxyEnvKeys = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']
    const savedEnv = proxyEnvKeys.map((k) => [k, process.env[k]] as const)
    for (const k of proxyEnvKeys) {
      delete process.env[k]
    }
    try {
      const seenUrls: string[] = []
      vi.spyOn(mainHttpClient, 'getMainHttpClient').mockReturnValue({
        proxySession: () => ({
          resolveProxy: async () => 'PROXY 127.0.0.1:7890'
        }),
        fetch: async (url: string) => {
          seenUrls.push(url)
          return new Response('proxied-ok', { status: 200 })
        }
      } as unknown as ReturnType<typeof mainHttpClient.getMainHttpClient>)

      const guardedFetch = createGuardedUpstreamFetch({
        resolveDns: async () => {
          throw new Error('Poisoned local DNS failure')
        }
      })

      const okRes = await guardedFetch({
        url: 'https://api.anthropic.com/v1/messages',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: Buffer.from('{}'),
        signal: new AbortController().signal
      })
      expect(okRes.status).toBe(200)
      expect(await okRes.text()).toBe('proxied-ok')
      expect(seenUrls).toEqual(['https://api.anthropic.com/v1/messages'])

      // Literal cloud metadata IP, forbidden metadata label, and single-label intranet host are blocked under proxy
      await expect(
        guardedFetch({
          url: 'http://169.254.169.254/latest/meta-data/',
          method: 'GET',
          headers: {},
          signal: new AbortController().signal
        })
      ).rejects.toThrow()
      await expect(
        guardedFetch({
          url: 'http://metadata/latest/meta-data/',
          method: 'GET',
          headers: {},
          signal: new AbortController().signal
        })
      ).rejects.toThrow(/Blocked upstream hostname|single-label/i)
      await expect(
        guardedFetch({
          url: 'http://intranet/secret',
          method: 'GET',
          headers: {},
          signal: new AbortController().signal
        })
      ).rejects.toThrow(/single-label/i)

      // DNS rebinding to IMDS or loopback is blocked even when Electron proxy is active (R2-06)
      const rebindProxiedImds = createGuardedUpstreamFetch({
        resolveDns: async () => ['169.254.169.254']
      })
      await expect(
        rebindProxiedImds({
          url: 'https://rebind-imds.example.com/v1/chat/completions',
          method: 'POST',
          headers: {},
          signal: new AbortController().signal
        })
      ).rejects.toThrow()
      const rebindProxiedLoopback = createGuardedUpstreamFetch({
        resolveDns: async () => ['127.0.0.1']
      })
      await expect(
        rebindProxiedLoopback({
          url: 'https://rebind-local.example.com/v1/chat/completions',
          method: 'POST',
          headers: {},
          signal: new AbortController().signal
        })
      ).rejects.toThrow()

      // Direct mode (`proxyFetch: null` or `DIRECT`) still runs strict DNS SSRF guard
      const directFetch = createGuardedUpstreamFetch({
        proxyFetch: null,
        resolveDns: async () => ['169.254.169.254']
      })
      await expect(
        directFetch({
          url: 'https://rebinding.example.com/v1/chat/completions',
          method: 'POST',
          headers: {},
          signal: new AbortController().signal
        })
      ).rejects.toThrow()
    } finally {
      for (const [k, v] of savedEnv) {
        if (v === undefined) {
          delete process.env[k]
        } else {
          process.env[k] = v
        }
      }
    }
  })
})

describe('[P1-15] Multi-key 401/403 failover', () => {
  it('rotates to the next healthy key on 401 and 403 responses', async () => {
    const provider = makeProvider({ failover: { cooldownMs: 60_000, maxAttempts: 3 } })
    const usedHeaders: string[] = []
    const authFailures: string[] = []
    const key1 = ['key', 'dead', '401'].join('-')
    const key2 = ['key', 'forbidden', '403'].join('-')
    const key3 = ['key', 'healthy', '200'].join('-')

    const result = await dispatchWithKeyFailover({
      provider,
      keys: [
        { keyId: 'k1', label: 'k1', secret: key1 },
        { keyId: 'k2', label: 'k2', secret: key2 },
        { keyId: 'k3', label: 'k3', secret: key3 }
      ],
      url: 'https://api.example.com/v1/chat/completions',
      method: 'POST',
      extraHeaders: { 'content-type': 'application/json' },
      body: Buffer.from('{}'),
      signal: new AbortController().signal,
      cooldowns: new KeyCooldownTracker(),
      onAuthFailureKey: (id) => authFailures.push(id),
      fetchUpstream: async (req) => {
        const auth = req.headers.authorization ?? ''
        usedHeaders.push(auth)
        if (auth.includes(key1)) {
          return new Response('invalid key', { status: 401 })
        }
        if (auth.includes(key2)) {
          return new Response('forbidden key', { status: 403 })
        }
        return new Response('{"ok":true}', { status: 200 })
      }
    })

    expect(result.response.status).toBe(200)
    expect(result.usedKeyId).toBe('k3')
    expect(usedHeaders).toHaveLength(3)
    expect(authFailures).toEqual(['k1', 'k2'])
  })

  it('[P1 A-03] falls back to a soft-cooled key (soonest expiry first) when a ready key fails with 401', async () => {
    const now = 1_800_000_000_000
    vi.useFakeTimers()
    vi.setSystemTime(now)
    const provider = makeProvider({ failover: { cooldownMs: 60_000, maxAttempts: 3 } })
    const cooldowns = new KeyCooldownTracker()
    cooldowns.markCooldown(provider.id, 'k1-slow', 45_000, now)
    cooldowns.markCooldown(provider.id, 'k1-soon', 5_000, now)
    const tried: string[] = []
    const kSlow = ['key', 'slow', '429'].join('-')
    const kSoon = ['key', 'soon', '200'].join('-')
    const kBad = ['key', 'ready', '401'].join('-')

    const result = await dispatchWithKeyFailover({
      provider,
      keys: [
        { keyId: 'k1-slow', label: 'slow', secret: kSlow },
        { keyId: 'k1-soon', label: 'soon', secret: kSoon },
        { keyId: 'k2-bad', label: 'bad', secret: kBad }
      ],
      url: 'https://api.example.com/v1/chat/completions',
      method: 'POST',
      extraHeaders: { 'content-type': 'application/json' },
      body: Buffer.from('{}'),
      signal: new AbortController().signal,
      cooldowns,
      fetchUpstream: async (req) => {
        const auth = req.headers.authorization ?? ''
        tried.push(auth)
        if (auth.includes(kBad)) {
          return new Response('unauthorized', { status: 401 })
        }
        return new Response('{"ok":true}', { status: 200 })
      }
    })

    expect(result.response.status).toBe(200)
    expect(result.usedKeyId).toBe('k1-soon')
    expect(result.attempts).toBe(2)
    expect(tried[0]).toContain(kBad)
    expect(tried[1]).toContain(kSoon)
  })
})

describe('[P1-16] Gateway usage finisher records partial streaming usage exactly once on abort/error', () => {
  it('emits non-zero partial usage once on stream abort without recording cache affinity', () => {
    const reports: unknown[] = []
    const affinity = new CacheAffinityCoordinator()
    const ctrl = new AbortController()
    const finisher = createGatewayUsageFinisher({
      routeKind: 'infer',
      providerId: 'openai-main',
      providerBaseUrl: 'https://api.openai.com/v1',
      protocol: 'openai-chat',
      modelId: 'gpt-5',
      usedKeyId: 'k1',
      scopeKey: 'session:s1',
      approxInputTokens: 2000,
      signal: ctrl.signal,
      affinity,
      onUsage: (report) => reports.push(report)
    })

    finisher.onUsageSnapshot({
      inputTokens: 1200,
      outputTokens: 350,
      cacheReadTokens: 400,
      cacheCreationTokens: 0
    })
    ctrl.abort(new Error('client canceled'))
    finisher.flushPartialUsage()
    finisher.flushPartialUsage()
    finisher.finishSuccess({
      inputTokens: 1200,
      outputTokens: 350,
      cacheReadTokens: 400,
      cacheCreationTokens: 0
    })

    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatchObject({
      providerId: 'openai-main',
      modelId: 'gpt-5',
      usage: { inputTokens: 1200, outputTokens: 350, cacheReadTokens: 400 }
    })
    expect(affinity.lookup('session:s1')).toBeNull()
  })
})

describe('[P1-17] Route Group cheapest strategy honors Model Hub pricingOverride & billingKind=local', () => {
  it('prefers targets discounted via Model Hub pricingOverride and treats billingKind=local as $0', () => {
    const expensiveBuiltIn = makeProvider({
      id: 'prov-expensive',
      models: [{ id: 'gpt-4o', pricing: { inputPer1MUsd: 5, outputPer1MUsd: 15 }, enabled: true }]
    })
    const customLan = makeProvider({
      id: 'prov-lan',
      baseUrl: 'https://lan-llm.internal/v1',
      models: [{ id: 'my-custom-model', enabled: true }]
    })
    const overrides: PelagoModelClassificationOverride[] = [
      {
        pattern: 'codex@prov-expensive::gpt-4o',
        matchKind: 'exact',
        pricingOverride: { inputPer1MUsd: 0.2, outputPer1MUsd: 0.4 },
        updatedAt: 1
      },
      {
        pattern: 'pelago-direct@prov-lan::my-custom-model',
        matchKind: 'exact',
        billingKind: 'local',
        updatedAt: 1
      }
    ]

    expect(estimateTargetEffectiveCostPer1M(customLan, 'my-custom-model', false, overrides)).toBe(0)
    expect(
      estimateTargetEffectiveCostPer1M(expensiveBuiltIn, 'gpt-4o', false, overrides)
    ).toBeCloseTo(0.3, 4)

    const group: ModelFabricRouteGroup = {
      id: 'rg-cheap',
      label: 'Cheapest',
      strategy: 'cheapest',
      cacheAffinity: 'off',
      enabled: true,
      targets: [
        { providerId: 'prov-expensive', modelId: 'gpt-4o', enabled: true },
        { providerId: 'prov-lan', modelId: 'my-custom-model', enabled: true }
      ],
      createdAt: 1,
      updatedAt: 1
    }
    const sel = selectRouteGroupCandidates({
      group,
      resolvedProviders: [
        { provider: expensiveBuiltIn, modelId: 'gpt-4o', keys: [{ keyId: 'k1', label: 'k1', secret: 's1' }] },
        { provider: customLan, modelId: 'my-custom-model', keys: [{ keyId: 'k2', label: 'k2', secret: 's2' }] }
      ],
      sticky: null,
      cooldowns: new KeyCooldownTracker(),
      health: new KeyHealthTracker(),
      overrides
    })
    expect(sel.ordered.map((t) => t.provider.id)).toEqual(['prov-lan', 'prov-expensive'])
  })
})
