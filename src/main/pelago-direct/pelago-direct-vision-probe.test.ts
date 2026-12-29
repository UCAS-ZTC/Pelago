// Unit tests for vision probe PNG generation, verdict rules, deduplication, persistence, and transport safety.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  ModelFabricModelEntry,
  ModelFabricProvider,
  ModelFabricRouteGroup
} from '../../shared/model-fabric/model-fabric-schemas'
import {
  _resetSecretStoreForTests,
  setSecretStore,
  type SecretStore
} from '../../shared/secure-storage/secret-store'
import * as usageRecorder from '../bots/pelago-model-routing/pelago-model-usage-recorder'
import type { ModelFabricIrRequest } from '../model-fabric/model-fabric-ir-types'
import {
  ModelFabricInProcessError,
  type ModelFabricInProcessRequestMeta
} from '../model-fabric/model-fabric-inprocess-dispatch'
import type { UpstreamFetchFn } from '../model-fabric/model-fabric-pinned-fetch'
import { createModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import { persistModelFabricUsageRecord } from '../model-fabric/model-fabric-usage-costing'
import { detectImageMagicMime } from './pelago-direct-attachments'
import { resolveDirectModelImageInput } from './pelago-direct-image-input'
import { resolveDirectModelSupportsVision } from './pelago-direct-vision-gate'
import {
  generateSolidColorPngBuffer,
  VISION_PROBE_COLORS,
  VISION_PROBE_PROMPT
} from './pelago-direct-vision-png'
import {
  clearVisionProbeStateForTests,
  evaluateVisionProbeReply,
  probeModelVision,
  VISION_PROBE_ROUTING_SOURCE,
  VISION_PROBE_TASK_KIND
} from './pelago-direct-vision-probe'

const tempDirs: string[] = []

function makeFakeSecretStore(): SecretStore {
  const prefix = Buffer.from('VP:')
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.concat([prefix, Buffer.from(plain, 'utf8')]),
    decryptString: (cipher) => cipher.subarray(prefix.length).toString('utf8'),
    describeProtectionGap: () => null
  }
}

function makeProvider(
  id: string,
  models: ModelFabricModelEntry[],
  updatedAt = 1_000
): ModelFabricProvider {
  return {
    id,
    label: id,
    presetId: 'openai',
    protocol: 'openai-chat',
    baseUrl: 'https://api.example.com/v1',
    authHeaderMode: 'bearer',
    enabled: true,
    keys: [
      { keyId: 'k1', label: 'Primary', maskedTail: '...1234', enabled: true, order: 0, addedAt: 1 }
    ],
    models,
    failover: { cooldownMs: 60_000, maxAttempts: 2 },
    createdAt: 1,
    updatedAt
  }
}

function makeTextResult(text: string, providerId = 'ztc-fuse', modelId = 'group/gm') {
  return {
    providerId,
    modelId,
    protocol: 'openai-chat' as const,
    text,
    response: {
      id: 'resp-1',
      model: modelId,
      parts: [{ kind: 'text' as const, text }],
      stopReason: 'end_turn' as const,
      usage: { inputTokens: 20, outputTokens: 2, cacheReadTokens: 0, cacheCreationTokens: 0 }
    },
    usage: { inputTokens: 20, outputTokens: 2, cacheReadTokens: 0, cacheCreationTokens: 0 }
  }
}

function makeMemoryStore(
  initialProviders: ModelFabricProvider[],
  initialGroups: ModelFabricRouteGroup[] = []
) {
  let providers = structuredClone(initialProviders)
  const routeGroups = structuredClone(initialGroups)
  return {
    filePath: '/tmp/fake-providers.json',
    listProviders: vi.fn(async () => ({
      providers: structuredClone(providers),
      routeGroups: structuredClone(routeGroups),
      recoveredFromBackup: false
    })),
    replaceProviderModels: vi.fn(async (providerId: string, nextModels: readonly ModelFabricModelEntry[]) => {
      const idx = providers.findIndex((p) => p.id === providerId)
      if (idx === -1) {
        throw new Error('missing provider')
      }
      providers[idx] = { ...providers[idx]!, models: structuredClone([...nextModels]) }
      return structuredClone(providers[idx]!)
    }),
    setProviderUpdatedAt(providerId: string, updatedAt: number) {
      providers = providers.map((p) => (p.id === providerId ? { ...p, updatedAt } : p))
    },
    getProvidersSnapshot: () => providers
  }
}

afterEach(async () => {
  clearVisionProbeStateForTests()
  _resetSecretStoreForTests()
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
})

describe('Pelago Direct solid-color PNG generator and reply evaluation', () => {
  it('generates valid 64x64 RGB PNGs for red, green, and blue without external dependencies', () => {
    const buffers = VISION_PROBE_COLORS.map((color) => generateSolidColorPngBuffer(color))
    for (const buf of buffers) {
      expect(detectImageMagicMime(buf)).toBe('image/png')
      expect(buf.readUInt32BE(16)).toBe(64)
      expect(buf.readUInt32BE(20)).toBe(64)
      expect(buf[24]).toBe(8)
      expect(buf[25]).toBe(2)
      expect(buf.subarray(-8, -4).toString('ascii')).toBe('IEND')
    }
    expect(buffers[0]!.equals(buffers[1]!)).toBe(false)
    expect(buffers[1]!.equals(buffers[2]!)).toBe(false)
    expect(buffers[0]!.equals(buffers[2]!)).toBe(false)
  })

  it('matches only replies mentioning solely the expected color word', () => {
    expect(evaluateVisionProbeReply('red', 'red')).toBe('correct')
    expect(evaluateVisionProbeReply('The image is solid Red.', 'red')).toBe('correct')
    expect(evaluateVisionProbeReply('green', 'red')).toBe('wrong_or_ambiguous')
    expect(evaluateVisionProbeReply('red or green', 'red')).toBe('wrong_or_ambiguous')
    expect(evaluateVisionProbeReply('I cannot see images.', 'blue')).toBe('wrong_or_ambiguous')
    // A thinking model that spent its limit answers nothing: that must never be kept as "cannot see".
    expect(evaluateVisionProbeReply('', 'green')).toBe('inconclusive')
    expect(evaluateVisionProbeReply(' \n', 'green')).toBe('inconclusive')
  })
})

describe('Pelago Direct vision probe judgment branches & concurrency', () => {
  it('marks supported on single exact color match and tags internal probe metadata', async () => {
    const store = makeMemoryStore([makeProvider('ztc-fuse', [{ id: 'group/gm', enabled: true }])])
    const calls: { meta: ModelFabricInProcessRequestMeta; ir: ModelFabricIrRequest }[] = []
    const completeIrText = vi.fn(async (meta: ModelFabricInProcessRequestMeta, ir: ModelFabricIrRequest) => {
      calls.push({ meta, ir })
      return makeTextResult('Red.')
    })

    const verdict = await probeModelVision({
      providerId: 'ztc-fuse',
      modelId: 'group/gm',
      botId: 'bot-1',
      completeIrText,
      store: store as never,
      colors: ['red', 'green', 'blue']
    })

    expect(verdict).toBe('supported')
    expect(completeIrText).toHaveBeenCalledTimes(1)
    expect(calls[0]!.meta.routingSource).toBe(VISION_PROBE_ROUTING_SOURCE)
    expect(calls[0]!.meta.taskKind).toBe(VISION_PROBE_TASK_KIND)
    expect(calls[0]!.meta.sessionId).toMatch(/^pd-vision-probe:/)
    expect(calls[0]!.meta.botId).toBe('bot-1')
    expect(calls[0]!.ir.maxTokens).toBe(1_024)
    expect(calls[0]!.ir.stream).toBe(false)
    expect(calls[0]!.ir.messages[0]!.parts).toEqual([
      { kind: 'text', text: VISION_PROBE_PROMPT },
      { kind: 'image', mediaType: 'image/png', data: expect.any(String) }
    ])
    expect(store.getProvidersSnapshot()[0]!.models[0]!.supportsVision).toBe(true)
    expect(store.getProvidersSnapshot()[0]!.models[0]!.supportsVisionSource).toBe('probe')
  })

  it('marks unsupported immediately on explicit 4xx image rejection', async () => {
    const rejectionCases = [
      new ModelFabricInProcessError('deepseek-chat does not support image input', 400, 'p1'),
      new ModelFabricInProcessError("unknown variant 'image_url', expected 'text'", 422, 'p1'),
      new ModelFabricInProcessError('Unsupported media type: image/png', 415, 'p1'),
      new ModelFabricInProcessError("Invalid 'content': expected a string", 400, 'p1')
    ]
    for (const [idx, err] of rejectionCases.entries()) {
      const modelId = `m-${idx}`
      const store = makeMemoryStore([makeProvider('p1', [{ id: modelId, enabled: true }])])
      const completeIrText = vi.fn(async () => {
        throw err
      })
      const verdict = await probeModelVision({
        providerId: 'p1',
        modelId,
        completeIrText,
        store: store as never,
        colors: ['red', 'green', 'blue']
      })
      expect(verdict).toBe('unsupported')
      expect(completeIrText).toHaveBeenCalledTimes(1)
      expect(store.getProvidersSnapshot()[0]!.models[0]!.supportsVision).toBe(false)
      expect(store.getProvidersSnapshot()[0]!.models[0]!.supportsVisionSource).toBe('probe')
    }
  })

  it('retries with distinct colors on wrong/ambiguous reply and requires two consecutive passes', async () => {
    const storeFail = makeMemoryStore([makeProvider('p1', [{ id: 'blind-a', enabled: true }])])
    const repliesFail = ['blue', 'I cannot see images']
    const completeFail = vi.fn(async () => makeTextResult(repliesFail.shift()!))
    expect(
      await probeModelVision({
        providerId: 'p1',
        modelId: 'blind-a',
        completeIrText: completeFail,
        store: storeFail as never,
        colors: ['red', 'green', 'blue']
      })
    ).toBe('unsupported')
    expect(completeFail).toHaveBeenCalledTimes(2)
    expect(storeFail.getProvidersSnapshot()[0]!.models[0]!.supportsVision).toBe(false)

    const storePass = makeMemoryStore([makeProvider('p1', [{ id: 'noisy-vl', enabled: true }])])
    const seenImages: string[] = []
    const repliesPass = ['red or green', 'green', 'blue']
    const completePass = vi.fn(async (_meta: ModelFabricInProcessRequestMeta, ir: ModelFabricIrRequest) => {
      const img = ir.messages[0]!.parts.find((p) => p.kind === 'image')
      if (img && img.kind === 'image' && img.data) {
        seenImages.push(img.data)
      }
      return makeTextResult(repliesPass.shift()!)
    })
    expect(
      await probeModelVision({
        providerId: 'p1',
        modelId: 'noisy-vl',
        completeIrText: completePass,
        store: storePass as never,
        colors: ['red', 'green', 'blue']
      })
    ).toBe('supported')
    expect(completePass).toHaveBeenCalledTimes(3)
    expect(new Set(seenImages).size).toBe(3)
    expect(storePass.getProvidersSnapshot()[0]!.models[0]!.supportsVision).toBe(true)

    const storeLucky = makeMemoryStore([makeProvider('p1', [{ id: 'lucky-blind', enabled: true }])])
    const repliesLucky = ['blue', 'green', 'red']
    const completeLucky = vi.fn(async () => makeTextResult(repliesLucky.shift()!))
    expect(
      await probeModelVision({
        providerId: 'p1',
        modelId: 'lucky-blind',
        completeIrText: completeLucky,
        store: storeLucky as never,
        colors: ['red', 'green', 'blue']
      })
    ).toBe('unsupported')
    expect(completeLucky).toHaveBeenCalledTimes(3)
    expect(storeLucky.getProvidersSnapshot()[0]!.models[0]!.supportsVision).toBe(false)
  })

  it('returns inconclusive without persisting on timeout, 429, 5xx, network error, missing key, or unrelated 4xx', async () => {
    const errors = [
      new ModelFabricInProcessError('Rate limit exceeded', 429, 'p1'),
      new ModelFabricInProcessError('Upstream server error', 502, 'p1'),
      new ModelFabricInProcessError('Network failure', 502, 'p1', 'upstream_network_error'),
      new ModelFabricInProcessError('No active API keys', 503, 'p1', 'no_active_keys'),
      new ModelFabricInProcessError('Invalid API key', 401, 'p1'),
      new ModelFabricInProcessError('Invalid max_tokens value', 400, 'p1')
    ]
    for (const [idx, err] of errors.entries()) {
      const store = makeMemoryStore([makeProvider('p1', [{ id: `inc-${idx}`, enabled: true }])])
      const verdict = await probeModelVision({
        providerId: 'p1',
        modelId: `inc-${idx}`,
        completeIrText: vi.fn(async () => {
          throw err
        }),
        store: store as never,
        colors: ['red', 'green', 'blue']
      })
      expect(verdict).toBe('inconclusive')
      expect(store.replaceProviderModels).not.toHaveBeenCalled()
      expect(store.getProvidersSnapshot()[0]!.models[0]!.supportsVision).toBeUndefined()
    }

    const timeoutStore = makeMemoryStore([makeProvider('p1', [{ id: 'slow-m', enabled: true }])])
    const verdict = await probeModelVision({
      providerId: 'p1',
      modelId: 'slow-m',
      timeoutMs: 25,
      completeIrText: vi.fn(
        (meta: ModelFabricInProcessRequestMeta) =>
          new Promise<ReturnType<typeof makeTextResult>>((_, reject) => {
            meta.signal?.addEventListener('abort', () => reject(meta.signal?.reason ?? new Error('aborted')))
          })
      ),
      store: timeoutStore as never,
      colors: ['red', 'green', 'blue']
    })
    expect(verdict).toBe('inconclusive')
    expect(timeoutStore.replaceProviderModels).not.toHaveBeenCalled()
  })

  it('deduplicates concurrent probes for the same model and isolates single-caller abort', async () => {
    const store = makeMemoryStore([makeProvider('ztc-fuse', [{ id: 'group/gm', enabled: true }])])
    let resolveUpstream!: (v: ReturnType<typeof makeTextResult>) => void
    const completeIrText = vi.fn(
      () =>
        new Promise<ReturnType<typeof makeTextResult>>((resolve) => {
          resolveUpstream = resolve
        })
    )

    const caller1Abort = new AbortController()
    const p1 = probeModelVision({
      providerId: 'ztc-fuse',
      modelId: 'group/gm',
      completeIrText,
      store: store as never,
      signal: caller1Abort.signal,
      colors: ['red', 'green', 'blue']
    })
    const p2 = probeModelVision({
      providerId: 'ztc-fuse',
      modelId: 'group/gm',
      completeIrText,
      store: store as never,
      colors: ['red', 'green', 'blue']
    })
    const p3 = probeModelVision({
      providerId: 'ztc-fuse',
      modelId: 'GROUP/GM',
      completeIrText,
      store: store as never,
      colors: ['red', 'green', 'blue']
    })

    expect(completeIrText).toHaveBeenCalledTimes(1)
    caller1Abort.abort(new Error('user stopped turn 1'))
    expect(await p1).toBe('inconclusive')

    resolveUpstream(makeTextResult('red'))
    expect(await Promise.all([p2, p3])).toEqual(['supported', 'supported'])
    expect(completeIrText).toHaveBeenCalledTimes(1)
  })
})

describe('Pelago Direct vision probe persistence, user priority, unlisted cache, and transport safety', () => {
  it('persists probe results via store without altering keys/other fields and never overwrites user-set values', async () => {
    setSecretStore(makeFakeSecretStore())
    const dir = await mkdtemp(join(tmpdir(), 'pelago-vision-store-'))
    tempDirs.push(dir)
    const store = createModelFabricProviderStore({ dataDir: dir })
    const syntheticKey = ['sk', 'vision', 'test', '9876543210'].join('-')

    await store.upsertProvider({
      id: 'ztc-fuse',
      label: 'ZTC Fuse',
      presetId: 'openai',
      protocol: 'openai-chat',
      baseUrl: 'https://api.example.com/v1',
      authHeaderMode: 'bearer',
      models: [
        { id: 'group/gm', enabled: true, tier: 'balanced', contextWindow: 128_000, supportsTools: true },
        { id: 'user-locked-no', enabled: true, supportsVision: false },
        { id: 'user-locked-yes', enabled: true, supportsVision: true, supportsVisionSource: 'user' }
      ]
    })
    await store.addProviderKey('ztc-fuse', { label: 'Main', secret: syntheticKey })
    const before = await store.getProvider('ztc-fuse')
    expect(before?.keys).toHaveLength(1)

    await probeModelVision({
      providerId: 'ztc-fuse',
      modelId: 'group/gm',
      completeIrText: vi.fn(async () => makeTextResult('green')),
      store,
      colors: ['green', 'red', 'blue']
    })
    const afterProbe = await store.getProvider('ztc-fuse')
    expect(afterProbe?.baseUrl).toBe(before?.baseUrl)
    expect(afterProbe?.updatedAt).toBe(before?.updatedAt)
    expect(afterProbe?.keys).toEqual(before?.keys)
    expect(await store.resolveActiveKeySecrets('ztc-fuse')).toHaveLength(1)
    expect(afterProbe?.models[0]).toEqual({
      id: 'group/gm',
      enabled: true,
      tier: 'balanced',
      contextWindow: 128_000,
      supportsTools: true,
      supportsVision: true,
      supportsVisionSource: 'probe'
    })

    // User-locked models (legacy without source and explicit 'user') are never overwritten.
    await probeModelVision({
      providerId: 'ztc-fuse',
      modelId: 'user-locked-no',
      completeIrText: vi.fn(async () => makeTextResult('red')),
      store,
      colors: ['red', 'green', 'blue']
    })
    await probeModelVision({
      providerId: 'ztc-fuse',
      modelId: 'user-locked-yes',
      completeIrText: vi.fn(async () => {
        throw new ModelFabricInProcessError('image not supported', 400, 'ztc-fuse')
      }),
      store,
      colors: ['red', 'green', 'blue']
    })
    const afterLocked = await store.getProvider('ztc-fuse')
    expect(afterLocked?.models.find((m) => m.id === 'user-locked-no')?.supportsVision).toBe(false)
    expect(afterLocked?.models.find((m) => m.id === 'user-locked-yes')?.supportsVision).toBe(true)

    // Manual override via replaceProviderModels promotes source to 'user', preventing later probe overwrites.
    const updatedModels = afterLocked!.models.map((m) =>
      m.id === 'group/gm' ? { ...m, supportsVision: false } : m
    )
    await store.replaceProviderModels('ztc-fuse', updatedModels)
    const afterUserOverride = await store.getProvider('ztc-fuse')
    expect(afterUserOverride?.models[0]?.supportsVision).toBe(false)
    expect(afterUserOverride?.models[0]?.supportsVisionSource).toBe('user')

    await probeModelVision({
      providerId: 'ztc-fuse',
      modelId: 'group/gm',
      completeIrText: vi.fn(async () => makeTextResult('blue')),
      store,
      colors: ['blue', 'red', 'green']
    })
    expect((await store.getProvider('ztc-fuse'))?.models[0]?.supportsVision).toBe(false)
  })

  it('caches unlisted models in memory keyed by providerId + modelId + provider.updatedAt', async () => {
    const store = makeMemoryStore([makeProvider('custom', [{ id: 'other-model', enabled: true }], 5_000)])
    expect(await resolveDirectModelImageInput({ providerId: 'custom', modelId: 'unlisted-vl' }, store)).toBe('unknown')
    expect(await resolveDirectModelSupportsVision({ providerId: 'custom', modelId: 'unlisted-vl' }, store)).toBe(false)

    const verdict = await probeModelVision({
      providerId: 'custom',
      modelId: 'unlisted-vl',
      completeIrText: vi.fn(async () => makeTextResult('blue')),
      store: store as never,
      colors: ['blue', 'red', 'green']
    })
    expect(verdict).toBe('supported')
    expect(store.replaceProviderModels).not.toHaveBeenCalled()
    expect(await resolveDirectModelImageInput({ providerId: 'custom', modelId: 'unlisted-vl' }, store)).toBe('supported')
    expect(await resolveDirectModelSupportsVision({ providerId: 'custom', modelId: 'unlisted-vl' }, store)).toBe(true)

    store.setProviderUpdatedAt('custom', 6_000)
    expect(await resolveDirectModelImageInput({ providerId: 'custom', modelId: 'unlisted-vl' }, store)).toBe('unknown')
    expect(await resolveDirectModelSupportsVision({ providerId: 'custom', modelId: 'unlisted-vl' }, store)).toBe(false)
  })

  it('dispatches via ModelFabricRuntimeService.completeIrText with transport-only key injection and system usage scope', async () => {
    setSecretStore(makeFakeSecretStore())
    const dir = await mkdtemp(join(tmpdir(), 'pelago-vision-rt-'))
    tempDirs.push(dir)
    const store = createModelFabricProviderStore({ dataDir: dir })
    const syntheticKey = ['sk', 'rt', 'probe', 'abc123xyz'].join('-')

    await store.upsertProvider({
      id: 'ztc-fuse',
      label: 'ZTC Fuse',
      presetId: 'openai',
      protocol: 'openai-chat',
      baseUrl: 'https://api.example.com/v1',
      authHeaderMode: 'bearer',
      models: [{ id: 'group/gm', enabled: true }]
    })
    await store.addProviderKey('ztc-fuse', { label: 'Key', secret: syntheticKey })

    let observedAuthHeader: string | null = null
    let observedBody = ''
    const fetchUpstream: UpstreamFetchFn = async (input) => {
      observedAuthHeader = input.headers.authorization ?? input.headers.Authorization ?? null
      observedBody = input.body ? Buffer.from(input.body).toString('utf8') : ''
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-1',
          model: 'group/gm',
          choices: [{ index: 0, message: { role: 'assistant', content: 'red' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 45, completion_tokens: 1, total_tokens: 46 }
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }

    const recordSpy = vi.spyOn(usageRecorder, 'recordBotModelUsageSafe').mockResolvedValue(true)
    const svc = new ModelFabricRuntimeService(store, {
      fetchUpstream,
      persistNonBotUsage: true
    })
    try {
      const verdict = await probeModelVision({
        providerId: 'ztc-fuse',
        modelId: 'group/gm',
        completeIrText: svc.completeIrText,
        store: svc.store,
        colors: ['red', 'green', 'blue']
      })
      expect(verdict).toBe('supported')
      expect(observedAuthHeader).toBe(`Bearer ${syntheticKey}`)
      expect(observedBody).toContain('data:image/png;base64,')
      expect(observedBody).toContain(VISION_PROBE_PROMPT)
      expect((await store.getProvider('ztc-fuse'))?.models[0]?.supportsVision).toBe(true)

      // Error responses echoing the vault key remain redacted and classify cleanly.
      let caughtRedactedError = ''
      const fetchWithLeakedSecret: UpstreamFetchFn = async () =>
        new Response(
          JSON.stringify({ error: { message: `image_url not supported for key ${syntheticKey}` } }),
          { status: 400, headers: { 'content-type': 'application/json' } }
        )
      const svcRedacted = new ModelFabricRuntimeService(store, { fetchUpstream: fetchWithLeakedSecret })
      try {
        const wrappingComplete: typeof svcRedacted.completeIrText = async (meta, ir) => {
          try {
            return await svcRedacted.completeIrText(meta, ir)
          } catch (err) {
            caughtRedactedError = err instanceof Error ? err.message : String(err)
            throw err
          }
        }
        const rej = await probeModelVision({
          providerId: 'ztc-fuse',
          modelId: 'unlisted-redact-test',
          completeIrText: wrappingComplete,
          store: svcRedacted.store,
          colors: ['red', 'green', 'blue']
        })
        expect(rej).toBe('unsupported')
        expect(caughtRedactedError).not.toContain(syntheticKey)
      } finally {
        svcRedacted.close()
      }
    } finally {
      svc.close()
    }

    // Verify usage record marks internal vision check under system scope.
    await persistModelFabricUsageRecord(
      store,
      null,
      {
        requestId: 'req-vp-1',
        sessionId: 'pd-vision-probe:test',
        agent: 'pelago-direct',
        providerId: 'ztc-fuse',
        modelId: 'group/gm',
        protocol: 'openai-chat',
        routingSource: VISION_PROBE_ROUTING_SOURCE,
        taskKind: VISION_PROBE_TASK_KIND,
        usage: { inputTokens: 45, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 }
      },
      true
    )
    const recordedCall = recordSpy.mock.calls.find(
      (call) => call[0]?.routingSource === VISION_PROBE_ROUTING_SOURCE
    )
    expect(recordedCall?.[0]?.taskKind).toBe(VISION_PROBE_TASK_KIND)
    expect(recordedCall?.[0]?.usageScope).toBe('system')
  })
})
