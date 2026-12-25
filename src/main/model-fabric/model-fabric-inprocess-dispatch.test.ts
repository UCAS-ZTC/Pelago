// Invariant tests for Stage 1 v0.1.2: in-process 4-dialect streamIr/completeIrText, revocation, far-429, Pace tie-break & snapshot private-LAN count.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PELAGO_ROUTE_GROUP_PROVIDER_ID } from '../../shared/model-fabric/model-fabric-routing-schemas'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { computePelagoSnapshotDiff } from '../../shared/ztc-bots/pelago-company-snapshot-diff'
import type { PelagoCompanySnapshot } from '../../shared/ztc-bots/pelago-company-snapshot-schema'
import { sendRedactedUpstreamError } from './model-fabric-gateway-errors'
import { ModelFabricInProcessError } from './model-fabric-inprocess-dispatch'
import type { ModelFabricIrRequest } from './model-fabric-ir-types'
import { KeyCooldownTracker } from './model-fabric-key-cooldown'
import { KeyHealthTracker } from './model-fabric-key-health'
import type { UpstreamFetchFn } from './model-fabric-pinned-fetch'
import {
  createModelFabricProviderStore,
  type ModelFabricProviderStore
} from './model-fabric-provider-store'
import { selectRouteGroupCandidates } from './model-fabric-route-group-selector'
import { ModelFabricRuntimeService } from './model-fabric-runtime-service'
import type { ModelFabricStreamEvent } from './model-fabric-stream-ir-types'

const tempDirs: string[] = []
function makeStore(): ModelFabricProviderStore {
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(plain, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8'),
    describeProtectionGap: () => null
  })
  const dir = mkdtempSync(join(tmpdir(), 'pelago-mf-inproc-'))
  tempDirs.push(dir)
  return createModelFabricProviderStore({ dataDir: dir })
}

const baseIr = (prompt: string): ModelFabricIrRequest => ({
  model: 'placeholder',
  system: ['Be concise.'],
  messages: [{ role: 'user', parts: [{ kind: 'text', text: prompt }] }],
  tools: [],
  stream: false
})

afterEach(() => {
  _resetSecretStoreForTests()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('model-fabric in-process dispatch & v0.1.2 Stage 1 hardening', () => {
  it('completes across all 4 dialects in-process without binding a TCP port and replays Gemini thought signatures', async () => {
    const store = makeStore()
    await store.upsertProvider({
      id: 'p-anth',
      presetId: 'anthropic',
      label: 'Anthropic',
      protocol: 'anthropic-messages',
      baseUrl: 'https://api.anthropic.com',
      authHeaderMode: 'x-api-key',
      enabled: true,
      models: [{ id: 'claude-sonnet-4-5', tier: 'balanced' }]
    })
    await store.addProviderKey('p-anth', { label: 'primary', secret: 'sk-ant-test-1111' })
    await store.upsertProvider({
      id: 'p-chat',
      presetId: 'openai',
      label: 'OpenAI Chat',
      protocol: 'openai-chat',
      baseUrl: 'https://api.openai.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'gpt-4o-mini', tier: 'economy' }]
    })
    await store.addProviderKey('p-chat', { label: 'primary', secret: 'sk-chat-test-2222' })
    await store.upsertProvider({
      id: 'p-resp',
      presetId: 'openai',
      label: 'Responses',
      protocol: 'openai-responses',
      baseUrl: 'https://api.openai.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'gpt-5-mini', tier: 'balanced' }]
    })
    await store.addProviderKey('p-resp', { label: 'primary', secret: 'sk-resp-test-3333' })
    await store.upsertProvider({
      id: 'p-gem',
      presetId: 'gemini',
      label: 'Gemini',
      protocol: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com',
      authHeaderMode: 'x-goog-api-key',
      enabled: true,
      models: [{ id: 'gemini-2.5-flash', tier: 'economy' }]
    })
    await store.addProviderKey('p-gem', { label: 'primary', secret: 'sk-gem-test-4444' })

    const seenGeminiBodies: string[] = []
    const fetchUpstream: UpstreamFetchFn = async (input) => {
      const { url } = input
      if (url.includes('/v1/messages')) {
        return new Response(
          JSON.stringify({
            id: 'msg_1',
            type: 'message',
            role: 'assistant',
            model: 'claude-sonnet-4-5',
            content: [{ type: 'text', text: 'anth-ok' }],
            stop_reason: 'end_turn',
            usage: {
              input_tokens: 12,
              output_tokens: 4,
              cache_creation_input_tokens: 100,
              cache_creation: { ephemeral_1h_input_tokens: 100 }
            }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url.includes('/chat/completions')) {
        return new Response(
          JSON.stringify({
            id: 'chat_1',
            model: 'gpt-4o-mini',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'chat-ok' },
                finish_reason: 'stop'
              }
            ],
            usage: { prompt_tokens: 8, completion_tokens: 3 }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url.includes('/responses')) {
        return new Response(
          JSON.stringify({
            id: 'resp_1',
            model: 'gpt-5-mini',
            status: 'completed',
            output: [
              {
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'resp-ok' }]
              }
            ],
            usage: { input_tokens: 9, output_tokens: 2 }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      seenGeminiBodies.push(Buffer.from(input.body ?? []).toString('utf8'))
      if (seenGeminiBodies.length === 1) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                finishReason: 'STOP',
                content: {
                  role: 'model',
                  parts: [
                    { functionCall: { name: 'ping', args: {} }, thoughtSignature: 'sig_gem_xyz' }
                  ]
                }
              }
            ],
            usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 5 }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      return new Response(
        JSON.stringify({
          candidates: [
            { finishReason: 'STOP', content: { role: 'model', parts: [{ text: 'gem-ok' }] } }
          ],
          usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 4 }
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }

    const svc = new ModelFabricRuntimeService(store, { fetchUpstream })
    try {
      const rAnth = await svc.completeIrText(
        {
          sessionId: 's1',
          agent: 'claude',
          selection: { providerId: 'p-anth', modelId: 'claude-sonnet-4-5' }
        },
        baseIr('hi')
      )
      expect(rAnth.text).toBe('anth-ok')
      expect(rAnth.usage.cacheCreationTokens).toBe(100)

      const rChat = await svc.completeIrText(
        {
          sessionId: 's1',
          agent: 'claude',
          selection: { providerId: 'p-chat', modelId: 'gpt-4o-mini' }
        },
        baseIr('hi')
      )
      expect(rChat.text).toBe('chat-ok')

      const rResp = await svc.completeIrText(
        {
          sessionId: 's1',
          agent: 'codex',
          selection: { providerId: 'p-resp', modelId: 'gpt-5-mini' }
        },
        baseIr('hi')
      )
      expect(rResp.text).toBe('resp-ok')

      const rGem1 = await svc.completeIrText(
        {
          sessionId: 's-gem',
          agent: 'antigravity',
          selection: { providerId: 'p-gem', modelId: 'gemini-2.5-flash' }
        },
        baseIr('call ping')
      )
      const callPart = rGem1.response.parts.find((p) => p.kind === 'tool_call')
      expect(callPart?.kind).toBe('tool_call')
      if (callPart?.kind === 'tool_call') {
        const rGem2 = await svc.completeIrText(
          {
            sessionId: 's-gem',
            agent: 'antigravity',
            selection: { providerId: 'p-gem', modelId: 'gemini-2.5-flash' }
          },
          {
            ...baseIr('call ping'),
            messages: [
              { role: 'user', parts: [{ kind: 'text', text: 'call ping' }] },
              {
                role: 'assistant',
                parts: [{ kind: 'tool_call', id: callPart.id, name: 'ping', argsJson: '{}' }]
              },
              {
                role: 'user',
                parts: [
                  {
                    kind: 'tool_result',
                    callId: callPart.id,
                    name: 'ping',
                    text: 'pong',
                    isError: false
                  }
                ]
              }
            ]
          }
        )
        expect(rGem2.text).toBe('gem-ok')
        expect(seenGeminiBodies[1]).toContain('sig_gem_xyz')
      }

      const st = await svc.status([])
      expect(st.listening).toBe(false)
    } finally {
      svc.close()
    }
  })

  it('fails over Route Group streamIr on pre-first-byte 429 and returns winning provider/model', async () => {
    const store = makeStore()
    await store.upsertProvider({
      id: 'p-primary',
      presetId: 'custom',
      label: 'Primary',
      protocol: 'openai-chat',
      baseUrl: 'https://primary.example.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'm-a' }]
    })
    await store.addProviderKey('p-primary', { label: 'k1', secret: 'sk-primary-secret-9999' })
    await store.upsertProvider({
      id: 'p-backup',
      presetId: 'custom',
      label: 'Backup',
      protocol: 'anthropic-messages',
      baseUrl: 'https://backup.example.com',
      authHeaderMode: 'x-api-key',
      enabled: true,
      models: [{ id: 'm-b' }]
    })
    await store.addProviderKey('p-backup', { label: 'k1', secret: 'sk-backup-secret-8888' })
    await store.upsertRouteGroup({
      id: 'rg-pool',
      label: 'Pool',
      strategy: 'order',
      enabled: true,
      targets: [
        { providerId: 'p-primary', modelId: 'm-a' },
        { providerId: 'p-backup', modelId: 'm-b' }
      ]
    })

    let primaryStatus = 429
    const hitUrls: string[] = []
    const fetchUpstream: UpstreamFetchFn = async ({ url }) => {
      hitUrls.push(url)
      if (url.includes('primary.example.com')) {
        return new Response(
          JSON.stringify({ error: { message: 'rate limited sk-primary-secret-9999' } }),
          {
            status: primaryStatus,
            headers: { 'content-type': 'application/json', 'retry-after': '60' }
          }
        )
      }
      const sse = [
        'event: message_start\ndata: {"type":"message_start","message":{"id":"m1","model":"m-b","usage":{"input_tokens":7,"output_tokens":0}}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"fallback-win"}}\n\n',
        'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":5}}\n\n',
        'event: message_stop\ndata: {"type":"message_stop"}\n\n'
      ].join('')
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    }

    const svc = new ModelFabricRuntimeService(store, { fetchUpstream })
    try {
      const stream = await svc.streamIr(
        {
          sessionId: 's-rg',
          agent: 'claude',
          selection: { providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID, modelId: 'rg-pool' }
        },
        { ...baseIr('hello'), stream: true }
      )
      expect(stream.providerId).toBe('p-backup')
      expect(stream.modelId).toBe('m-b')
      expect(stream.protocol).toBe('anthropic-messages')
      const chunks: string[] = []
      const seen: ModelFabricStreamEvent[] = []
      for await (const ev of stream.events) {
        seen.push(ev)
        if (ev.kind === 'block_delta' && ev.deltaType === 'text') {
          chunks.push(ev.text)
        }
      }
      expect(chunks.join('')).toBe('fallback-win')
      expect(seen.some((e) => e.kind === 'stream_end')).toBe(true)
      expect(stream.getUsage().inputTokens).toBe(7)
      expect(stream.getUsage().outputTokens).toBe(5)

      // Non-retryable 400 must fail immediately without failing over or leaking secrets.
      svc.gateway.clearProviderCooldowns('p-primary')
      hitUrls.length = 0
      primaryStatus = 400
      await expect(
        svc.completeIrText(
          {
            sessionId: 's-rg-400',
            agent: 'claude',
            selection: { providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID, modelId: 'rg-pool' }
          },
          baseIr('bad')
        )
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof ModelFabricInProcessError &&
          err.status === 400 &&
          !err.message.includes('sk-primary-secret-9999')
      )
      expect(hitUrls.length).toBe(1)
    } finally {
      svc.close()
    }
  })

  it('aborts active in-process requests on provider revocation while preserving explicit bot overrides on inherited revoke', async () => {
    const store = makeStore()
    await store.upsertProvider({
      id: 'p-slow',
      presetId: 'custom',
      label: 'Slow',
      protocol: 'openai-chat',
      baseUrl: 'https://slow.example.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'm1' }]
    })
    await store.addProviderKey('p-slow', { label: 'k1', secret: 'sk-slow-1234' })

    const signals: AbortSignal[] = []
    const fetchUpstream: UpstreamFetchFn = ({ signal }) =>
      new Promise<Response>((_resolve, reject) => {
        if (signal) {
          signals.push(signal)
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        }
      })

    const svc = new ModelFabricRuntimeService(store, { fetchUpstream })
    try {
      const inheritedReq = svc.completeIrText(
        {
          sessionId: 's-inh',
          botId: 'bot-1',
          explicit: false,
          agent: 'claude',
          selection: { providerId: 'p-slow', modelId: 'm1' }
        },
        baseIr('a')
      )
      const explicitReq = svc.completeIrText(
        {
          sessionId: 's-exp',
          botId: 'bot-1',
          explicit: true,
          agent: 'claude',
          selection: { providerId: 'p-slow', modelId: 'm1' }
        },
        baseIr('b')
      )
      await new Promise((r) => setTimeout(r, 40))
      expect(signals.length).toBe(2)

      svc.revokeBot('bot-1', true)
      await expect(inheritedReq).rejects.toBeInstanceOf(ModelFabricInProcessError)
      expect(signals[1]?.aborted).toBe(false)

      svc.revokeProvider('p-slow')
      await expect(explicitReq).rejects.toBeInstanceOf(ModelFabricInProcessError)

      svc.close()
      await expect(
        svc.prepareSessionLaunchEnv({
          sessionId: 's-after-close',
          agent: 'claude',
          selection: { providerId: 'p-slow', modelId: 'm1' }
        })
      ).rejects.toThrow(/closed/i)
    } finally {
      svc.close()
    }
  })

  it('emits X-Should-Retry: false on exhausted 429, breaks Pace multi-key ties, and counts private-LAN snapshot providers', () => {
    const headersOut: Record<string, string> = {}
    const fakeRes = {
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      writeHead: (_status: number, headers: Record<string, string>) => {
        Object.assign(headersOut, headers)
      },
      end: () => undefined
    }
    sendRedactedUpstreamError({
      res: fakeRes as never,
      status: 429,
      contentType: 'application/json',
      rawBody: Buffer.from('{"error":{"message":"quota"}}', 'utf8'),
      sameProtocol: true,
      errStyle: 'openai',
      secrets: []
    })
    expect(headersOut['x-should-retry']).toBe('false')

    const now = 1_000_000
    const health = new KeyHealthTracker()
    const cooldowns = new KeyCooldownTracker()
    health.recordRateLimit('p1', 'k-far', {
      reqRemaining: 0,
      reqLimit: 100,
      reqResetAt: now + 120_000,
      observedAt: now
    })
    health.recordRateLimit('p1', 'k-soon', {
      reqRemaining: 0,
      reqLimit: 100,
      reqResetAt: now + 1_500,
      observedAt: now
    })
    const provider = {
      id: 'p1',
      presetId: 'custom' as const,
      label: 'P1',
      protocol: 'openai-chat' as const,
      baseUrl: 'https://api.example.com/v1',
      authHeaderMode: 'bearer' as const,
      keyStrategy: 'pace' as const,
      enabled: true,
      keys: [],
      models: [{ id: 'm1' }],
      failover: { cooldownMs: 60_000, maxAttempts: 2 },
      createdAt: 1,
      updatedAt: 1
    }
    const sel = selectRouteGroupCandidates({
      group: {
        id: 'g1',
        label: 'G1',
        strategy: 'pace',
        enabled: true,
        targets: [{ providerId: 'p1', modelId: 'm1' }],
        createdAt: 1,
        updatedAt: 1
      },
      resolvedProviders: [
        {
          provider,
          modelId: 'm1',
          keys: [
            { keyId: 'k-far', label: 'far', secret: 'a' },
            { keyId: 'k-soon', label: 'soon', secret: 'b' }
          ]
        }
      ],
      sticky: null,
      cooldowns,
      health,
      now
    })
    expect(sel.ordered[0]?.primaryKeyId).toBe('k-soon')
    expect(sel.paceWaitMs).toBe(1_500)

    // Tight sticky key (`k-far`) must NOT stay pinned when `k-soon` resets sooner under `pace`.
    const selSticky = selectRouteGroupCandidates({
      group: {
        id: 'g1',
        label: 'G1',
        strategy: 'pace',
        enabled: true,
        targets: [{ providerId: 'p1', modelId: 'm1' }],
        createdAt: 1,
        updatedAt: 1
      },
      resolvedProviders: [
        {
          provider,
          modelId: 'm1',
          keys: [
            { keyId: 'k-far', label: 'far', secret: 'a' },
            { keyId: 'k-soon', label: 'soon', secret: 'b' }
          ]
        }
      ],
      sticky: {
        scopeKey: 'session:group:g1:s1',
        providerId: 'p1',
        modelId: 'm1',
        keyId: 'k-far',
        ttlMs: 60_000,
        lastHitAt: now,
        expiresAt: now + 60_000
      },
      cooldowns,
      health,
      now
    })
    expect(selSticky.ordered[0]?.primaryKeyId).toBe('k-soon')
    expect(selSticky.paceWaitMs).toBe(1_500)

    const snap: PelagoCompanySnapshot = {
      schemaVersion: 1,
      exportedAt: now,
      modelFabricProviders: [
        {
          id: 'lan-gw',
          presetId: 'custom',
          label: 'LAN GW',
          protocol: 'openai-chat',
          baseUrl: 'http://192.168.1.10:8080/v1', // ztc-privacy-allow
          authHeaderMode: 'none',
          requiresApiKey: false,
          allowPrivateNetwork: true,
          enabled: true,
          models: [{ id: 'm1' }],
          failover: { cooldownMs: 60_000, maxAttempts: 2 }
        }
      ]
    }
    const diff = computePelagoSnapshotDiff(
      snap,
      {
        departmentIds: new Set(),
        departmentNamesLower: new Set(),
        ruleIds: new Set(),
        ruleNamesLower: new Set(),
        hasCustomSoul: false,
        hasMemoryFacts: false,
        liveMemoryFacts: new Set(),
        hasCompanyPolicy: false,
        hasCustomTerminology: false,
        definedDefaultKeys: new Set(),
        supportsModelFabric: true,
        liveProviderIds: new Set(),
        liveProviderIdsWithKeys: new Set(),
        liveRouteGroupIds: new Set()
      },
      'merge',
      false
    )
    expect(diff.modelFabricPrivateNetworkCount).toBe(1)
  })

  it('[R2-12] fails over Route Group on HTTP 200 text/html and emits 502 upstream_html_response when exhausted or body is HTML fragment', async () => {
    const store = makeStore()
    await store.upsertProvider({
      id: 'p-html-primary',
      presetId: 'custom',
      label: 'Primary HTML',
      protocol: 'openai-chat',
      baseUrl: 'https://html-primary.example.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'm-a' }]
    })
    await store.addProviderKey('p-html-primary', { label: 'k1', secret: 'sk-html-p1-1111' })
    await store.upsertProvider({
      id: 'p-html-backup',
      presetId: 'custom',
      label: 'Backup OK',
      protocol: 'openai-chat',
      baseUrl: 'https://html-backup.example.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'm-b' }]
    })
    await store.addProviderKey('p-html-backup', { label: 'k1', secret: 'sk-html-b1-2222' })
    await store.upsertRouteGroup({
      id: 'rg-html-failover',
      label: 'HTML Failover Pool',
      strategy: 'order',
      enabled: true,
      targets: [
        { providerId: 'p-html-primary', modelId: 'm-a' },
        { providerId: 'p-html-backup', modelId: 'm-b' }
      ]
    })

    const hits: string[] = []
    let backupMode: 'ok' | 'html-header' | 'html-fragment' = 'ok'
    const fetchUpstream: UpstreamFetchFn = async ({ url }) => {
      hits.push(url)
      if (url.includes('html-primary.example.com')) {
        return new Response('<html><body>502 Bad Gateway</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' }
        })
      }
      if (backupMode === 'html-header') {
        return new Response('<html><body>502 Bad Gateway</body></html>', {
          status: 200,
          headers: { 'content-type': 'application/xhtml+xml' }
        })
      }
      if (backupMode === 'html-fragment') {
        return new Response('<div>502 Bad Gateway</div>', {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      }
      const sse = [
        'data: {"id":"c1","model":"m-b","choices":[{"index":0,"delta":{"content":"backup-recovered"},"finish_reason":null}]}\n\n',
        'data: {"id":"c1","model":"m-b","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":6,"completion_tokens":3}}\n\n',
        'data: [DONE]\n\n'
      ].join('')
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    }

    const svc = new ModelFabricRuntimeService(store, { fetchUpstream })
    try {
      // 1. Route Group streamIr fails over from Primary (HTTP 200 text/html) to Backup cleanly
      const stream = await svc.streamIr(
        {
          sessionId: 's-html-rg',
          agent: 'pelago-direct',
          selection: { providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID, modelId: 'rg-html-failover' }
        },
        { ...baseIr('ping'), stream: true }
      )
      expect(stream.providerId).toBe('p-html-backup')
      let text = ''
      for await (const ev of stream.events) {
        if (ev.kind === 'block_delta' && ev.deltaType === 'text') {
          text += ev.text
        }
      }
      expect(text).toBe('backup-recovered')
      expect(hits).toHaveLength(2)

      // 2. When all Route Group targets return HTTP 200 HTML, fails with 502 upstream_html_response:
      svc.gateway.clearProviderCooldowns('p-html-primary')
      backupMode = 'html-header'
      await expect(
        svc.streamIr(
          {
            sessionId: 's-html-exhausted',
            agent: 'pelago-direct',
            selection: { providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID, modelId: 'rg-html-failover' }
          },
          { ...baseIr('ping'), stream: true }
        )
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof ModelFabricInProcessError &&
          err.status === 502 &&
          err.code === 'upstream_html_response' &&
          err.message.startsWith('upstream_html_response:')
      )

      // 3. Single provider non-stream returning `<div>502 Bad Gateway</div>` with application/json Content-Type
      //    is also classified as 502 upstream_html_response:
      svc.gateway.clearProviderCooldowns('p-html-backup')
      backupMode = 'html-fragment'
      await expect(
        svc.completeIrText(
          {
            sessionId: 's-html-frag',
            agent: 'pelago-direct',
            selection: { providerId: 'p-html-backup', modelId: 'm-b' }
          },
          baseIr('ping')
        )
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof ModelFabricInProcessError &&
          err.status === 502 &&
          err.code === 'upstream_html_response' &&
          err.message.startsWith('upstream_html_response:')
      )
    } finally {
      svc.close()
    }
  })
})
