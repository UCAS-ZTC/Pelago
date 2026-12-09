// End-to-end invariant tests for the 4x4 hub-and-spoke streaming & non-stream protocol bridge.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  _resetSecretStoreForTests,
  setSecretStore,
  type SecretStore
} from '../../shared/secure-storage/secret-store'
import { GEMINI_SKIP_THOUGHT_SIGNATURE } from './model-fabric-gemini-request-codec'
import {
  ModelFabricLoopbackGateway,
  type ModelFabricUsageRecord
} from './model-fabric-loopback-gateway'
import { createModelFabricProviderStore } from './model-fabric-provider-store'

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

function parseSseFrames(raw: string): { event?: string; data: string }[] {
  const out: { event?: string; data: string }[] = []
  for (const chunk of raw.split(/\r?\n\r?\n/)) {
    const lines = chunk.split(/\r?\n/).filter(Boolean)
    if (lines.length === 0) {
      continue
    }
    let event: string | undefined
    const dataLines: string[] = []
    for (const line of lines) {
      if (line.startsWith('event:')) {
        event = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim())
      }
    }
    if (dataLines.length > 0) {
      out.push({ event, data: dataLines.join('\n') })
    }
  }
  return out
}

describe('ModelFabric 4x4 hub-and-spoke SSE & non-stream bridge', () => {
  let dir: string
  let gateway: ModelFabricLoopbackGateway
  let usageLog: ModelFabricUsageRecord[]
  const closers: (() => Promise<void>)[] = []

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pelago-mf-4x4-'))
    setSecretStore(fakeSecretStore())
    usageLog = []
  })

  afterEach(async () => {
    gateway?.close()
    await Promise.all(closers.splice(0).map((fn) => fn()))
    _resetSecretStoreForTests()
    await rm(dir, { recursive: true, force: true })
  })

  it('streams claude -> gemini with 2-turn thoughtSignature cache and claude -> responses tool calls', async () => {
    const seenGeminiBodies: Record<string, unknown>[] = []
    const gemUp = await startMockUpstream((req, body, res) => {
      seenGeminiBodies.push(JSON.parse(body))
      expect(req.url).toContain('/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse')
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      if (seenGeminiBodies.length === 1) {
        res.write(
          `data: ${JSON.stringify({
            responseId: 'g1',
            modelVersion: 'gemini-2.5-pro',
            candidates: [
              {
                index: 0,
                content: {
                  role: 'model',
                  parts: [
                    { thought: true, text: 'plan', thoughtSignature: 'sig-thought-1' },
                    {
                      functionCall: { id: 'fc_1', name: 'lookup', args: { q: 'pelago' } },
                      thoughtSignature: 'sig-call-abc'
                    }
                  ]
                },
                finishReason: 'STOP'
              }
            ],
            usageMetadata: {
              promptTokenCount: 120,
              cachedContentTokenCount: 20,
              candidatesTokenCount: 15,
              thoughtsTokenCount: 30
            }
          })}\n\n`
        )
      } else {
        res.write(
          `data: ${JSON.stringify({
            responseId: 'g2',
            modelVersion: 'gemini-2.5-pro',
            candidates: [
              {
                index: 0,
                content: { role: 'model', parts: [{ text: 'done' }] },
                finishReason: 'STOP'
              }
            ],
            usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 5 }
          })}\n\n`
        )
      }
      res.end()
    })
    closers.push(gemUp.close)

    const store = createModelFabricProviderStore({ dataDir: dir })
    await store.upsertProvider({
      id: 'gem',
      label: 'Gemini',
      presetId: 'gemini',
      protocol: 'gemini',
      baseUrl: gemUp.url,
      authHeaderMode: 'x-goog-api-key',
      enabled: true
    })
    await store.addProviderKey('gem', { label: 'k', secret: 'AIza-test-key' })
    gateway = new ModelFabricLoopbackGateway(store, {
      onUsage: (rec) => {
        usageLog.push(rec)
      }
    })
    const grant = await gateway.grantSession({
      sessionId: 's1',
      agent: 'claude',
      providerId: 'gem',
      modelId: 'gemini-2.5-pro'
    })

    // Turn 1: Gemini returns a signed functionCall -> Claude SSE gets sequential blocks & caches sig-call-abc
    const r1 = await fetch(`${grant.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': grant.token, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-sonnet-4',
        stream: true,
        messages: [{ role: 'user', content: 'search pelago' }],
        tools: [
          {
            name: 'lookup',
            input_schema: { type: 'object', properties: { q: { type: 'string' } } }
          }
        ]
      })
    })
    expect(r1.status).toBe(200)
    const frames1 = parseSseFrames(await r1.text())
    const startedIndices = frames1
      .filter((f) => f.event === 'content_block_start')
      .map((f) => JSON.parse(f.data).index)
    expect(startedIndices).toEqual([0, 1])
    expect(
      frames1.some(
        (f) => f.event === 'message_delta' && JSON.parse(f.data).delta.stop_reason === 'tool_use'
      )
    ).toBe(true)
    expect(usageLog[0]?.usage).toEqual({
      inputTokens: 100,
      outputTokens: 45,
      cacheReadTokens: 20,
      cacheCreationTokens: 0
    })

    // Turn 2: Claude replays fc_1 without Gemini signature; gateway restores cached sig-call-abc
    const r2 = await fetch(`${grant.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': grant.token, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-sonnet-4',
        stream: true,
        messages: [
          { role: 'user', content: 'search pelago' },
          {
            role: 'assistant',
            content: [{ type: 'tool_use', id: 'fc_1', name: 'lookup', input: { q: 'pelago' } }]
          },
          { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'fc_1', content: 'hit' }] }
        ]
      })
    })
    expect(r2.status).toBe(200)
    await r2.text()
    const replayContents = seenGeminiBodies[1]?.contents as {
      role: string
      parts: Record<string, unknown>[]
    }[]
    expect(replayContents[1]?.parts[0]?.thoughtSignature).toBe('sig-call-abc')
    expect(replayContents[1]?.parts[0]?.thoughtSignature).not.toBe(GEMINI_SKIP_THOUGHT_SIGNATURE)

    // Cross-protocol synthetic count_tokens works without touching upstream
    const countRes = await fetch(`${grant.baseUrl}/v1/messages/count_tokens`, {
      method: 'POST',
      headers: { 'x-api-key': grant.token, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-sonnet-4',
        messages: [{ role: 'user', content: 'hello world' }]
      })
    })
    expect(countRes.status).toBe(200)
    expect((await countRes.json()).input_tokens).toBeGreaterThan(0)
    expect(seenGeminiBodies).toHaveLength(2)
  })

  it('streams codex -> anthropic with buffered custom_tool_call unwrapping and 501 /v1/responses/compact', async () => {
    let seenAnthropicReq: Record<string, unknown> | null = null
    const anthUp = await startMockUpstream((_req, body, res) => {
      seenAnthropicReq = JSON.parse(body)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(
        `event: message_start\ndata: ${JSON.stringify({
          type: 'message_start',
          message: {
            id: 'm_1',
            model: 'claude-sonnet-4',
            usage: { input_tokens: 50, cache_read_input_tokens: 10 }
          }
        })}\n\n`
      )
      res.write(
        `event: content_block_start\ndata: ${JSON.stringify({
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'tool_use', id: 'toolu_patch', name: 'apply_patch', input: {} }
        })}\n\n`
      )
      res.write(
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'input_json_delta', partial_json: '{"input":"*** Begin' }
        })}\n\n`
      )
      res.write(
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'input_json_delta', partial_json: ' Patch\\n+hi"}' }
        })}\n\n`
      )
      res.write(
        `event: content_block_stop\ndata: ${JSON.stringify({ type: 'content_block_stop', index: 0 })}\n\n`
      )
      res.write(
        `event: message_delta\ndata: ${JSON.stringify({
          type: 'message_delta',
          delta: { stop_reason: 'tool_use' },
          usage: { output_tokens: 12 }
        })}\n\n`
      )
      res.write(`event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`)
      res.end()
    })
    closers.push(anthUp.close)

    const store = createModelFabricProviderStore({ dataDir: dir })
    await store.upsertProvider({
      id: 'anth',
      label: 'Anthropic',
      presetId: 'anthropic',
      protocol: 'anthropic-messages',
      baseUrl: anthUp.url,
      authHeaderMode: 'x-api-key',
      enabled: true
    })
    await store.addProviderKey('anth', { label: 'k', secret: 'sk-ant-test' })
    gateway = new ModelFabricLoopbackGateway(store)
    const grant = await gateway.grantSession({
      sessionId: 's2',
      agent: 'codex',
      providerId: 'anth',
      modelId: 'claude-sonnet-4'
    })

    const compactRes = await fetch(`${grant.baseUrl}/v1/responses/compact`, {
      method: 'POST',
      headers: { authorization: `Bearer ${grant.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-5', input: [] })
    })
    expect(compactRes.status).toBe(501)

    const res = await fetch(`${grant.baseUrl}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${grant.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-5',
        store: false,
        stream: true,
        input: [{ role: 'user', content: 'patch file' }],
        tools: [{ type: 'custom', name: 'apply_patch', description: 'Apply patch' }]
      })
    })
    expect(res.status).toBe(200)
    expect((seenAnthropicReq as { tools?: { name: string }[] } | null)?.tools?.[0]?.name).toBe(
      'apply_patch'
    )

    const frames = parseSseFrames(await res.text())
    const doneInput = frames.find((f) => f.event === 'response.custom_tool_call_input.done')
    expect(doneInput).toBeDefined()
    expect(JSON.parse(doneInput!.data).input).toBe('*** Begin Patch\n+hi')
    const completed = frames.find((f) => f.event === 'response.completed')
    const completedPayload = JSON.parse(completed!.data)
    expect(completedPayload.response.output[0]).toMatchObject({
      type: 'custom_tool_call',
      call_id: 'toolu_patch',
      name: 'apply_patch',
      input: '*** Begin Patch\n+hi'
    })
    expect(completedPayload.response.usage.input_tokens).toBe(60)
    expect(completedPayload.response.usage.input_tokens_details.cached_tokens).toBe(10)
  })

  it('serializes interleaved parallel & zero-arg OpenAI tool calls for Anthropic SSE and handles antigravity -> openai-chat', async () => {
    const oaiUp = await startMockUpstream((_req, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const chunks = [
        {
          id: 'c1',
          model: 'deepseek-chat',
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_a',
                    type: 'function',
                    function: { name: 'alpha', arguments: '{"x":' }
                  },
                  {
                    index: 1,
                    id: 'call_b',
                    type: 'function',
                    function: { name: 'zero_arg', arguments: '' }
                  }
                ]
              },
              finish_reason: null
            }
          ]
        },
        {
          id: 'c1',
          model: 'deepseek-chat',
          choices: [
            {
              index: 0,
              delta: { tool_calls: [{ index: 0, function: { arguments: '1}' } }] },
              finish_reason: null
            }
          ]
        },
        {
          id: 'c1',
          model: 'deepseek-chat',
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
          usage: { prompt_tokens: 30, completion_tokens: 8 }
        }
      ]
      for (const c of chunks) {
        res.write(`data: ${JSON.stringify(c)}\n\n`)
      }
      res.write('data: [DONE]\n\n')
      res.end()
    })
    closers.push(oaiUp.close)

    const store = createModelFabricProviderStore({ dataDir: dir })
    await store.upsertProvider({
      id: 'ds',
      label: 'DeepSeek',
      presetId: 'deepseek',
      protocol: 'openai-chat',
      baseUrl: oaiUp.url,
      authHeaderMode: 'bearer',
      enabled: true
    })
    await store.addProviderKey('ds', { label: 'k', secret: 'sk-ds-test' })
    gateway = new ModelFabricLoopbackGateway(store)

    // Anthropic sequential block invariant (never two open blocks at once, zero-arg synthesizes `{}`)
    const claudeGrant = await gateway.grantSession({
      sessionId: 's3',
      agent: 'claude',
      providerId: 'ds',
      modelId: 'deepseek-chat'
    })
    const cRes = await fetch(`${claudeGrant.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': claudeGrant.token, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-sonnet-4',
        stream: true,
        messages: [{ role: 'user', content: 'run both' }]
      })
    })
    const cFrames = parseSseFrames(await cRes.text())
    const lifecycle: string[] = []
    const jsonByIdx = new Map<number, string>()
    for (const f of cFrames) {
      if (f.event === 'content_block_start') {
        const idx = JSON.parse(f.data).index as number
        lifecycle.push(`start:${idx}`)
        jsonByIdx.set(idx, '')
      } else if (f.event === 'content_block_delta') {
        const d = JSON.parse(f.data)
        if (d.delta?.type === 'input_json_delta') {
          jsonByIdx.set(d.index, (jsonByIdx.get(d.index) ?? '') + d.delta.partial_json)
        }
      } else if (f.event === 'content_block_stop') {
        lifecycle.push(`stop:${JSON.parse(f.data).index}`)
      }
    }
    expect(lifecycle).toEqual(['start:0', 'stop:0', 'start:1', 'stop:1'])
    expect(jsonByIdx.get(0)).toBe('{"x":1}')
    expect(jsonByIdx.get(1)).toBe('{}')

    // Gemini client -> OpenAI Chat emits complete functionCall objects & handles synthetic :countTokens
    const agyGrant = await gateway.grantSession({
      sessionId: 's4',
      agent: 'antigravity',
      providerId: 'ds',
      modelId: 'deepseek-chat'
    })
    const ctRes = await fetch(`${agyGrant.baseUrl}/v1beta/models/gemini-2.5-pro:countTokens`, {
      method: 'POST',
      headers: { 'x-goog-api-key': agyGrant.token, 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hello' }] }] })
    })
    expect(ctRes.status).toBe(200)
    expect((await ctRes.json()).totalTokens).toBeGreaterThan(0)

    const gRes = await fetch(
      `${agyGrant.baseUrl}/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse`,
      {
        method: 'POST',
        headers: { 'x-goog-api-key': agyGrant.token, 'content-type': 'application/json' },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'run both' }] }] })
      }
    )
    expect(gRes.status).toBe(200)
    const gFrames = parseSseFrames(await gRes.text()).map((f) => JSON.parse(f.data))
    const calls = gFrames
      .flatMap((g) => g.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => p.functionCall)
    expect(calls.map((c) => c.functionCall)).toEqual([
      { id: 'call_a', name: 'alpha', args: { x: 1 } },
      { id: 'call_b', name: 'zero_arg', args: {} }
    ])
    // Never invent fake thoughtSignature when upstream is not Gemini
    expect(calls.every((c) => c.thoughtSignature === undefined)).toBe(true)
  })

  it('normalizes cross-protocol errors, redacts in-band secrets, synthesizes SSE from JSON, and flags truncation', async () => {
    let mode: 'json-for-stream' | 'inband-secret' | 'upstream-429' | 'truncated' = 'json-for-stream'
    const opaqueKey = 'opaque-vault-token-99887766'
    const gemUp = await startMockUpstream((_req, _body, res) => {
      if (mode === 'json-for-stream') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            responseId: 'g-json',
            modelVersion: 'gemini-2.5-pro',
            candidates: [
              {
                index: 0,
                content: { role: 'model', parts: [{ text: 'from json' }] },
                finishReason: 'STOP'
              }
            ],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3 }
          })
        )
        return
      }
      if (mode === 'inband-secret') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(
          `data: ${JSON.stringify({ error: { code: 500, status: 'INTERNAL', message: `leaked ${opaqueKey}` } })}\n\n`
        )
        res.end()
        return
      }
      if (mode === 'upstream-429') {
        res.writeHead(429, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: `quota ${opaqueKey}` }
          })
        )
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(
        `data: ${JSON.stringify({
          responseId: 'g-trunc',
          candidates: [{ index: 0, content: { role: 'model', parts: [{ text: 'half' }] } }]
        })}\n\n`
      )
      res.end()
    })
    closers.push(gemUp.close)

    const store = createModelFabricProviderStore({ dataDir: dir })
    await store.upsertProvider({
      id: 'gem',
      label: 'Gemini',
      presetId: 'gemini',
      protocol: 'gemini',
      baseUrl: gemUp.url,
      authHeaderMode: 'x-goog-api-key',
      enabled: true
    })
    await store.addProviderKey('gem', { label: 'k', secret: opaqueKey })
    gateway = new ModelFabricLoopbackGateway(store)
    const codexGrant = await gateway.grantSession({
      sessionId: 's5',
      agent: 'codex',
      providerId: 'gem',
      modelId: 'gemini-2.5-pro'
    })

    // 1) Cross-protocol stream: true when upstream replies JSON -> synthesized Responses SSE
    const rJson = await fetch(`${codexGrant.baseUrl}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${codexGrant.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-5',
        store: false,
        stream: true,
        input: [{ role: 'user', content: 'hi' }]
      })
    })
    expect(rJson.status).toBe(200)
    expect(rJson.headers.get('content-type')).toContain('text/event-stream')
    const jsonFrames = parseSseFrames(await rJson.text())
    const done = jsonFrames.find((f) => f.event === 'response.completed')
    expect(JSON.parse(done!.data).response.output_text).toBe('from json')

    // 2) In-band Gemini error before response start -> Responses top-level { code, message, param } + secret redacted
    mode = 'inband-secret'
    const rErr = await fetch(`${codexGrant.baseUrl}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${codexGrant.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-5',
        store: false,
        stream: true,
        input: [{ role: 'user', content: 'hi' }]
      })
    })
    const errFrames = parseSseFrames(await rErr.text())
    expect(errFrames).toHaveLength(1)
    expect(errFrames[0]?.event).toBe('error')
    const errPayload = JSON.parse(errFrames[0]!.data)
    expect(errPayload.code).toBe('INTERNAL')
    expect(errPayload.param).toBeNull()
    expect(errPayload.message).not.toContain(opaqueKey)

    // 3) Cross-protocol 429 normalized to Anthropic envelope & secret redacted
    mode = 'upstream-429'
    const claudeGrant = await gateway.grantSession({
      sessionId: 's6',
      agent: 'claude',
      providerId: 'gem',
      modelId: 'gemini-2.5-pro'
    })
    const r429 = await fetch(`${claudeGrant.baseUrl}/v1/messages/`, {
      method: 'POST',
      headers: { 'x-api-key': claudeGrant.token, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-sonnet-4',
        messages: [{ role: 'user', content: 'hi' }]
      })
    })
    expect(r429.status).toBe(429)
    const body429 = await r429.json()
    expect(body429.type).toBe('error')
    expect(body429.error.message).not.toContain(opaqueKey)

    // 4) Premature stream truncation emits `response.incomplete` instead of `response.completed`
    mode = 'truncated'
    gateway.clearProviderCooldowns('gem')
    const rTrunc = await fetch(`${codexGrant.baseUrl}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${codexGrant.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-5',
        store: false,
        stream: true,
        input: [{ role: 'user', content: 'hi' }]
      })
    })
    const truncFrames = parseSseFrames(await rTrunc.text())
    expect(truncFrames.some((f) => f.event === 'response.incomplete')).toBe(true)
    expect(truncFrames.some((f) => f.event === 'response.completed')).toBe(false)

    // 5) Gemini dot-segment `%2e%2e` rejected cleanly
    const rTrav = await fetch(`${codexGrant.baseUrl}/v1beta/models/%2e%2e:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': codexGrant.token, 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [] })
    })
    expect(rTrav.status).toBe(403)
  })
})
