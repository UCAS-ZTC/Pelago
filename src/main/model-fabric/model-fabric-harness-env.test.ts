import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { botOnSetup } from '../../shared/bots/bot-agent-setup'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { formatModelRegistryKey } from '../../shared/ztc-bots/pelago-model-registry-defaults'
import {
  PELAGO_SNAPSHOT_SCHEMA_VERSION,
  computePelagoSnapshotDiff,
  parsePelagoCompanySnapshot,
  redactPelagoCompanySnapshot
} from '../../shared/ztc-bots/pelago-company-snapshot-schema'
import { computeUsageEventCost } from '../bots/pelago-model-routing/pelago-model-budget'
import { markTrackedModelSubrunSession } from '../bots/pelago-model-routing/pelago-model-usage-recorder'
import { resolveProviderChildEnv } from '../provider-process/provider-process-launch'
import { applyModelFabricEnvOverlay, buildHarnessModelFabricEnv } from './model-fabric-harness-env'
import { createModelFabricProviderStore } from './model-fabric-provider-store'
import { runOwnerProviderProbe } from './model-fabric-provider-probe-rpc'
import {
  ModelFabricRuntimeService,
  isBotRecordEligibleForModelFabric
} from './model-fabric-runtime-service'

describe('model-fabric harness env isolation, eligibility & compatibility', () => {
  const noop = () => {}

  it('builds isolated per-child loopback env with NO_PROXY bypass and win32 case-folded stripping', () => {
    const claude = buildHarnessModelFabricEnv({
      agent: 'claude',
      upstreamProtocol: 'openai-chat',
      gatewayBaseUrl: 'http://127.0.0.1:45678',
      token: 'pmf_tok_1',
      onRejected: noop
    })
    const mergedClaude = applyModelFabricEnvOverlay(
      {
        anthropic_auth_token: 'old_oauth',
        claude_code_oauth_token: 'old_cc',
        aws_bearer_token_bedrock: 'old_aws',
        no_proxy: 'corp.internal',
        PATH: '/usr/bin'
      },
      ['ANTHROPIC_API_KEY'],
      claude,
      'win32'
    )
    expect(mergedClaude.env.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:45678')
    expect(mergedClaude.env.ANTHROPIC_API_KEY).toBe('pmf_tok_1')
    expect(mergedClaude.env.anthropic_auth_token).toBeUndefined()
    expect(mergedClaude.env.claude_code_oauth_token).toBeUndefined()
    expect(mergedClaude.env.aws_bearer_token_bedrock).toBeUndefined()
    expect(mergedClaude.env.NO_PROXY).toContain('127.0.0.1')
    expect(mergedClaude.env.NO_PROXY).toContain('corp.internal')
    expect(mergedClaude.inheritedEnvToDelete).not.toContain('ANTHROPIC_API_KEY')
    expect(mergedClaude.inheritedEnvToDelete).toContain('CLAUDE_CODE_OAUTH_TOKEN')

    const spawned = resolveProviderChildEnv(
      { env: mergedClaude.env, envToDelete: mergedClaude.inheritedEnvToDelete },
      { anthropic_api_key: 'stale_host', claude_code_oauth_token: 'stale_oauth', KEEP: '1' },
      'win32'
    )
    expect(spawned.ANTHROPIC_API_KEY).toBe('pmf_tok_1')
    expect(spawned.anthropic_api_key).toBeUndefined()
    expect(spawned.claude_code_oauth_token).toBeUndefined()
    expect(spawned.KEEP).toBe('1')

    const agy = buildHarnessModelFabricEnv({
      agent: 'antigravity',
      upstreamProtocol: 'gemini',
      gatewayBaseUrl: 'http://127.0.0.1:45678',
      token: 'pmf_tok_2',
      onRejected: noop
    })
    const mergedAgy = applyModelFabricEnvOverlay(
      { google_cloud_project: 'p', agy_account: 'acct' },
      ['gemini_api_key', 'google_gemini_base_url'],
      agy,
      'win32'
    )
    expect(mergedAgy.env.google_cloud_project).toBeUndefined()
    expect(mergedAgy.env.agy_account).toBeUndefined()
    expect(mergedAgy.inheritedEnvToDelete).toContain('GOOGLE_API_KEY')
    expect(mergedAgy.inheritedEnvToDelete).toContain('AGY_ADC_AUTH')
    expect(mergedAgy.env.GEMINI_API_KEY).toBe('pmf_tok_2')
  })

  it('rejects native-only CLIs (incl. unverified pi/dsh) and allows full 4x4 managed cross-protocol bridges', () => {
    for (const agent of ['cursor', 'copilot', 'pi', 'opencode', 'dsh'] as const) {
      expect(() =>
        buildHarnessModelFabricEnv({
          agent,
          upstreamProtocol: 'openai-chat',
          gatewayBaseUrl: 'http://127.0.0.1:1',
          token: 't',
          onRejected: noop
        })
      ).toThrow(/native-only/i)
    }

    for (const [agent, upstreamProtocol] of [
      ['codex', 'anthropic-messages'],
      ['codex', 'gemini'],
      ['claude', 'openai-responses'],
      ['claude', 'gemini'],
      ['antigravity', 'openai-responses'],
      ['antigravity', 'anthropic-messages']
    ] as const) {
      const built = buildHarnessModelFabricEnv({
        agent,
        upstreamProtocol,
        gatewayBaseUrl: 'http://127.0.0.1:1',
        token: 't',
        onRejected: noop
      })
      expect(built.env.PELAGO_MODEL_FABRIC_MANAGED).toBe('1')
    }
  })

  it('skips Model Fabric inheritance for subruns, failover cross-agent records, and explicit model overrides', () => {
    const bot = {
      id: 'b1',
      agent: 'claude',
      modelFabric: { providerId: 'ds', modelId: 'deepseek-chat' }
    } as Bot
    expect(
      isBotRecordEligibleForModelFabric(bot, { sessionId: 's-home', provider: 'claude' })
    ).toBe(true)
    expect(
      isBotRecordEligibleForModelFabric(bot, { sessionId: 's-failover', provider: 'codex' })
    ).toBe(false)
    expect(
      isBotRecordEligibleForModelFabric(bot, {
        sessionId: 's-override',
        provider: 'claude',
        options: { model: 'claude-haiku-4-5' }
      })
    ).toBe(false)
    markTrackedModelSubrunSession('s-subrun')
    expect(
      isBotRecordEligibleForModelFabric(bot, { sessionId: 's-subrun', provider: 'claude' })
    ).toBe(false)
    const stripped = botOnSetup(bot, { agent: 'claude', launch: { model: 'claude-haiku-4-5' } })
    expect(stripped.modelFabric).toBeUndefined()
  })

  it('refuses probing a modified URL with saved vault keys and preserves keys on metadata upsert', async () => {
    setSecretStore({
      isEncryptionAvailable: () => true,
      encryptString: (text: string) => Buffer.from(text, 'utf8'),
      decryptString: (buf: Buffer) => buf.toString('utf8'),
      describeProtectionGap: () => null
    })
    const dir = mkdtempSync(join(tmpdir(), 'pmf-probe-sec-'))
    try {
      const store = createModelFabricProviderStore({ dataDir: dir })
      await store.upsertProvider({
        id: 'ds',
        label: 'DeepSeek',
        presetId: 'deepseek',
        protocol: 'openai-chat',
        baseUrl: 'https://api.deepseek.com/v1',
        authHeaderMode: 'bearer',
        enabled: true
      })
      await store.addProviderKey('ds', { label: 'Primary', secret: 'sk-secret-vault-12345' })
      await store.upsertProvider({
        id: 'ds',
        label: 'DeepSeek Renamed',
        presetId: 'deepseek',
        protocol: 'openai-chat',
        baseUrl: 'https://api.deepseek.com/v1',
        authHeaderMode: 'bearer',
        enabled: true
      })
      expect((await store.resolveActiveKeySecrets('ds')).map((k) => k.secret)).toEqual([
        'sk-secret-vault-12345'
      ])
      const svc = new ModelFabricRuntimeService(store)
      await expect(
        runOwnerProviderProbe(
          svc,
          { providerId: 'ds', baseUrl: 'https://attacker.example.com/v1' },
          (msg) => {
            throw new Error(msg)
          }
        )
      ).rejects.toThrow(/explicit API key/i)
      svc.close()
    } finally {
      _resetSecretStoreForTests()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('never drains subscription quota for BYOK usage and includes cacheCreationTokens in costing', () => {
    const cost = computeUsageEventCost({
      agent: 'claude',
      model: 'local/deepseek-chat',
      overrideLookupModel: 'deepseek-chat',
      billingKindOverride: 'api',
      isModelFabric: true,
      overrides: [
        {
          pattern: formatModelRegistryKey('claude', 'deepseek-chat'),
          matchKind: 'exact',
          tier: 'economy',
          pricingOverride: { inputPer1MUsd: 1, outputPer1MUsd: 2, cacheReadPer1MUsd: 0.1 },
          updatedAt: 1
        }
      ],
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      cacheReadTokens: 1_000_000,
      cacheCreationTokens: 1_000_000,
      cacheCreationMultiplier: 1.25,
      tokensEstimated: false
    })
    expect(cost.billingKind).toBe('api')
    expect(cost.costUsd).toBe(3.35)
  })
})

describe('pelago company snapshot zero-key Model Fabric contract', () => {
  const validProvider = {
    id: 'deepseek-main',
    label: 'DeepSeek',
    presetId: 'deepseek' as const,
    protocol: 'openai-chat' as const,
    baseUrl: 'https://gw.example.com/home/openai/v1',
    authHeaderMode: 'bearer' as const,
    enabled: true,
    requiresApiKey: true,
    models: [{ id: 'deepseek-chat', tier: 'economy' as const }],
    failover: { cooldownMs: 60_000, maxAttempts: 3 }
  }

  it('rejects secret keys, duplicate models, requiresApiKey mismatch, unsafe URLs & redacts safely', () => {
    for (const forbidden of [
      'keys',
      'apiKey',
      'secret',
      'token',
      'maskedTail',
      'learnedAuthHeader'
    ]) {
      const bad = {
        schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
        exportedAt: 1,
        modelFabricProviders: [{ ...validProvider, [forbidden]: 'sk-leak' }]
      }
      expect(parsePelagoCompanySnapshot(JSON.stringify(bad)).ok).toBe(false)
    }
    expect(
      parsePelagoCompanySnapshot(
        JSON.stringify({
          schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
          exportedAt: 1,
          modelFabricProviders: [{ ...validProvider, models: [{ id: 'gpt-4o' }, { id: 'GPT-4O' }] }]
        })
      ).ok
    ).toBe(false)
    expect(
      parsePelagoCompanySnapshot(
        JSON.stringify({
          schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
          exportedAt: 1,
          modelFabricProviders: [{ ...validProvider, authHeaderMode: 'none', requiresApiKey: true }]
        })
      ).ok
    ).toBe(false)
    expect(
      parsePelagoCompanySnapshot(
        JSON.stringify({
          schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
          exportedAt: 1,
          modelFabricProviders: [
            { ...validProvider, baseUrl: 'https://user:pass@api.example.com/v1' }
          ]
        })
      ).ok
    ).toBe(false)

    const parsed = parsePelagoCompanySnapshot(
      JSON.stringify({
        schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
        exportedAt: 1,
        modelFabricProviders: [
          validProvider,
          {
            ...validProvider,
            id: 'magpie-local',
            presetId: 'magpie-local',
            baseUrl: 'http://127.0.0.1:3425',
            authHeaderMode: 'none',
            requiresApiKey: false
          },
          { ...validProvider, id: 'disabled-prov', enabled: false }
        ]
      })
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) {
      return
    }
    // Redaction must not corrupt valid `/home/` inside canonical HTTP `baseUrl`.
    const redacted = redactPelagoCompanySnapshot(parsed.snapshot)
    expect(redacted.modelFabricProviders?.[0]?.baseUrl).toBe(
      'https://gw.example.com/home/openai/v1'
    )

    const baseLive = {
      departmentIds: new Set<string>(),
      departmentNamesLower: new Set<string>(),
      ruleIds: new Set<string>(),
      ruleNamesLower: new Set<string>(),
      hasCustomSoul: false,
      hasMemoryFacts: false,
      hasCompanyPolicy: false
    }
    const diffFresh = computePelagoSnapshotDiff(
      parsed.snapshot,
      {
        ...baseLive,
        supportsModelFabric: true,
        liveProviderIds: new Set(),
        liveProviderIdsWithKeys: new Set()
      },
      'merge'
    )
    expect(diffFresh.modelFabricProvidersToAdd).toBe(3)
    expect(diffFresh.modelFabricProvidersMissingKeys).toBe(1)
    expect(diffFresh.modelFabricUnsupported).toBe(false)

    const diffLegacy = computePelagoSnapshotDiff(
      parsed.snapshot,
      { ...baseLive, supportsModelFabric: false },
      'merge'
    )
    expect(diffLegacy.modelFabricUnsupported).toBe(true)
    expect(diffLegacy.modelFabricProvidersToAdd).toBe(0)
    expect(diffLegacy.modelFabricProvidersMissingKeys).toBe(0)
  })
})
