// High-value invariant tests for Model Fabric v2 headers, SQLite cache affinity, routing & Route Groups.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  resolveDefaultCacheAffinity
} from '../../shared/model-fabric/model-fabric-routing-schemas'
import {
  _resetSecretStoreForTests,
  setSecretStore,
  type SecretStore
} from '../../shared/secure-storage/secret-store'
import {
  PELAGO_SNAPSHOT_SCHEMA_VERSION,
  computePelagoSnapshotDiff,
  parsePelagoCompanySnapshot,
  redactPelagoCompanySnapshot
} from '../../shared/ztc-bots/pelago-company-snapshot-schema'
import { PelagoModelLedgerStore } from '../bots/pelago-model-routing/pelago-model-ledger-store'
import { CacheAffinityCoordinator, buildCacheAffinityScopeKey } from './model-fabric-cache-affinity'
import {
  CACHE_TTL_1H_MS,
  CACHE_TTL_5M_MS,
  computePromptPrefixHash,
  extractAnthropicCacheSignal,
  resolveMeasuredCacheTtlMs
} from './model-fabric-cache-signal'
import { KeyCooldownTracker } from './model-fabric-key-cooldown'
import { KeyHealthTracker } from './model-fabric-key-health'
import {
  ModelFabricLoopbackGateway,
  type ModelFabricUsageRecord
} from './model-fabric-loopback-gateway'
import { createModelFabricProviderStore } from './model-fabric-provider-store'
import { parseGoDurationMs, parseOfficialRateLimitHeaders } from './model-fabric-ratelimit-headers'
import { selectRouteGroupCandidates } from './model-fabric-route-group-selector'
import { computeProviderModelCostUsd } from './model-fabric-usage-costing'

function fakeSecretStore(): SecretStore {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(plain, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8'),
    describeProtectionGap: () => null
  }
}

async function startMockUpstream(
  handler: (req: IncomingMessage, body: string, res: ServerResponse) => void
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.once('end', () => handler(req, Buffer.concat(chunks).toString('utf8'), res))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  const port = addr && typeof addr === 'object' ? addr.port : 0
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
  }
}

describe('Model Fabric v2 rate-limit headers, cache affinity, costing & routing', () => {
  let dir: string
  const closers: (() => Promise<void>)[] = []

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pelago-mf-route-'))
    setSecretStore(fakeSecretStore())
  })

  afterEach(async () => {
    await Promise.all(closers.splice(0).map((fn) => fn()))
    _resetSecretStoreForTests()
    await rm(dir, { recursive: true, force: true })
  })

  it('parses official Go duration, ISO, epoch & unified rate-limit headers safely and sets preemptive cooldown', () => {
    const now = 1_700_000_000_000
    expect(parseGoDurationMs('1h2m3.5s')).toBe(3_723_500)
    expect(parseGoDurationMs('250ms')).toBe(250)
    expect(parseGoDurationMs(`${'1'.repeat(200)}s`)).toBeNull()
    expect(parseGoDurationMs('invalid')).toBeNull()

    const oaiHeaders = new Headers({
      'x-ratelimit-limit-requests': '100',
      'x-ratelimit-remaining-requests': '0',
      'x-ratelimit-reset-requests': '12s',
      'x-ratelimit-limit-tokens': '50000',
      'x-ratelimit-remaining-tokens': '25000',
      'x-ratelimit-reset-tokens': '500ms'
    })
    const oaiSnap = parseOfficialRateLimitHeaders(oaiHeaders, now)
    expect(oaiSnap?.reqRemaining).toBe(0)
    expect(oaiSnap?.preemptiveCooldownMs).toBe(12_000)

    const anthHeaders = new Headers({
      'anthropic-ratelimit-unified-status': 'rejected',
      'anthropic-ratelimit-unified-5h-utilization': '0.98',
      'anthropic-ratelimit-unified-reset': new Date(now + 45_000).toISOString(),
      'retry-after-ms': '30000'
    })
    const anthSnap = parseOfficialRateLimitHeaders(anthHeaders, now)
    expect(anthSnap?.unifiedRejected).toBe(true)
    expect(anthSnap?.unifiedUtilization).toBe(0.98)
    expect(anthSnap?.preemptiveCooldownMs).toBe(30_000)

    // Paired token buckets: exhausted input-tokens reset (55s) is NOT truncated by healthy tokens reset (5s)
    const pairedSnap = parseOfficialRateLimitHeaders(
      new Headers({
        'anthropic-ratelimit-tokens-limit': '100000',
        'anthropic-ratelimit-tokens-remaining': '90000',
        'anthropic-ratelimit-tokens-reset': '5s',
        'anthropic-ratelimit-input-tokens-limit': '40000',
        'anthropic-ratelimit-input-tokens-remaining': '0',
        'anthropic-ratelimit-input-tokens-reset': '55s',
        'anthropic-ratelimit-unified-5h-utilization': '0.1',
        'anthropic-ratelimit-unified-5h-reset': '30s',
        'anthropic-ratelimit-unified-7d-utilization': '0.95',
        'anthropic-ratelimit-unified-7d-reset': '3600s'
      }),
      now
    )
    expect(pairedSnap?.tokLimit).toBe(40_000)
    expect(pairedSnap?.tokRemaining).toBe(0)
    expect(pairedSnap?.preemptiveCooldownMs).toBe(55_000)
    expect(pairedSnap?.unifiedResetAt).toBe(now + 3_600_000)
  })

  it('resolves 5m/1h/DeepSeek/implicit cache TTLs, bills Anthropic 1h cache writes at 2.0x, and persists affinity in SQLite', () => {
    expect(resolveDefaultCacheAffinity('order')).toBe('off')
    expect(resolveDefaultCacheAffinity('rotate')).toBe('session')
    expect(resolveDefaultCacheAffinity('smart')).toBe('session')
    expect(resolveDefaultCacheAffinity('pace')).toBe('session')
    expect(resolveDefaultCacheAffinity('cheapest')).toBe('session')

    const sig = extractAnthropicCacheSignal({
      cache_creation_input_tokens: 1000,
      cache_creation: { ephemeral_5m_input_tokens: 400, ephemeral_1h_input_tokens: 600 }
    })
    expect(sig).toEqual({ ephemeral5mTokens: 400, ephemeral1hTokens: 600 })
    expect(
      resolveMeasuredCacheTtlMs({
        protocol: 'anthropic-messages',
        baseUrl: 'https://api.anthropic.com',
        usage: {
          inputTokens: 100,
          outputTokens: 10,
          cacheReadTokens: 0,
          cacheCreationTokens: 1000
        },
        cacheSignal: sig,
        approxInputTokens: 200
      })
    ).toBe(CACHE_TTL_1H_MS)
    expect(
      resolveMeasuredCacheTtlMs({
        protocol: 'openai-chat',
        baseUrl: 'https://api.deepseek.com/v1',
        approxInputTokens: 1500
      })
    ).toBe(CACHE_TTL_1H_MS)
    expect(
      resolveMeasuredCacheTtlMs({
        protocol: 'openai-responses',
        baseUrl: 'https://api.openai.com/v1',
        approxInputTokens: 1500
      })
    ).toBe(CACHE_TTL_5M_MS)
    expect(
      resolveMeasuredCacheTtlMs({
        protocol: 'openai-responses',
        baseUrl: 'https://api.openai.com/v1',
        approxInputTokens: 128
      })
    ).toBeNull()

    // Anthropic pricing: $10/1M input => 400k 5m @ $12.50/1M ($5) + 600k 1h @ $20/1M ($12) = $17
    const cost = computeProviderModelCostUsd(
      { id: 'claude-sonnet-4', pricing: { inputPer1MUsd: 10, outputPer1MUsd: 30 } },
      'anthropic-messages',
      { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 1_000_000 },
      { ephemeral5mTokens: 400_000, ephemeral1hTokens: 600_000 }
    )
    expect(cost).toBe(17)

    // Privacy-safe 24-hex SHA-256 prefix hash (zero prompt text)
    const hash = computePromptPrefixHash(
      { system: 'secret prompt text', messages: [{ role: 'user', content: 'hello' }] },
      'anthropic-messages'
    )
    expect(hash).toMatch(/^[a-f0-9]{24}$/)

    // SQLite WAL round-trip across coordinator restart
    const dbPath = join(dir, 'ledger.sqlite')
    const ledger = PelagoModelLedgerStore.open(dbPath)
    closers.push(async () => ledger.close())
    const now = 1_700_000_000_000
    const scopeKey = buildCacheAffinityScopeKey({
      mode: 'session',
      scopeId: 'anth',
      sessionId: 'sess-1',
      prefixHash: null
    })
    const c1 = new CacheAffinityCoordinator(ledger.getCacheAffinityStore(), {
      flushIntervalMs: 15_000
    })
    c1.record(
      {
        scopeKey,
        providerId: 'anth',
        modelId: 'claude-sonnet-4',
        keyId: 'k1',
        ttlMs: CACHE_TTL_5M_MS
      },
      now
    )
    c1.flush(now)

    const c2 = new CacheAffinityCoordinator(ledger.getCacheAffinityStore())
    expect(c2.lookup(scopeKey, now + 60_000)?.keyId).toBe('k1')
    c2.invalidateKey('anth', 'k1')
    expect(c2.lookup(scopeKey, now + 60_000)).toBeNull()
  })

  it('orders Rotate (sticky preserves cursor), Smart, Pace (<=5s wait), and Cheapest (local $0, unpriced last)', () => {
    const health = new KeyHealthTracker()
    const keys = [{ id: 'k1' }, { id: 'k2' }, { id: 'k3' }]
    const now = 1_700_000_000_000

    const r1 = health.orderCandidates({
      scopeId: 'p1',
      strategy: 'rotate',
      items: keys,
      idOf: (k) => ({ providerId: 'p1', keyId: k.id }),
      stickyIndex: -1,
      now
    })
    expect(r1.ordered[0]?.id).toBe('k1')
    // Sticky hit on k1 MUST NOT advance rotation cursor (next non-sticky still gets k2!)
    const rSticky = health.orderCandidates({
      scopeId: 'p1',
      strategy: 'rotate',
      items: keys,
      idOf: (k) => ({ providerId: 'p1', keyId: k.id }),
      stickyIndex: 0,
      now
    })
    expect(rSticky.ordered[0]?.id).toBe('k1')
    const r2 = health.orderCandidates({
      scopeId: 'p1',
      strategy: 'rotate',
      items: keys,
      idOf: (k) => ({ providerId: 'p1', keyId: k.id }),
      stickyIndex: -1,
      now
    })
    expect(r2.ordered[0]?.id).toBe('k2')

    // Pace returns bounded wait <= 5000ms when all keys < 5% headroom
    health.recordRateLimit('p-pace', 'a', {
      reqLimit: 100,
      reqRemaining: 2,
      reqResetAt: now + 3_200,
      observedAt: now
    })
    health.recordRateLimit('p-pace', 'b', {
      reqLimit: 100,
      reqRemaining: 1,
      reqResetAt: now + 8_000,
      observedAt: now
    })
    const paced = health.orderCandidates({
      scopeId: 'p-pace',
      strategy: 'pace',
      items: [{ id: 'a' }, { id: 'b' }],
      idOf: (k) => ({ providerId: 'p-pace', keyId: k.id }),
      stickyIndex: -1,
      now
    })
    expect(paced.paceWaitMs).toBe(3_200)

    // Cheapest: local ($0) < warm/cheap priced < expensive priced < unpriced cloud
    const mkProv = (
      id: string,
      baseUrl: string,
      price?: { inputPer1MUsd: number; outputPer1MUsd: number }
    ) => ({
      id,
      label: id,
      presetId: id === 'local' ? ('ollama' as const) : ('custom' as const),
      protocol: 'openai-chat' as const,
      baseUrl,
      authHeaderMode: id === 'local' ? ('none' as const) : ('bearer' as const),
      enabled: true,
      keys: [],
      models: [{ id: 'm', ...(price ? { pricing: price } : {}) }],
      failover: { cooldownMs: 60_000, maxAttempts: 2 },
      createdAt: 0,
      updatedAt: 0
    })
    const cooldowns = new KeyCooldownTracker()
    const cheapSel = selectRouteGroupCandidates({
      group: {
        id: 'auto',
        label: 'Auto',
        strategy: 'cheapest',
        targets: [
          { providerId: 'unpriced', modelId: 'm' },
          { providerId: 'expensive', modelId: 'm' },
          { providerId: 'cheap', modelId: 'm' },
          { providerId: 'local', modelId: 'm' }
        ],
        enabled: true,
        createdAt: 0,
        updatedAt: 0
      },
      resolvedProviders: [
        {
          provider: mkProv('unpriced', 'https://u.example.com/v1'),
          modelId: 'm',
          keys: [{ keyId: 'k', label: 'k', secret: 's' }]
        },
        {
          provider: mkProv('expensive', 'https://e.example.com/v1', {
            inputPer1MUsd: 10,
            outputPer1MUsd: 20
          }),
          modelId: 'm',
          keys: [{ keyId: 'k', label: 'k', secret: 's' }]
        },
        {
          provider: mkProv('cheap', 'https://c.example.com/v1', {
            inputPer1MUsd: 1,
            outputPer1MUsd: 2
          }),
          modelId: 'm',
          keys: [{ keyId: 'k', label: 'k', secret: 's' }]
        },
        { provider: mkProv('local', 'http://127.0.0.1:11434/v1'), modelId: 'm', keys: [] }
      ],
      sticky: null,
      cooldowns,
      health,
      now
    })
    expect(cheapSel.ordered.map((t) => t.provider.id)).toEqual([
      'local',
      'cheap',
      'expensive',
      'unpriced'
    ])
  })

  it('executes cross-provider Route Group pre-first-byte failover, rejects reserved pelago-group provider, and round-trips snapshots', async () => {
    const up1 = await startMockUpstream((_req, _body, res) => {
      res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '10' })
      res.end(JSON.stringify({ error: { message: 'rate limited' } }))
    })
    const up2 = await startMockUpstream((_req, _body, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          id: 'msg_fb',
          model: 'claude-sonnet-4',
          content: [{ type: 'text', text: 'from backup' }],
          stop_reason: 'end_turn',
          usage: {
            input_tokens: 100,
            output_tokens: 20,
            cache_creation_input_tokens: 500,
            cache_creation: { ephemeral_1h_input_tokens: 500 }
          }
        })
      )
    })
    closers.push(up1.close, up2.close)

    const store = createModelFabricProviderStore({ dataDir: dir })
    await expect(
      store.upsertProvider({
        id: PELAGO_ROUTE_GROUP_PROVIDER_ID,
        label: 'Bad',
        presetId: 'custom',
        protocol: 'openai-chat',
        baseUrl: 'https://api.example.com/v1',
        enabled: true
      })
    ).rejects.toThrow(/reserved/i)

    await store.upsertProvider({
      id: 'p-primary',
      label: 'Primary',
      presetId: 'openai',
      protocol: 'openai-chat',
      baseUrl: up1.url,
      authHeaderMode: 'bearer',
      keyStrategy: 'rotate',
      cacheAffinity: 'session',
      enabled: true,
      models: [{ id: 'gpt-4o-mini', pricing: { inputPer1MUsd: 0.15, outputPer1MUsd: 0.6 } }]
    })
    await store.addProviderKey('p-primary', { label: 'k1', secret: 'sk-prim-12345' })
    // Partial upsert preserves keyStrategy & cacheAffinity
    const updated = await store.upsertProvider({
      id: 'p-primary',
      label: 'Primary Renamed',
      presetId: 'openai',
      protocol: 'openai-chat',
      baseUrl: up1.url
    })
    expect(updated.keyStrategy).toBe('rotate')
    expect(updated.cacheAffinity).toBe('session')

    await store.upsertProvider({
      id: 'p-backup',
      label: 'Backup',
      presetId: 'anthropic',
      protocol: 'anthropic-messages',
      baseUrl: up2.url,
      authHeaderMode: 'x-api-key',
      enabled: true,
      models: [{ id: 'claude-sonnet-4', pricing: { inputPer1MUsd: 3, outputPer1MUsd: 15 } }]
    })
    await store.addProviderKey('p-backup', { label: 'k2', secret: 'sk-ant-back-12345' })
    await store.upsertRouteGroup({
      id: 'fast-pool',
      label: 'Fast Pool',
      strategy: 'order',
      targets: [
        { providerId: 'p-primary', modelId: 'gpt-4o-mini' },
        { providerId: 'p-backup', modelId: 'claude-sonnet-4' }
      ]
    })

    const usageLog: ModelFabricUsageRecord[] = []
    const gw = new ModelFabricLoopbackGateway(store, {
      onUsage: (rec) => {
        usageLog.push(rec)
      }
    })
    closers.push(async () => gw.close())
    const grant = await gw.grantSession({
      sessionId: 'sess-rg',
      agent: 'claude',
      providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID,
      modelId: 'fast-pool'
    })
    const res = await fetch(`${grant.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': grant.token, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'fast-pool', messages: [{ role: 'user', content: 'hi' }] })
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.content[0].text).toBe('from backup')
    expect(usageLog[0]?.providerId).toBe('p-backup')
    expect(usageLog[0]?.cacheSignal).toEqual({ ephemeral5mTokens: 0, ephemeral1hTokens: 500 })

    // Snapshot zero-key round-trip with keyStrategy, cacheAffinity & modelFabricRouteGroups
    const parsed = parsePelagoCompanySnapshot(
      JSON.stringify({
        schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
        exportedAt: 1,
        modelFabricProviders: [
          {
            id: 'p-primary',
            label: 'Primary',
            presetId: 'openai',
            protocol: 'openai-chat',
            baseUrl: 'https://api.openai.com/v1',
            authHeaderMode: 'bearer',
            enabled: true,
            requiresApiKey: true,
            models: [{ id: 'gpt-4o-mini' }],
            failover: { cooldownMs: 60_000, maxAttempts: 3 },
            keyStrategy: 'smart',
            cacheAffinity: 'prefix'
          }
        ],
        modelFabricRouteGroups: [
          {
            id: 'fast-pool',
            label: 'Fast Pool',
            strategy: 'cheapest',
            targets: [{ providerId: 'p-primary', modelId: 'gpt-4o-mini' }],
            enabled: true
          }
        ]
      })
    )
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      const redacted = redactPelagoCompanySnapshot(parsed.snapshot)
      expect(redacted.modelFabricRouteGroups?.[0]?.strategy).toBe('cheapest')
      const diff = computePelagoSnapshotDiff(
        redacted,
        {
          departmentIds: new Set(),
          departmentNamesLower: new Set(),
          ruleIds: new Set(),
          ruleNamesLower: new Set(),
          hasCustomSoul: false,
          hasMemoryFacts: false,
          hasCompanyPolicy: false,
          supportsModelFabric: true,
          liveProviderIds: new Set(),
          liveRouteGroupIds: new Set()
        },
        'merge'
      )
      expect(diff.modelFabricRouteGroupsToAdd).toBe(1)
    }
  })
})
