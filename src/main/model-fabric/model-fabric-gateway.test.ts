import {
  createServer,
  request as rawHttpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse
} from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PELAGO_ROUTE_GROUP_PROVIDER_ID } from '../../shared/model-fabric/model-fabric-routing-schemas'
import {
  _resetSecretStoreForTests,
  setSecretStore,
  type SecretStore
} from '../../shared/secure-storage/secret-store'
import {
  encodeIrToAnthropicRequest,
  parseAnthropicRequestToIr
} from './model-fabric-anthropic-request-codec'
import {
  ModelFabricLoopbackGateway,
  type ModelFabricUsageRecord
} from './model-fabric-loopback-gateway'
import { encodeIrToOpenAiChatRequest } from './model-fabric-openai-request-codec'
import { createGuardedUpstreamFetch } from './model-fabric-pinned-fetch'
import { mergeDiscoveredModels, probeModelFabricProvider } from './model-fabric-provider-probe'
import { createModelFabricProviderStore } from './model-fabric-provider-store'
import { StreamStalledError, readChunksWithStallWatch } from './model-fabric-sse-usage'

function fakeSecretStore(): SecretStore {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(plain, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8'),
    describeProtectionGap: () => null
  }
}

async function startMockServer(
  handler: (req: IncomingMessage, body: string, res: ServerResponse) => void
): Promise<{ server: Server; url: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.once('end', () => handler(req, Buffer.concat(chunks).toString('utf8'), res))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  const port = addr && typeof addr === 'object' ? addr.port : 0
  return {
    server,
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
  }
}

function sendRawHostRequest(
  port: number,
  path: string,
  headers: Record<string, string | string[]>
): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const req = rawHttpRequest({ host: '127.0.0.1', port, path, method: 'GET', headers }, (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.once('error', reject)
    req.end()
  })
}

describe('ModelFabricLoopbackGateway security, IR translation, failover & pass-through', () => {
  let dir: string
  let gateway: ModelFabricLoopbackGateway
  let usageLog: ModelFabricUsageRecord[]
  const servers: { close: () => Promise<void> }[] = []

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pelago-mf-gw-'))
    setSecretStore(fakeSecretStore())
    usageLog = []
  })

  afterEach(async () => {
    gateway?.close()
    while (servers.length > 0) {
      await servers.pop()!.close()
    }
    _resetSecretStoreForTests()
    await rm(dir, { recursive: true, force: true })
  })

  it('enforces all 4 loopback security locks, rejects pre-aborted signals cleanly & blocks 3xx redirects', async () => {
    const redir = await startMockServer((_req, _body, res) => {
      res.writeHead(302, { location: 'http://169.254.169.254/latest' })
      res.end()
    })
    servers.push(redir)

    const fetcher = createGuardedUpstreamFetch()
    const aborted = new AbortController()
    aborted.abort(new Error('already aborted'))
    await expect(
      fetcher({ url: `${redir.url}/v1/models`, method: 'GET', headers: {}, signal: aborted.signal })
    ).rejects.toThrow('already aborted')
    await expect(
      fetcher({ url: `${redir.url}/v1/models`, method: 'GET', headers: {} })
    ).rejects.toThrow('redirect')

    const store = createModelFabricProviderStore({ dataDir: dir })
    gateway = new ModelFabricLoopbackGateway(store)
    expect(gateway.isListening()).toBe(false)
    const grant = await gateway.grantSession({
      sessionId: 's1',
      agent: 'claude',
      providerId: 'local',
      modelId: 'deepseek-chat'
    })
    const port = Number(new URL(grant.baseUrl).port)

    expect(
      await sendRawHostRequest(port, '/v1/models', {
        host: `127.0.0.1:${port}`,
        origin: 'null',
        authorization: `Bearer ${grant.token}`
      })
    ).toBe(403)
    expect(
      await sendRawHostRequest(port, '/v1/models', {
        host: `evil.localhost:${port}`,
        authorization: `Bearer ${grant.token}`
      })
    ).toBe(403)
    expect(
      await sendRawHostRequest(port, '/v1/models', {
        host: `127.0.0.1:${port}`,
        authorization: `Bearer\t${grant.token}`
      })
    ).toBe(200)
    grant.revoke()
    expect(
      await sendRawHostRequest(port, '/v1/models', {
        host: `127.0.0.1:${port}`,
        authorization: `Bearer ${grant.token}`
      })
    ).toBe(401)
  })

  it('bridges Anthropic <-> OpenAI Chat SSE (sequential tool_use, R1 reasoning_content, uncached usage, thinking budget)', async () => {
    let seenUpstreamBody: Record<string, unknown> | null = null
    const mock = await startMockServer((req, body, res) => {
      if (req.url === '/v1/chat/completions') {
        seenUpstreamBody = JSON.parse(body) as Record<string, unknown>
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(
          `data: ${JSON.stringify({ id: 'c1', model: 'deepseek-reasoner', choices: [{ index: 0, delta: { reasoning_content: 'plan' }, finish_reason: null }] })}\n\n`
        )
        res.write(
          `data: ${JSON.stringify({ id: 'c1', model: 'deepseek-reasoner', choices: [{ index: 0, delta: { content: 'Hi' }, finish_reason: null }] })}\n\n`
        )
        // Interleaved parallel tool_calls with split tool name and 0-arg second call.
        res.write(
          `data: ${JSON.stringify({
            id: 'c1',
            model: 'deepseek-reasoner',
            choices: [
              {
                index: 0,
                delta: {
                  tool_calls: [
                    { index: 0, id: 'call_a', function: { name: 're' } },
                    { index: 1, id: 'call_b', function: { name: 'ls', arguments: '' } }
                  ]
                },
                finish_reason: null
              }
            ]
          })}\n\n`
        )
        res.write(
          `data: ${JSON.stringify({ id: 'c1', model: 'deepseek-reasoner', choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { name: 'ad', arguments: '{"p":"a.ts"}' } }] }, finish_reason: 'tool_calls' }] })}\n\n`
        )
        res.write(
          `data: ${JSON.stringify({ id: 'c1', model: 'deepseek-reasoner', choices: [], usage: { prompt_tokens: 1200, completion_tokens: 45, prompt_cache_hit_tokens: 900 } })}\n\n`
        )
        res.end('data: [DONE]\n\n')
      } else if (req.url === '/v1/messages') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(
          `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'pong' } })}\n\n`
        )
        res.write(
          `event: content_block_start\ndata: ${JSON.stringify({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu_1', name: 'ping', input: {} } })}\n\n`
        )
        res.write(
          `event: content_block_stop\ndata: ${JSON.stringify({ type: 'content_block_stop', index: 1 })}\n\n`
        )
        res.write(
          `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50 } })}\n\n`
        )
        res.end(`event: message_stop\ndata: {"type":"message_stop"}\n\n`)
      }
    })
    servers.push(mock)

    const store = createModelFabricProviderStore({ dataDir: dir })
    await store.upsertProvider({
      id: 'ds',
      label: 'DeepSeek',
      presetId: 'deepseek',
      protocol: 'openai-chat',
      baseUrl: `${mock.url}/v1`,
      authHeaderMode: 'bearer'
    })
    await store.addProviderKey('ds', { label: 'K1', secret: 'sk-ds-real-key-12345' })
    await store.upsertProvider({
      id: 'ant',
      label: 'Anthropic',
      presetId: 'anthropic',
      protocol: 'anthropic-messages',
      baseUrl: mock.url,
      authHeaderMode: 'x-api-key'
    })
    await store.addProviderKey('ant', { label: 'K1', secret: 'sk-ant-real-key-12345' })

    gateway = new ModelFabricLoopbackGateway(store, {
      onUsage: (u) => {
        usageLog.push(u)
      }
    })
    const g1 = await gateway.grantSession({
      sessionId: 's1',
      agent: 'claude',
      providerId: 'ds',
      modelId: 'deepseek-reasoner'
    })
    const r1 = await fetch(`${g1.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': g1.token },
      body: JSON.stringify({
        model: 'claude-sonnet-4-5',
        stream: true,
        messages: [
          { role: 'user', content: 'go' },
          {
            role: 'assistant',
            content: [
              { type: 'thinking', thinking: 'r1 step', signature: '' },
              { type: 'redacted_thinking', data: 'opaque' },
              { type: 'tool_use', id: 't1', name: 'a', input: {} }
            ]
          },
          { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] }
        ]
      })
    })
    const sse1 = await r1.text()
    expect(sse1).toContain('"name":"read"')
    expect(sse1).toContain('"name":"ls"')
    expect(sse1).toContain('"partial_json":"{}"')
    // Uncached input = 1200 - 900 = 300 (no double-counting cached tokens!).
    expect(usageLog[0]?.usage).toEqual({
      inputTokens: 300,
      outputTokens: 45,
      cacheReadTokens: 900,
      cacheCreationTokens: 0
    })
    const assistantSent = (
      seenUpstreamBody as unknown as { messages: { role: string; reasoning_content?: string }[] }
    ).messages.find((m) => m.role === 'assistant')
    expect(assistantSent?.reasoning_content).toBe('r1 step')
    expect(JSON.stringify(seenUpstreamBody)).not.toContain('opaque')

    // Reverse: OpenAI Chat -> Anthropic SSE (missing message_start still emits role: assistant & prompt_tokens sums cache).
    const g2 = await gateway.grantSession({
      sessionId: 's2',
      agent: 'pi',
      providerId: 'ant',
      modelId: 'claude-sonnet-4-5'
    })
    const r2 = await fetch(`${g2.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${g2.token}` },
      body: JSON.stringify({
        model: 'any',
        stream: true,
        messages: [{ role: 'user', content: 'ping' }]
      })
    })
    const sse2 = await r2.text()
    expect(sse2).toContain('"role":"assistant"')
    expect(sse2).toContain('"arguments":"{}"')
    expect(sse2).toContain('"prompt_tokens":150')

    // Anthropic thinking budget + sampling guard & sealed redacted_thinking preservation.
    const ir = parseAnthropicRequestToIr({
      model: 'claude',
      temperature: 0.5,
      top_p: 0.9,
      thinking: { type: 'enabled', budget_tokens: 10_000 },
      messages: [
        { role: 'user', content: 'hi' },
        {
          role: 'assistant',
          content: [
            { type: 'redacted_thinking', data: 'sealed_xyz' },
            { type: 'thinking', thinking: 'ok', signature: 'sig_1' }
          ]
        }
      ]
    })
    const encAnt = encodeIrToAnthropicRequest(ir, 'claude')
    expect(encAnt.max_tokens).toBe(14_096)
    expect(encAnt.temperature).toBeUndefined()
    expect(encAnt.top_p).toBeUndefined()
    expect(JSON.stringify(encAnt)).toContain('"sealed_xyz"')
    expect(JSON.stringify(encodeIrToOpenAiChatRequest(ir, 'gpt-5'))).not.toContain('sealed_xyz')
  })

  it('decompresses gzip Responses/Gemini pass-through, enforces Gemini model scope, and handles 401 auth learning + 429 failover', async () => {
    const seenAuth: string[] = []
    let seenGeminiPath = ''
    const mock = await startMockServer((req, _body, res) => {
      if (req.url?.startsWith('/v1beta/')) {
        seenGeminiPath = req.url
        const gz = gzipSync(
          Buffer.from(
            JSON.stringify({
              candidates: [],
              usageMetadata: {
                promptTokenCount: 500,
                candidatesTokenCount: 30,
                cachedContentTokenCount: 200
              }
            })
          )
        )
        res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' })
        res.end(gz)
        return
      }
      if (req.url === '/v1/responses') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.end(
          `data: ${JSON.stringify({ type: 'response.completed', response: { usage: { input_tokens: 200, output_tokens: 40, input_tokens_details: { cached_tokens: 80 } } } })}\n\n`
        )
        return
      }
      const xk = req.headers['x-api-key']
      const au = req.headers.authorization
      seenAuth.push(`${xk ? String(xk) : '-'}|${au ? String(au) : '-'}`)
      if (xk && au) {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: '鉴权 header x-api-key 和 Authorization 不可以同时存在' }))
        return
      }
      if (xk === 'sk-primary-key-1111') {
        res.writeHead(429, { 'retry-after': '60', 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'rate limited sk-primary-key-1111' }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          id: 'm1',
          type: 'message',
          role: 'assistant',
          model: 'c',
          content: [{ type: 'text', text: 'ok' }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 10, output_tokens: 5 }
        })
      )
    })
    servers.push(mock)

    const store = createModelFabricProviderStore({ dataDir: dir })
    await store.upsertProvider({
      id: 'gem',
      label: 'Gem',
      presetId: 'gemini',
      protocol: 'gemini',
      baseUrl: mock.url,
      authHeaderMode: 'x-goog-api-key'
    })
    await store.addProviderKey('gem', { label: 'G1', secret: 'AIzaSyTestKey1234567890' })
    await store.upsertProvider({
      id: 'oai',
      label: 'OAI',
      presetId: 'openai',
      protocol: 'openai-responses',
      baseUrl: `${mock.url}/v1`,
      authHeaderMode: 'bearer'
    })
    await store.addProviderKey('oai', { label: 'O1', secret: 'sk-oai-test-123456' })
    await store.upsertProvider({
      id: 'relay',
      label: 'Relay',
      presetId: 'custom',
      protocol: 'anthropic-messages',
      baseUrl: mock.url,
      authHeaderMode: 'auto'
    })
    await store.addProviderKey('relay', { label: 'K1', secret: 'sk-primary-key-1111' })
    await store.addProviderKey('relay', { label: 'K2', secret: 'sk-backup-key-2222' })

    gateway = new ModelFabricLoopbackGateway(store, {
      onUsage: (u) => {
        usageLog.push(u)
      }
    })

    const gg = await gateway.grantSession({
      sessionId: 'sg',
      agent: 'antigravity',
      providerId: 'gem',
      modelId: 'gemini-2.5-pro'
    })
    // Arbitrary non-model /v1beta/files blocked with 403; model path rewritten to grant.modelId.
    expect(
      (await fetch(`${gg.baseUrl}/v1beta/files`, { headers: { 'x-goog-api-key': gg.token } }))
        .status
    ).toBe(403)
    const gemRes = await fetch(
      `${gg.baseUrl}/v1beta/models/other-model:generateContent?key=${gg.token}`,
      { method: 'POST', body: '{}' }
    )
    expect(gemRes.status).toBe(200)
    expect(seenGeminiPath).toBe('/v1beta/models/gemini-2.5-pro:generateContent')
    expect(usageLog.at(-1)?.usage).toEqual({
      inputTokens: 300,
      outputTokens: 30,
      cacheReadTokens: 200,
      cacheCreationTokens: 0
    })

    const go = await gateway.grantSession({
      sessionId: 'so',
      agent: 'codex',
      providerId: 'oai',
      modelId: 'gpt-5'
    })
    const oaiRes = await fetch(`${go.baseUrl}/v1/responses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${go.token}` },
      body: JSON.stringify({ model: 'x', stream: true })
    })
    await oaiRes.text()
    expect(usageLog.at(-1)?.usage).toEqual({
      inputTokens: 120,
      outputTokens: 40,
      cacheReadTokens: 80,
      cacheCreationTokens: 0
    })

    const gr = await gateway.grantSession({
      sessionId: 'sr',
      agent: 'claude',
      providerId: 'relay',
      modelId: 'c'
    })
    const rRes = await fetch(`${gr.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': gr.token },
      body: JSON.stringify({
        model: 'any',
        max_tokens: 16,
        messages: [{ role: 'user', content: 'hi' }]
      })
    })
    expect(rRes.status).toBe(200)
    expect((await store.getProvider('relay'))?.learnedAuthHeader).toBe('x-api-key')
    expect(seenAuth).toEqual([
      'sk-primary-key-1111|Bearer sk-primary-key-1111',
      'sk-primary-key-1111|-',
      'sk-backup-key-2222|-'
    ])
  })

  it('probes Magpie group/*, preserves manual models at 500 cap, redacts echoed keys, and aborts stalled streams', async () => {
    const mock = await startMockServer((req, _body, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: [{ id: 'group/coding' }, { id: 'claude-sonnet-4-5' }] }))
        return
      }
      res.writeHead(401, { 'content-type': 'text/plain' })
      res.end('Bad secret custom_opaque_token_xyz99')
    })
    servers.push(mock)
    const store = createModelFabricProviderStore({ dataDir: dir })
    const magpie = await store.upsertProvider({
      id: 'magpie',
      label: 'Magpie',
      presetId: 'magpie-local',
      protocol: 'openai-chat',
      baseUrl: mock.url,
      authHeaderMode: 'none'
    })
    const okProbe = await probeModelFabricProvider({ provider: magpie, keys: [] })
    expect(okProbe.discoveredModels[0]).toMatchObject({ id: 'group/coding', isRouteGroup: true })

    const badProvider = await store.upsertProvider({
      id: 'bad',
      label: 'Bad',
      presetId: 'custom',
      protocol: 'openai-chat',
      baseUrl: `${mock.url}/err`,
      authHeaderMode: 'bearer'
    })
    const badProbe = await probeModelFabricProvider({
      provider: badProvider,
      keys: [{ keyId: 'k1', label: 'K1', secret: 'custom_opaque_token_xyz99' }]
    })
    expect(badProbe.ok).toBe(false)
    expect(badProbe.error).not.toContain('custom_opaque_token_xyz99')

    const many = Array.from({ length: 500 }, (_, i) => ({ id: `m-${i}`, discovered: true }))
    const merged = mergeDiscoveredModels([{ id: 'my-manual-model', discovered: false }], many)
    expect(merged).toHaveLength(500)
    expect(merged.some((m) => m.id === 'my-manual-model')).toBe(true)

    const stalled = new ReadableStream<Uint8Array>({ start() {} })
    await expect(
      (async () => {
        for await (const _chunk of readChunksWithStallWatch(stalled, { stallMs: 40 })) {
          // unreachable
        }
      })()
    ).rejects.toBeInstanceOf(StreamStalledError)
  })

  it('[R2-12] rejects HTTP 200 HTML responses with 502 upstream_html_response on both same-protocol and cross-protocol non-SSE gateway infer paths without recording usage', async () => {
    const mock = await startMockServer((req, _body, res) => {
      if (req.url === '/v1/chat/completions') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end('<!doctype html><html><body><h1>502 Bad Gateway</h1></body></html>')
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('<div>502 Bad Gateway</div>')
    })
    servers.push(mock)

    const store = createModelFabricProviderStore({ dataDir: dir })
    await store.upsertProvider({
      id: 'html-oai',
      label: 'HTML OAI',
      presetId: 'custom',
      protocol: 'openai-chat',
      baseUrl: `${mock.url}/v1`,
      authHeaderMode: 'bearer'
    })
    await store.addProviderKey('html-oai', { label: 'K1', secret: 'sk-html-gw-1111' })
    await store.upsertProvider({
      id: 'html-ant',
      label: 'HTML Ant',
      presetId: 'custom',
      protocol: 'anthropic-messages',
      baseUrl: mock.url,
      authHeaderMode: 'x-api-key'
    })
    await store.addProviderKey('html-ant', { label: 'K1', secret: 'sk-html-gw-2222' })

    gateway = new ModelFabricLoopbackGateway(store, {
      onUsage: (u) => {
        usageLog.push(u)
      }
    })

    // 1. Same-protocol non-SSE infer (openai-chat -> openai-chat) returning HTTP 200 text/html -> 502 upstream_html_response
    const gSame = await gateway.grantSession({
      sessionId: 's-html-same',
      agent: 'pi',
      providerId: 'html-oai',
      modelId: 'm1'
    })
    const sameRes = await fetch(`${gSame.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${gSame.token}` },
      body: JSON.stringify({ model: 'm1', stream: false, messages: [{ role: 'user', content: 'hi' }] })
    })
    expect(sameRes.status).toBe(502)
    expect(await sameRes.text()).toContain('upstream_html_response:')

    // 2. Cross-protocol non-SSE infer (anthropic -> openai-chat) returning HTTP 200 text/html -> 502 upstream_html_response
    const gCross = await gateway.grantSession({
      sessionId: 's-html-cross',
      agent: 'claude',
      providerId: 'html-oai',
      modelId: 'm1'
    })
    const crossRes = await fetch(`${gCross.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': gCross.token },
      body: JSON.stringify({ model: 'm1', max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] })
    })
    expect(crossRes.status).toBe(502)
    expect(await crossRes.text()).toContain('upstream_html_response:')

    // 3. Same-protocol non-SSE returning HTML fragment `<div>502 Bad Gateway</div>` with application/json header -> 502
    const gFrag = await gateway.grantSession({
      sessionId: 's-html-frag',
      agent: 'claude',
      providerId: 'html-ant',
      modelId: 'm1'
    })
    const fragRes = await fetch(`${gFrag.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': gFrag.token },
      body: JSON.stringify({ model: 'm1', max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] })
    })
    expect(fragRes.status).toBe(502)
    expect(await fragRes.text()).toContain('upstream_html_response:')

    // Zero usage records emitted for HTML-200 error pages
    expect(usageLog).toHaveLength(0)
  })

  it('[R3-07] fails over HTTP loopback gateway Route Group on HTTP 200 text/html and application/xhtml+xml, cools down unhealthy primary, and serves backup target', async () => {
    let primaryHits = 0
    let backupHits = 0
    let primaryContentType = 'text/html; charset=utf-8'
    let backupReturnsHtml = false

    const primaryMock = await startMockServer((_req, _body, res) => {
      primaryHits += 1
      res.writeHead(200, { 'content-type': primaryContentType })
      res.end('<!doctype html><html><body><h1>Cloudflare Login Wall</h1></body></html>')
    })
    const backupMock = await startMockServer((_req, body, res) => {
      backupHits += 1
      if (backupReturnsHtml) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end('<html><body>502 Bad Gateway</body></html>')
        return
      }
      const parsed = JSON.parse(body || '{}') as { stream?: boolean }
      if (parsed.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(
          `data: ${JSON.stringify({ id: 'c-bak', model: 'm-bak', choices: [{ index: 0, delta: { content: 'backup-sse-ok' }, finish_reason: null }] })}\n\n`
        )
        res.write(
          `data: ${JSON.stringify({ id: 'c-bak', model: 'm-bak', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 4 } })}\n\n`
        )
        res.end('data: [DONE]\n\n')
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          id: 'c-bak',
          model: 'm-bak',
          choices: [{ index: 0, message: { role: 'assistant', content: 'backup-json-ok' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 12, completion_tokens: 5 }
        })
      )
    })
    servers.push(primaryMock, backupMock)

    const store = createModelFabricProviderStore({ dataDir: dir })
    await store.upsertProvider({
      id: 'rg-p1-html',
      label: 'Primary HTML',
      presetId: 'custom',
      protocol: 'openai-chat',
      baseUrl: `${primaryMock.url}/v1`,
      authHeaderMode: 'bearer',
      models: [{ id: 'm-pri' }]
    })
    await store.addProviderKey('rg-p1-html', { label: 'K1', secret: 'sk-rg-p1-1111' })
    await store.upsertProvider({
      id: 'rg-p2-ok',
      label: 'Backup OK',
      presetId: 'custom',
      protocol: 'openai-chat',
      baseUrl: `${backupMock.url}/v1`,
      authHeaderMode: 'bearer',
      models: [{ id: 'm-bak' }]
    })
    await store.addProviderKey('rg-p2-ok', { label: 'K1', secret: 'sk-rg-p2-2222' })
    await store.upsertRouteGroup({
      id: 'rg-html-gw',
      label: 'Gateway HTML Failover',
      strategy: 'order',
      enabled: true,
      targets: [
        { providerId: 'rg-p1-html', modelId: 'm-pri' },
        { providerId: 'rg-p2-ok', modelId: 'm-bak' }
      ]
    })

    gateway = new ModelFabricLoopbackGateway(store, {
      onUsage: (u) => {
        usageLog.push(u)
      }
    })
    const grant = await gateway.grantSession({
      sessionId: 's-rg-html-gw',
      agent: 'pi',
      providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID,
      modelId: 'rg-html-gw'
    })

    // 1) Non-SSE infer: Primary returns HTTP 200 text/html -> cools down Primary & fails over to Backup!
    const res1 = await fetch(`${grant.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${grant.token}` },
      body: JSON.stringify({ model: 'any', stream: false, messages: [{ role: 'user', content: 'hi' }] })
    })
    expect(res1.status).toBe(200)
    expect(await res1.text()).toContain('backup-json-ok')
    expect(primaryHits).toBe(1)
    expect(backupHits).toBe(1)
    expect(usageLog).toHaveLength(1)
    expect(usageLog[0]?.providerId).toBe('rg-p2-ok')

    // 2) Subsequent request skips cooled-down Primary and routes directly to Backup!
    const res2 = await fetch(`${grant.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${grant.token}` },
      body: JSON.stringify({ model: 'any', stream: false, messages: [{ role: 'user', content: 'hi2' }] })
    })
    expect(res2.status).toBe(200)
    expect(primaryHits).toBe(1)
    expect(backupHits).toBe(2)

    // 3) Clear cooldowns & test SSE stream with application/xhtml+xml on Primary -> fails over to Backup SSE!
    gateway.clearProviderCooldowns('rg-p1-html')
    primaryContentType = 'application/xhtml+xml'
    const res3 = await fetch(`${grant.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${grant.token}` },
      body: JSON.stringify({ model: 'any', stream: true, messages: [{ role: 'user', content: 'hi3' }] })
    })
    expect(res3.status).toBe(200)
    expect(await res3.text()).toContain('backup-sse-ok')
    expect(primaryHits).toBe(2)
    expect(backupHits).toBe(3)

    // 4) When ALL targets return HTTP 200 HTML -> returns 502 upstream_html_response without recording usage.
    gateway.clearProviderCooldowns('rg-p1-html')
    backupReturnsHtml = true
    const usageCountBefore = usageLog.length
    const res4 = await fetch(`${grant.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${grant.token}` },
      body: JSON.stringify({ model: 'any', stream: false, messages: [{ role: 'user', content: 'hi4' }] })
    })
    expect(res4.status).toBe(502)
    expect(await res4.text()).toContain('upstream_html_response:')
    expect(usageLog).toHaveLength(usageCountBefore)
  })
})
