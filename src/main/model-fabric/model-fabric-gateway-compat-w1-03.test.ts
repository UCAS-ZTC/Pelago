// Unit tests for W1-03 gateway/relay compatibility guards: streaming-fallback, HTTP 200 SSE cache_control retry & bilingual resetAt.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import {
  isCacheControlRefused,
  resetGatewayCompatGuardCachesForTests,
  tapSseKeepaliveFrames
} from './model-fabric-gateway-compat-guards'
import { zonedClockToMs } from './model-fabric-ratelimit-tz'
import type { ModelFabricIrRequest } from './model-fabric-ir-types'
import { KeyCooldownTracker } from './model-fabric-key-cooldown'
import type { UpstreamFetchFn } from './model-fabric-pinned-fetch'
import { createModelFabricProviderStore } from './model-fabric-provider-store'
import {
  parseBilingualRateLimitResetAt,
  parseOfficialRateLimitHeaders,
  parseRateLimitResetAt,
  parseRateLimitResetAtFromText
} from './model-fabric-ratelimit-headers'
import { ModelFabricRuntimeService } from './model-fabric-runtime-service'
import { dispatchWithKeyFailover } from './model-fabric-upstream-dispatch'

const tempDirs: string[] = []

function makeStore() {
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(plain, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8'),
    describeProtectionGap: () => null
  })
  const dir = mkdtempSync(join(tmpdir(), 'pelago-w1-03-'))
  tempDirs.push(dir)
  return createModelFabricProviderStore({ dataDir: dir })
}

const baseIr = (prompt: string, stream: boolean): ModelFabricIrRequest => ({
  model: 'm1',
  system: ['Be concise.'],
  messages: [{ role: 'user', parts: [{ kind: 'text', text: prompt }] }],
  tools: [],
  stream
})

afterEach(() => {
  resetGatewayCompatGuardCachesForTests()
  _resetSecretStoreForTests()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('W1-03 automatic streaming-fallback (stream setup rejection & non-stream SSE folding)', () => {
  it('retries with stream:false on clean streaming rejection and folds JSON completion back into stream chunks', async () => {
    const store = makeStore()
    await store.upsertProvider({
      id: 'p-nostream',
      presetId: 'custom',
      label: 'Relay NoStream',
      protocol: 'openai-chat',
      baseUrl: 'https://relay.example.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'relay-model' }]
    })
    const keySecret = ['sk', 'relay', 'fallback', '1111'].join('-')
    await store.addProviderKey('p-nostream', { label: 'k1', secret: keySecret })

    const seenStreamFlags: boolean[] = []
    const fetchUpstream: UpstreamFetchFn = async (input) => {
      const parsed = JSON.parse(Buffer.from(input.body ?? []).toString('utf8')) as { stream?: boolean }
      seenStreamFlags.push(Boolean(parsed.stream))
      if (parsed.stream === true) {
        return new Response(
          JSON.stringify({ error: { message: 'Streaming is not supported on this gateway channel.' } }),
          { status: 400, headers: { 'content-type': 'application/json' } }
        )
      }
      return new Response(
        JSON.stringify({
          id: 'chatcmpl_fb',
          model: 'relay-model',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'Folded from non-streaming JSON.' },
              finish_reason: 'stop'
            }
          ],
          usage: { prompt_tokens: 21, completion_tokens: 9 }
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }

    const svc = new ModelFabricRuntimeService(store, { fetchUpstream })
    try {
      const stream = await svc.streamIr(
        {
          sessionId: 'sess-sf-1',
          agent: 'pelago-direct',
          selection: { providerId: 'p-nostream', modelId: 'relay-model' }
        },
        baseIr('hello', true)
      )
      const chunks: string[] = []
      let sawEnd = false
      for await (const ev of stream.events) {
        if (ev.kind === 'block_delta' && ev.deltaType === 'text') {
          chunks.push(ev.text)
        }
        if (ev.kind === 'stream_end') {
          sawEnd = true
        }
      }
      expect(seenStreamFlags).toEqual([true, false])
      expect(chunks.join('')).toBe('Folded from non-streaming JSON.')
      expect(sawEnd).toBe(true)
      expect(stream.getUsage().inputTokens).toBe(21)
      expect(stream.getUsage().outputTokens).toBe(9)
    } finally {
      svc.close()
    }
  })

  it('folds SSE response back into IR text completion when relay ignores stream:false', async () => {
    const store = makeStore()
    await store.upsertProvider({
      id: 'p-always-sse',
      presetId: 'custom',
      label: 'Always SSE',
      protocol: 'openai-chat',
      baseUrl: 'https://always-sse.example.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'sse-only' }]
    })
    const keySecret = ['sk', 'relay', 'sse', '2222'].join('-')
    await store.addProviderKey('p-always-sse', { label: 'k1', secret: keySecret })

    const fetchUpstream: UpstreamFetchFn = async () => {
      const sse = [
        ': keepalive\n\n',
        'data: {"id":"c1","model":"sse-only","choices":[{"index":0,"delta":{"content":"Hello "},"finish_reason":null}]}\n\n',
        'data: {"id":"c1","model":"sse-only","choices":[{"index":0,"delta":{"content":"folded!"},"finish_reason":"stop"}],"usage":{"prompt_tokens":14,"completion_tokens":4}}\n\n',
        'data: [DONE]\n\n'
      ].join('')
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    }

    const svc = new ModelFabricRuntimeService(store, { fetchUpstream })
    try {
      const res = await svc.completeIrText(
        {
          sessionId: 'sess-sf-2',
          agent: 'pelago-direct',
          selection: { providerId: 'p-always-sse', modelId: 'sse-only' }
        },
        baseIr('hi', false)
      )
      expect(res.text).toBe('Hello folded!')
      expect(res.usage.inputTokens).toBe(14)
      expect(res.usage.outputTokens).toBe(4)
    } finally {
      svc.close()
    }
  })
})

describe('W1-03 HTTP 200 SSE first-frame cache_control rejection detection & lossless passthrough', () => {
  const provider = {
    id: 'p-cc-relay',
    label: 'CC Relay',
    presetId: 'custom' as const,
    protocol: 'openai-chat' as const,
    baseUrl: 'https://cc-relay.example.com/v1',
    authHeaderMode: 'bearer' as const,
    enabled: true,
    keys: [],
    models: [{ id: 'mistral-large' }],
    failover: { cooldownMs: 30_000, maxAttempts: 2 },
    createdAt: 1,
    updatedAt: 1
  }

  it('detects HTTP 200 SSE first-frame cache_control error, strips cache_control, retries once, and remembers refusal', async () => {
    const seenBodies: string[] = []
    const keySecret = ['sk', 'cc', 'test', '3333'].join('-')
    const payload = Buffer.from(
      JSON.stringify({
        model: 'mistral-large',
        stream: true,
        messages: [
          {
            role: 'system',
            content: [{ type: 'text', text: 'sys', cache_control: { type: 'ephemeral' } }]
          },
          { role: 'user', content: 'hi', cache_control: { type: 'ephemeral' } }
        ]
      }),
      'utf8'
    )

    const fetchUpstream: UpstreamFetchFn = async (req) => {
      const raw = Buffer.from(req.body ?? []).toString('utf8')
      seenBodies.push(raw)
      if (raw.includes('cache_control')) {
        return new Response(
          'data: {"error":{"message":"messages[0].content[0].cache_control: Extra inputs are not permitted"}}\n\n',
          { status: 200, headers: { 'content-type': 'text/event-stream' } }
        )
      }
      return new Response(
        'data: {"id":"ok1","choices":[{"delta":{"content":"clean-retry"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { 'content-type': 'text/event-stream' } }
      )
    }

    const r1 = await dispatchWithKeyFailover({
      provider,
      keys: [{ keyId: 'k1', label: 'k1', secret: keySecret }],
      url: 'https://cc-relay.example.com/v1/chat/completions',
      method: 'POST',
      extraHeaders: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: payload,
      cooldowns: new KeyCooldownTracker(),
      fetchUpstream
    })
    expect(r1.cacheControlStripped).toBe(true)
    expect(seenBodies).toHaveLength(2)
    expect(seenBodies[0]).toContain('cache_control')
    expect(seenBodies[1]).not.toContain('cache_control')
    expect(await r1.response.text()).toContain('clean-retry')

    // Subsequent call to the same endpoint+model proactively strips cache_control on attempt 1!
    seenBodies.length = 0
    const r2 = await dispatchWithKeyFailover({
      provider,
      keys: [{ keyId: 'k1', label: 'k1', secret: keySecret }],
      url: 'https://cc-relay.example.com/v1/chat/completions',
      method: 'POST',
      extraHeaders: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: payload,
      cooldowns: new KeyCooldownTracker(),
      fetchUpstream
    })
    expect(seenBodies).toHaveLength(1)
    expect(seenBodies[0]).not.toContain('cache_control')
    expect(await r2.response.text()).toContain('clean-retry')
  })

  it('replays healthy HTTP 200 SSE streams losslessly without dropping the peeked first frame', async () => {
    const keySecret = ['sk', 'cc', 'healthy', '4444'].join('-')
    let calls = 0
    const payload = Buffer.from(
      JSON.stringify({
        model: 'claude-sonnet-4',
        stream: true,
        messages: [{ role: 'user', content: 'hi', cache_control: { type: 'ephemeral' } }]
      }),
      'utf8'
    )
    const r = await dispatchWithKeyFailover({
      provider,
      keys: [{ keyId: 'k1', label: 'k1', secret: keySecret }],
      url: 'https://healthy-sse.example.com/v1/chat/completions',
      method: 'POST',
      body: payload,
      cooldowns: new KeyCooldownTracker(),
      fetchUpstream: async () => {
        calls += 1
        return new Response(
          'data: {"id":"1","choices":[{"delta":{"content":"FIRST_CHUNK"}}]}\n\ndata: {"id":"1","choices":[{"delta":{"content":"SECOND_CHUNK"}}]}\n\n',
          { status: 200, headers: { 'content-type': 'text/event-stream' } }
        )
      }
    })
    expect(calls).toBe(1)
    expect(r.cacheControlStripped).toBeUndefined()
    const body = await r.response.text()
    expect(body).toContain('FIRST_CHUNK')
    expect(body).toContain('SECOND_CHUNK')
  })
})

describe('W1-03 Bilingual (EN + ZH) quota/rate-limit resetAt time parser & 429 cooldown integration', () => {
  // Fixed reference: 2026-12-26 12:00:00 UTC+8 (= 2026-12-26T04:00:00.000Z)
  const now = Date.parse('2026-12-26T04:00:00.000Z')
  const zhOpts = { defaultUtcOffsetMinutes: 480 }

  it('accurately parses Chinese & English relative, clock, IANA TZ, ISO, Unix, and HTTP-date reset hints', () => {
    // Chinese clock same day: "请于 14:30 后重试" at 12:00 UTC+8 => 14:30 UTC+8 (06:30Z, +2.5h)
    const zhSameDay = parseBilingualRateLimitResetAt('请求受限，请于 14:30 后重试', now, zhOpts)
    expect(zhSameDay?.resetAtIso).toBe('2026-12-26T06:30:00.000Z')
    expect(zhSameDay?.delayMs).toBe(150 * 60_000)

    // Chinese clock already passed today: "请于 10:30 后重试" at 12:00 UTC+8 => tomorrow 10:30 UTC+8
    const zhNextDay = parseBilingualRateLimitResetAt('额度已用完，请于 10:30 后重试', now, zhOpts)
    expect(zhNextDay?.resetAtIso).toBe('2026-12-27T02:30:00.000Z')

    // Chinese relative durations: "5 分钟后重试", "2小时15分钟后重试"
    const zh5m = parseBilingualRateLimitResetAt('请求过于频繁，5 分钟后重试', now, zhOpts)
    expect(zh5m?.delayMs).toBe(5 * 60_000)
    expect(zh5m?.source).toBe('relative_zh')

    const zh2h15m = parseBilingualRateLimitResetAt('请于 2小时15分钟后重试', now, zhOpts)
    expect(zh2h15m?.delayMs).toBe(135 * 60_000)

    // Chinese explicit tomorrow & full date
    const zhTomorrow = parseBilingualRateLimitResetAt('请于明天 08:30 后重试', now, zhOpts)
    expect(zhTomorrow?.resetAtIso).toBe('2026-12-27T00:30:00.000Z')
    const zhFullDate = parseBilingualRateLimitResetAt('将于 2026年12月26日 18:45 重置', now, zhOpts)
    expect(zhFullDate?.resetAtIso).toBe('2026-12-26T10:45:00.000Z')

    // English relative hints: "resets in 2m30s", "try again in 90 seconds"
    const en2m30s = parseBilingualRateLimitResetAt('Rate limit reached, resets in 2m30s.', now)
    expect(en2m30s?.delayMs).toBe(150_000)
    const en90s = parseBilingualRateLimitResetAt('Too many requests, try again in 90 seconds.', now)
    expect(en90s?.delayMs).toBe(90_000)

    // English UTC offset & IANA timezone
    const enUtc8 = parseBilingualRateLimitResetAt('Usage limit: try again before 18:00 UTC+8', now)
    expect(enUtc8?.resetAtIso).toBe('2026-12-26T10:00:00.000Z')
    const enIana = parseBilingualRateLimitResetAt('resets 11:30am (America/Los_Angeles)', now)
    // Dec 26 is PST (UTC-8): 11:30 PST = 19:30 UTC same day (since 04:00Z is Dec 25 20:00 PST, next 11:30am is Dec 26 19:30Z).
    expect(enIana?.resetAtIso).toBe('2026-12-26T19:30:00.000Z')

    // Unix epoch, ISO-8601, and HTTP-date in both header & body parsers
    const unixSec = 1_798_260_000
    expect(parseRateLimitResetAt(String(unixSec), now)).toBe(unixSec * 1_000)
    expect(parseRateLimitResetAt('2026-12-26T05:00:00Z', now)).toBe(Date.parse('2026-12-26T05:00:00Z'))
    expect(parseRateLimitResetAt('Sat, 26 Dec 2026 05:30:00 GMT', now)).toBe(
      Date.parse('2026-12-26T05:30:00.000Z')
    )
    expect(parseRateLimitResetAtFromText('{"reset_at": 1798260000}', now)).toBe(unixSec * 1_000)
    expect(parseRateLimitResetAtFromText('Retry until Sat, 26 Dec 2026 05:30:00 GMT', now)).toBe(
      Date.parse('2026-12-26T05:30:00.000Z')
    )

    const hdrSnap = parseOfficialRateLimitHeaders(
      new Headers({
        'x-ratelimit-remaining-requests': '0',
        'x-ratelimit-reset-requests': 'Sat, 26 Dec 2026 04:02:00 GMT'
      }),
      now
    )
    expect(hdrSnap?.preemptiveCooldownMs).toBe(120_000)
  })

  it('uses bilingual 429 response body resetAt hint for key cooldown when Retry-After header is missing', async () => {
    const cooldowns = new KeyCooldownTracker()
    const key1 = ['sk', 'zh', 'rl', '1111'].join('-')
    const key2 = ['sk', 'zh', 'rl', '2222'].join('-')
    const res = await dispatchWithKeyFailover({
      provider: {
        id: 'p-zh-rl',
        label: 'ZH Relay',
        presetId: 'custom',
        protocol: 'openai-chat',
        baseUrl: 'https://zh-relay.example.com/v1',
        authHeaderMode: 'bearer',
        enabled: true,
        keys: [],
        models: [{ id: 'm1' }],
        failover: { cooldownMs: 15_000, maxAttempts: 2 },
        createdAt: 1,
        updatedAt: 1
      },
      keys: [
        { keyId: 'k1', label: 'k1', secret: key1 },
        { keyId: 'k2', label: 'k2', secret: key2 }
      ],
      url: 'https://zh-relay.example.com/v1/chat/completions',
      method: 'POST',
      body: Buffer.from(JSON.stringify({ model: 'm1', messages: [] }), 'utf8'),
      cooldowns,
      fetchUpstream: async (req) => {
        if ((req.headers.authorization ?? '').includes(key1)) {
          return new Response(
            JSON.stringify({ error: { message: '请求过于频繁，请于 5 分钟后重试' } }),
            { status: 429, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
    })
    expect(res.response.status).toBe(200)
    expect(res.usedKeyId).toBe('k2')
    const rem = cooldowns.cooldownRemainingMs('p-zh-rl', 'k1')
    expect(rem).toBeGreaterThan(240_000)
    expect(rem).toBeLessThanOrEqual(300_000)
  })
})

describe('W1-03 Fixes: P1-8 Keepalive Tap, P1-9 Loopback Fallback, P1-10 cache_control, P1-11 TZ/Date, P2-6 Key Loop', () => {
  const provider = {
    id: 'p-fix-relay',
    label: 'Fix Relay',
    presetId: 'custom' as const,
    protocol: 'openai-chat' as const,
    baseUrl: 'https://fix-relay.example.com/v1',
    authHeaderMode: 'bearer' as const,
    enabled: true,
    keys: [],
    models: [{ id: 'm1' }],
    failover: { cooldownMs: 30_000, maxAttempts: 2 },
    createdAt: 1,
    updatedAt: 1
  }

  it('[P1-8] handles 0-byte chunks without hanging, avoids mid-line : & nested ping false positives, and cancels pre-start stream cleanly', async () => {
    const encoder = new TextEncoder()
    let keepaliveHits = 0
    const hugePayload = `${'a'.repeat(70_000)}:not-a-comment-after-64k`
    const src = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(0)) // 0-byte chunk MUST NOT hang!
        controller.enqueue(encoder.encode(`data: {"id":"1","choices":[{"delta":{"content":"${hugePayload}"}}]}\n\n`))
        controller.enqueue(encoder.encode('data: {"id":"1","choices":[{"delta":{"content":"Example {\\"type\\":\\"ping\\"}"}}]}\n\n'))
        controller.enqueue(encoder.encode(': real-keepalive\n\n'))
        controller.enqueue(encoder.encode('data: {"type":"ping"}\n\n'))
        controller.close()
      }
    })
    const tapped = tapSseKeepaliveFrames(src, () => {
      keepaliveHits += 1
    })
    const text = await new Response(tapped).text()
    expect(text).toContain(': real-keepalive')
    expect(keepaliveHits).toBe(2) // ONLY `: real-keepalive` and top-level `{"type":"ping"}`!

    // Pre-start abort on streamIrInProcess cleanly cancels upstream ReadableStream (never blocked by locked body).
    const store = makeStore()
    await store.upsertProvider({
      id: 'p-prestart',
      presetId: 'custom',
      label: 'PreStart',
      protocol: 'openai-chat',
      baseUrl: 'https://prestart.example.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'm1' }]
    })
    await store.addProviderKey('p-prestart', { label: 'k1', secret: ['sk', 'pre', 'start', '1111'].join('-') })
    let cancelled = false
    const svc = new ModelFabricRuntimeService(store, {
      fetchUpstream: async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start() {},
            cancel() {
              cancelled = true
            }
          }),
          { status: 200, headers: { 'content-type': 'text/event-stream' } }
        )
    })
    try {
      const ac = new AbortController()
      const stream = await svc.streamIr(
        {
          sessionId: 'sess-prestart',
          agent: 'pelago-direct',
          selection: { providerId: 'p-prestart', modelId: 'm1' },
          signal: ac.signal
        },
        baseIr('hi', true)
      )
      // Abort BEFORE calling stream.events.next()!
      ac.abort(new Error('pre-start-abort'))
      await new Promise((r) => setTimeout(r, 20))
      expect(cancelled).toBe(true)
      await stream.events.return(undefined)
    } finally {
      svc.close()
    }
  })

  it('[P1-9] loopback gateway proxy folds same-protocol streaming-fallback JSON into text/event-stream SSE frames', async () => {
    const store = makeStore()
    await store.upsertProvider({
      id: 'p-gw-fb',
      presetId: 'custom',
      label: 'GW Fallback',
      protocol: 'openai-chat',
      baseUrl: 'https://gw-fb.example.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'm-fb' }]
    })
    await store.addProviderKey('p-gw-fb', { label: 'k1', secret: ['sk', 'gw', 'fb', '5555'].join('-') })
    const svc = new ModelFabricRuntimeService(store, {
      fetchUpstream: async (req) => {
        const body = JSON.parse(Buffer.from(req.body ?? []).toString('utf8')) as { stream?: boolean }
        if (body.stream === true) {
          return new Response(
            JSON.stringify({ error: { message: 'Streaming is not supported for this model.' } }),
            { status: 400, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response(
          JSON.stringify({
            id: 'chatcmpl_gw_fb',
            model: 'm-fb',
            choices: [{ index: 0, message: { role: 'assistant', content: 'Loopback SSE folded!' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 5 }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
    })
    try {
      const grant = await svc.gateway.grantSession({
        sessionId: 'sess-gw-fb',
        agent: 'codex',
        providerId: 'p-gw-fb',
        modelId: 'm-fb'
      })
      const httpRes = await fetch(`${grant.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${grant.token}`,
          'content-type': 'application/json',
          accept: 'text/event-stream'
        },
        body: JSON.stringify({ model: 'm-fb', stream: true, messages: [{ role: 'user', content: 'hi' }] })
      })
      expect(httpRes.status).toBe(200)
      expect(httpRes.headers.get('content-type')).toContain('text/event-stream')
      const sseBody = await httpRes.text()
      expect(sseBody).toContain('data: ')
      expect(sseBody).toContain('Loopback SSE folded!')
      expect(sseBody).toContain('data: [DONE]')
    } finally {
      svc.close()
    }
  })

  it('[P1-10 & P2-6] strips top-level/nested cache_control, ignores "error": null, never retries 401/403/429, and refreshes prepared per key', async () => {
    const key1 = ['sk', 'cc', 'fix', '1111'].join('-')
    const key2 = ['sk', 'cc', 'fix', '2222'].join('-')

    // 1. Top-level + nested cache_control stripped cleanly on HTTP 200 SSE rejection!
    const topNestedPayload = Buffer.from(
      JSON.stringify({
        model: 'm1',
        stream: true,
        cache_control: { type: 'ephemeral' },
        input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi', cache_control: { type: 'ephemeral' } }] }]
      }),
      'utf8'
    )
    const seen1: string[] = []
    const rTop = await dispatchWithKeyFailover({
      provider,
      keys: [{ keyId: 'k1', label: 'k1', secret: key1 }],
      url: 'https://fix-relay.example.com/v1/responses',
      method: 'POST',
      body: topNestedPayload,
      cooldowns: new KeyCooldownTracker(),
      fetchUpstream: async (req) => {
        const raw = Buffer.from(req.body ?? []).toString('utf8')
        seen1.push(raw)
        if (raw.includes('cache_control')) {
          return new Response('data: {"error":{"message":"top-level cache_control unsupported"}}\n\n', {
            status: 200,
            headers: { 'content-type': 'text/event-stream' }
          })
        }
        return new Response('data: {"id":"ok","choices":[{"delta":{"content":"stripped-all"}}]}\n\n', {
          status: 200,
          headers: { 'content-type': 'text/event-stream' }
        })
      }
    })
    expect(rTop.cacheControlStripped).toBe(true)
    expect(seen1).toHaveLength(2)
    expect(seen1[1]).not.toContain('cache_control')
    expect(await rTop.response.text()).toContain('stripped-all')

    // 2. `"error": null` in normal SSE chunk MUST NOT trigger retry or double-billing!
    let nullErrCalls = 0
    const rNullErr = await dispatchWithKeyFailover({
      provider,
      keys: [{ keyId: 'k1', label: 'k1', secret: key1 }],
      url: 'https://null-err.example.com/v1/chat/completions',
      method: 'POST',
      body: Buffer.from(
        JSON.stringify({ model: 'm-ok', stream: true, cache_control: { type: 'ephemeral' }, messages: [] }),
        'utf8'
      ),
      cooldowns: new KeyCooldownTracker(),
      fetchUpstream: async () => {
        nullErrCalls += 1
        return new Response(
          'data: {"id":"1","error":null,"choices":[{"delta":{"content":"Use cache_control carefully."}}]}\n\n',
          { status: 200, headers: { 'content-type': 'text/event-stream' } }
        )
      }
    })
    expect(nullErrCalls).toBe(1)
    expect(rNullErr.cacheControlStripped).toBeUndefined()
    expect(isCacheControlRefused('https://null-err.example.com/v1/chat/completions', 'm-ok')).toBe(false)
    expect(await rNullErr.response.text()).toContain('Use cache_control carefully.')

    // 3. HTTP 401/403/429 mentioning cache_control MUST NEVER retry or poison cache!
    for (const status of [401, 403, 429]) {
      let authCalls = 0
      const url = `https://no-poison-${status}.example.com/v1/chat/completions`
      const rAuth = await dispatchWithKeyFailover({
        provider,
        keys: [{ keyId: 'k1', label: 'k1', secret: key1 }],
        url,
        method: 'POST',
        body: Buffer.from(
          JSON.stringify({ model: 'm-auth', stream: true, cache_control: { type: 'ephemeral' }, messages: [] }),
          'utf8'
        ),
        cooldowns: new KeyCooldownTracker(),
        fetchUpstream: async () => {
          authCalls += 1
          return new Response(JSON.stringify({ error: { message: `denied near cache_control (${status})` } }), {
            status,
            headers: { 'content-type': 'application/json' }
          })
        }
      })
      expect(authCalls).toBe(1)
      expect(rAuth.response.status).toBe(status)
      expect(isCacheControlRefused(url, 'm-auth')).toBe(false)
    }

    // 4. [P2-6] Key 1 discovers cache_control refusal then hits 429 -> Key 2 starts directly WITHOUT cache_control!
    const key2Bodies: string[] = []
    const rKeyLoop = await dispatchWithKeyFailover({
      provider,
      keys: [
        { keyId: 'k1', label: 'k1', secret: key1 },
        { keyId: 'k2', label: 'k2', secret: key2 }
      ],
      url: 'https://key-loop.example.com/v1/chat/completions',
      method: 'POST',
      body: Buffer.from(
        JSON.stringify({ model: 'm-kl', stream: true, cache_control: { type: 'ephemeral' }, messages: [] }),
        'utf8'
      ),
      cooldowns: new KeyCooldownTracker(),
      fetchUpstream: async (req) => {
        const raw = Buffer.from(req.body ?? []).toString('utf8')
        if ((req.headers.authorization ?? '').includes(key1)) {
          if (raw.includes('cache_control')) {
            return new Response(JSON.stringify({ error: { message: 'cache_control rejected' } }), { status: 400 })
          }
          return new Response(JSON.stringify({ error: { message: 'rate limit' } }), { status: 429 })
        }
        key2Bodies.push(raw)
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
    })
    expect(rKeyLoop.usedKeyId).toBe('k2')
    expect(key2Bodies).toHaveLength(1)
    expect(key2Bodies[0]).not.toContain('cache_control')
  })

  it('[P1-11] fixes all 6 bilingual resetAt date/TZ/regex edge cases', () => {
    const now = Date.parse('2026-12-26T04:00:00.000Z')
    const utcPlus8 = { defaultUtcOffsetMinutes: 480 }

    // 1. Prefixed ISO with Z MUST stay UTC (not shifted by 8 hours!)
    const prefixedIsoZ = parseBilingualRateLimitResetAt('Rate limit resets at 2026-12-26T05:00:00Z', now, utcPlus8)
    expect(prefixedIsoZ?.resetAtIso).toBe('2026-12-26T05:00:00.000Z')

    // 2. Global /g relative regexes skip preceding non-digit phrases!
    expect(
      parseBilingualRateLimitResetAt('Please wait while checking quota, then try again in 5 minutes.', now)?.delayMs
    ).toBe(5 * 60_000)
    expect(
      parseBilingualRateLimitResetAt('请求失败后重试，请在 3 分钟后重试', now, utcPlus8)?.delayMs
    ).toBe(3 * 60_000)
    expect(
      parseBilingualRateLimitResetAt('稍候查询配额中，请等待 45 秒', now, utcPlus8)?.delayMs
    ).toBe(45_000)

    // 3. Negative zero-hour offset (-00:30) keeps negative sign (+30 min in UTC, NOT -30 min!)
    expect(
      parseBilingualRateLimitResetAt('Resets at 2026-12-26T05:00:00-00:30', now, utcPlus8)?.resetAtIso
    ).toBe('2026-12-26T05:30:00.000Z')
    expect(
      parseBilingualRateLimitResetAt('Try again at 10:00 UTC-0:30', now)?.resetAtIso
    ).toBe('2026-12-26T10:30:00.000Z')

    // 4. Invalid calendar dates (Feb 31) rejected instead of rolling over to Mar 3!
    expect(parseBilingualRateLimitResetAt('Resets at 2026-02-31T10:00:00Z', now)).toBeNull()
    expect(parseBilingualRateLimitResetAt('将于 2026年2月31日 10:00 重置', now, utcPlus8)).toBeNull()
    expect(parseBilingualRateLimitResetAt('Retry until Sat, 31 Feb 2026 10:00:00 GMT', now)).toBeNull()

    // 5. CST disambiguation: English CST = UTC-6; Chinese context CST = UTC+8!
    expect(
      parseBilingualRateLimitResetAt('Rate limit resets 2026/12/26 14:30 CST', now)?.resetAtIso
    ).toBe('2026-12-26T20:30:00.000Z')
    expect(
      parseBilingualRateLimitResetAt('请于 2026/12/26 14:30 CST 重试', now, utcPlus8)?.resetAtIso
    ).toBe('2026-12-26T06:30:00.000Z')

    // 6. DST spring-forward nonexistent wall clock shifts FORWARD (03:30 EDT = 07:30Z), NEVER backwards (01:30 EST = 06:30Z)!
    const springForward = zonedClockToMs(2026, 3, 8, 2, 30, 'America/New_York')
    expect(springForward).toBe(Date.parse('2026-03-08T07:30:00.000Z'))
  })
})
