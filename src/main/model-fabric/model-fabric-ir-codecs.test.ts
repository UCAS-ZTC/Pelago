// High-value invariant tests for 4-dialect non-stream IR codecs, Gemini usage, and WS 426 locks.
import { mkdtempSync, rmSync } from 'node:fs'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { joinGeminiActionEndpoint } from '../../shared/model-fabric/model-fabric-url-normalization'
import {
  encodeIrToAnthropicRequest,
  parseAnthropicRequestToIr
} from './model-fabric-anthropic-request-codec'
import {
  GEMINI_SKIP_THOUGHT_SIGNATURE,
  encodeIrToGeminiRequest,
  parseGeminiRequestToIr
} from './model-fabric-gemini-request-codec'
import {
  encodeIrToGeminiResponse,
  extractGeminiUsage,
  parseGeminiResponseToIr
} from './model-fabric-gemini-response-codec'
import { CrossProtocolUnsupportedError } from './model-fabric-ir-types'
import { ModelFabricLoopbackGateway } from './model-fabric-loopback-gateway'
import { encodeIrToOpenAiChatRequest } from './model-fabric-openai-request-codec'
import { createModelFabricProviderStore } from './model-fabric-provider-store'
import {
  encodeIrToOpenAiResponsesRequest,
  parseOpenAiResponsesRequestToIr
} from './model-fabric-responses-request-codec'
import {
  encodeIrToOpenAiResponsesResponse,
  parseOpenAiResponsesResponseToIr
} from './model-fabric-responses-response-codec'
import {
  extractJsonBodyUsage,
  readChunksWithStallWatch,
  readMalformedFrameCount,
  UpstreamStreamResetError
} from './model-fabric-sse-usage'
import { ModelFabricInProcessError, parseJsonObjectResponse } from './model-fabric-inprocess-body'
import {
  getModelFabricProtocolAdapter,
  MODEL_FABRIC_PROTOCOL_ADAPTERS
} from './model-fabric-protocol-bridge'
import { parseAnthropicSseStream } from './model-fabric-sse-anthropic-parser'
import { parseGeminiSseStream } from './model-fabric-sse-gemini-parser'
import { parseOpenAiChatSseStream } from './model-fabric-sse-openai-chat-parser'
import { parseOpenAiResponsesSseStream } from './model-fabric-sse-responses-parser'
import type { ModelFabricStreamEvent } from './model-fabric-stream-ir-types'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function rawHttpUpgrade(port: number, headers: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = createConnection({ host: '127.0.0.1', port }, () => {
      sock.write(
        `GET /v1/responses HTTP/1.1\r\n${headers.join('\r\n')}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`
      )
    })
    let data = ''
    sock.setEncoding('utf8')
    sock.on('data', (chunk) => {
      data += chunk
    })
    sock.on('end', () => resolve(data))
    sock.on('error', reject)
  })
}

describe('4-dialect non-streaming IR codecs', () => {
  it('round-trips OpenAI Responses custom tools, sealed reasoning, namespace flattening & rejects previous_response_id', () => {
    const ir = parseOpenAiResponsesRequestToIr({
      model: 'gpt-5',
      instructions: 'Be concise.',
      store: false,
      previous_response_id: 'resp_prev_123',
      reasoning: { effort: 'high', summary: 'concise' },
      temperature: 0.7,
      input: [
        { role: 'developer', content: 'Dev rule.' },
        { role: 'user', content: [{ type: 'input_text', text: 'Patch main.ts' }] },
        {
          type: 'reasoning',
          id: 'rs_1',
          summary: [{ type: 'summary_text', text: 'Plan edit' }],
          encrypted_content: 'gAAAA_opaque_secret'
        },
        {
          type: 'custom_tool_call',
          call_id: 'call_p1',
          name: 'apply_patch',
          input: '*** Begin Patch'
        },
        { type: 'custom_tool_call_output', call_id: 'call_p1', output: 'Applied' }
      ],
      tools: [
        { type: 'custom', name: 'apply_patch', format: { type: 'text' } },
        {
          type: 'namespace',
          name: 'fs',
          tools: [
            { type: 'function', name: 'read_file', parameters: { type: 'object', properties: {} } }
          ]
        },
        { type: 'web_search' }
      ],
      tool_choice: { type: 'custom', name: 'apply_patch' }
    })

    expect(() => encodeIrToOpenAiResponsesRequest(ir, 'gpt-5')).toThrow(
      CrossProtocolUnsupportedError
    )
    expect(() => encodeIrToAnthropicRequest(ir, 'claude-sonnet-4-5')).toThrow(
      CrossProtocolUnsupportedError
    )
    expect(() => encodeIrToOpenAiChatRequest(ir, 'deepseek-chat')).toThrow(
      CrossProtocolUnsupportedError
    )
    expect(() => encodeIrToGeminiRequest(ir)).toThrow(CrossProtocolUnsupportedError)

    const stateless = { ...ir, previousResponseId: undefined, reasoningEffort: 'max' as const }
    const backToResponses = encodeIrToOpenAiResponsesRequest(stateless, 'gpt-5')
    // Reasoning requests strip temperature and clamp Anthropic 'max' -> OpenAI 'xhigh'.
    expect(backToResponses.temperature).toBeUndefined()
    expect(backToResponses.reasoning).toEqual({ effort: 'xhigh', summary: 'concise' })
    expect(backToResponses.tool_choice).toEqual({ type: 'custom', name: 'apply_patch' })
    const backTools = backToResponses.tools as { type: string; name?: string; strict?: boolean }[]
    expect(backTools.find((t) => t.name === 'read_file')?.strict).toBe(false)
    const backInput = backToResponses.input as Record<string, unknown>[]
    expect(backInput.some((i) => i.encrypted_content === 'gAAAA_opaque_secret')).toBe(true)

    // Cross-protocol to Anthropic: strips Responses encrypted_content & builtin web_search, wraps custom tool.
    const toAnthropic = encodeIrToAnthropicRequest(stateless, 'claude-sonnet-4-5')
    expect(JSON.stringify(toAnthropic)).not.toContain('gAAAA_opaque_secret')
    const anthTools = toAnthropic.tools as { name: string; input_schema: Record<string, unknown> }[]
    expect(anthTools.map((t) => t.name)).toEqual(['apply_patch', 'read_file'])
    expect(anthTools[0]?.input_schema.required).toEqual(['input'])

    // Responses response encode unwraps custom_tool_call back to raw string input.
    const respIr = parseOpenAiResponsesResponseToIr({
      id: 'resp_1',
      model: 'gpt-5',
      status: 'completed',
      output: [
        { type: 'function_call', call_id: 'c1', name: 'apply_patch', arguments: '{"input":"DIFF"}' }
      ],
      usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 40 }, output_tokens: 25 }
    })
    expect(respIr.usage).toEqual({
      inputTokens: 60,
      outputTokens: 25,
      cacheReadTokens: 40,
      cacheCreationTokens: 0
    })
    const respOut = encodeIrToOpenAiResponsesResponse(respIr, new Set(['apply_patch']))
    expect((respOut.output as Record<string, unknown>[])[0]).toMatchObject({
      type: 'custom_tool_call',
      call_id: 'c1',
      name: 'apply_patch',
      input: 'DIFF'
    })
  })

  it('correlates Gemini callId<->name FIFO, omits external URL images, injects thoughtSignature fallback & counts thoughtsTokenCount', () => {
    const usage = extractGeminiUsage({
      promptTokenCount: 1200,
      cachedContentTokenCount: 400,
      candidatesTokenCount: 150,
      thoughtsTokenCount: 350
    })
    expect(usage).toEqual({
      inputTokens: 800,
      outputTokens: 500,
      cacheReadTokens: 400,
      cacheCreationTokens: 0
    })
    expect(
      extractJsonBodyUsage(
        {
          usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 10, thoughtsTokenCount: 20 }
        },
        'gemini'
      )
    ).toEqual({ inputTokens: 50, outputTokens: 30, cacheReadTokens: 0, cacheCreationTokens: 0 })

    const parsedGem = parseGeminiRequestToIr(
      {
        systemInstruction: { parts: [{ text: 'Sys' }] },
        contents: [
          { role: 'user', parts: [{ text: 'Run checks' }] },
          {
            role: 'model',
            parts: [
              { thought: true, text: 'hmm', thoughtSignature: 'SIG_TH' },
              { functionCall: { name: 'run', args: { cmd: 'ls' } }, thoughtSignature: 'SIG_FC' }
            ]
          },
          {
            role: 'user',
            parts: [{ functionResponse: { name: 'run', response: { output: 'ok.txt' } } }]
          }
        ],
        tools: [
          { functionDeclarations: [{ name: 'run', parametersJsonSchema: { type: 'object' } }] }
        ]
      },
      'gemini-2.5-pro',
      true
    )
    expect(parsedGem.messages[1]?.parts[1]).toMatchObject({
      kind: 'tool_call',
      id: 'gem_call_1_1',
      name: 'run',
      thoughtSignature: 'SIG_FC'
    })
    expect(parsedGem.messages[2]?.parts[0]).toMatchObject({
      kind: 'tool_result',
      callId: 'gem_call_1_1',
      text: 'ok.txt'
    })

    // Cross-protocol Anthropic -> Gemini with external image URL & unsigned tool_use.
    const anthIr = parseAnthropicRequestToIr({
      model: 'claude-sonnet-4-5',
      stream: false,
      thinking: { type: 'adaptive' },
      output_config: {
        effort: 'low',
        format: {
          type: 'json_schema',
          schema: { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object' }
        }
      },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'url', url: 'https://evil.example/img.png' } },
            { type: 'text', text: 'Inspect' }
          ]
        },
        {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'bash', input: { cmd: 'pwd' } }]
        },
        {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '/app' }]
        }
      ],
      tools: [
        { type: 'web_search_20250305', name: 'web_search' },
        {
          name: 'bash',
          input_schema: {
            $schema: 'http://json-schema.org/draft-07/schema#',
            type: 'object',
            properties: {}
          }
        }
      ]
    })
    const gemReq = encodeIrToGeminiRequest(anthIr)
    const gemContents = gemReq.contents as { role: string; parts: Record<string, unknown>[] }[]
    expect(gemContents[0]?.parts[0]).toEqual({ text: '[external image omitted]' })
    expect(gemContents[1]?.parts[0]?.thoughtSignature).toBe(GEMINI_SKIP_THOUGHT_SIGNATURE)
    expect(gemContents[2]?.parts[0]?.functionResponse).toEqual({
      id: 'toolu_1',
      name: 'bash',
      response: { output: '/app' }
    })
    const chatReq = encodeIrToOpenAiChatRequest(anthIr, 'deepseek-chat')
    expect((chatReq.tools as { function: { name: string } }[]).map((t) => t.function.name)).toEqual(
      ['bash']
    )

    const gemResp = parseGeminiResponseToIr(
      {
        responseId: 'r1',
        candidates: [
          {
            content: { role: 'model', parts: [{ functionCall: { name: 'bash', args: {} } }] },
            finishReason: 'STOP'
          }
        ],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, thoughtsTokenCount: 6 }
      },
      'gemini-2.5-pro'
    )
    expect(gemResp.stopReason).toBe('tool_use')
    expect(gemResp.usage.outputTokens).toBe(10)
    const reEncoded = encodeIrToGeminiResponse(gemResp)
    expect(
      (
        (
          reEncoded.candidates as {
            content: { parts: { functionCall: { id: string } }[] }
          }[]
        )[0]?.content.parts[0]?.functionCall.id ?? ''
      ).length
    ).toBeGreaterThan(0)
  })

  it('builds safe Gemini action URLs and enforces 403/401/426 on gateway WebSocket upgrade probes', async () => {
    expect(
      joinGeminiActionEndpoint(
        'https://generativelanguage.googleapis.com',
        'models/gemini-2.5-pro',
        'streamGenerateContent'
      )
    ).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse'
    )

    const dir = mkdtempSync(join(tmpdir(), 'pmf-ws-'))
    tempDirs.push(dir)
    const store = createModelFabricProviderStore({ dataDir: dir })
    await store.upsertProvider({
      id: 'ds',
      label: 'DeepSeek',
      presetId: 'deepseek',
      protocol: 'openai-chat',
      baseUrl: 'https://api.deepseek.com/v1',
      authHeaderMode: 'none',
      enabled: true,
      models: [{ id: 'deepseek-chat' }]
    })
    const gw = new ModelFabricLoopbackGateway(store)
    try {
      const grant = await gw.grantSession({
        sessionId: 's1',
        agent: 'codex',
        providerId: 'ds',
        modelId: 'deepseek-chat'
      })
      const port = Number(new URL(grant.baseUrl).port)
      expect(
        await rawHttpUpgrade(port, [`Host: 127.0.0.1:${port}`, 'Origin: https://evil.test'])
      ).toContain('HTTP/1.1 403 Forbidden')
      expect(await rawHttpUpgrade(port, ['Host: evil.localhost'])).toContain(
        'HTTP/1.1 403 Forbidden'
      )
      expect(
        await rawHttpUpgrade(port, [`Host: 127.0.0.1:${port}`, 'Authorization: Bearer wrong'])
      ).toContain('HTTP/1.1 401 Unauthorized')
      const upgrade426 = await rawHttpUpgrade(port, [
        `Host: 127.0.0.1:${port}`,
        `Authorization: Bearer ${grant.token}`
      ])
      expect(upgrade426).toContain('HTTP/1.1 426 Upgrade Required')
      expect(upgrade426).toContain('Upgrade: HTTP/1.1')

      // Synthetic GET /v1beta/models works when upstream is non-Gemini.
      const listRes = await fetch(`${grant.baseUrl}/v1beta/models?pageSize=1000`, {
        headers: { 'x-goog-api-key': grant.token }
      })
      expect(listRes.status).toBe(200)
      const listBody = (await listRes.json()) as { models: { name: string }[] }
      expect(listBody.models[0]?.name).toBe('models/deepseek-chat')
    } finally {
      gw.close()
    }
  })
})

function sseStreamFrom(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(enc.encode(c))
      }
      controller.close()
    }
  })
}

async function collectEvents(gen: AsyncIterable<ModelFabricStreamEvent>): Promise<ModelFabricStreamEvent[]> {
  const out: ModelFabricStreamEvent[] = []
  for await (const ev of gen) {
    out.push(ev)
  }
  return out
}

describe('R1-19 protocol adapter registry & R1-24 SSE/HTML/reset diagnostics', () => {
  it('registers exhaustive adapters for all 4 Model Fabric protocols', () => {
    const protocols = ['anthropic-messages', 'openai-chat', 'openai-responses', 'gemini'] as const
    expect(Object.keys(MODEL_FABRIC_PROTOCOL_ADAPTERS).sort()).toEqual([...protocols].sort())
    for (const p of protocols) {
      const adapter = getModelFabricProtocolAdapter(p)
      expect(adapter.protocol).toBe(p)
      expect(typeof adapter.parseRequestToIr).toBe('function')
      expect(typeof adapter.encodeIrToRequest).toBe('function')
      expect(typeof adapter.parseResponseToIr).toBe('function')
      expect(typeof adapter.encodeIrToResponse).toBe('function')
      expect(typeof adapter.resolveUpstreamUrl).toBe('function')
      expect(typeof adapter.streamParser).toBe('function')
      expect(typeof adapter.streamEmitter).toBe('function')
    }
  })

  it('detects malformed SSE JSON frames in all 4 parsers (pure malformed -> stream_error; partial -> malformedFrameCount)', async () => {
    const cases = [
      {
        name: 'openai-chat',
        parse: parseOpenAiChatSseStream,
        validFirst: 'data: {"id":"c1","choices":[{"delta":{"content":"hello"}}]}\n\n',
        terminal: 'data: [DONE]\n\n'
      },
      {
        name: 'openai-responses',
        parse: parseOpenAiResponsesSseStream,
        validFirst:
          'event: response.output_item.added\ndata: {"type":"response.output_item.added","output_index":0,"item":{"id":"m1","type":"message"}}\n\n' +
          'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","item_id":"m1","delta":"hello"}\n\n',
        terminal:
          'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\n'
      },
      {
        name: 'anthropic-messages',
        parse: parseAnthropicSseStream,
        validFirst:
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":"hello"}}\n\n',
        terminal: 'event: message_stop\ndata: {"type":"message_stop"}\n\n'
      },
      {
        name: 'gemini',
        parse: parseGeminiSseStream,
        validFirst:
          'data: {"candidates":[{"content":{"parts":[{"text":"hello"}]},"finishReason":"STOP"}]}\n\n',
        terminal: ''
      }
    ] as const

    for (const c of cases) {
      const onlyMalformed = await collectEvents(
        c.parse(sseStreamFrom([': keep-alive\n\n', 'data: {CORRUPT_NOT_JSON!!!\n\n', c.terminal]), {
          model: 'test-model'
        })
      )
      const errEv = onlyMalformed.find((e) => e.kind === 'stream_error')
      expect(errEv, `${c.name} pure malformed must emit stream_error`).toMatchObject({
        kind: 'stream_error',
        code: 'malformed_sse'
      })

      const partial = await collectEvents(
        c.parse(sseStreamFrom([c.validFirst, 'data: {CORRUPT_NOT_JSON!!!\n\n', c.terminal]), {
          model: 'test-model'
        })
      )
      const endEv = partial.at(-1)
      expect(endEv?.kind, `${c.name} partial malformed should end with stream_end`).toBe('stream_end')
      expect(readMalformedFrameCount(endEv!), `${c.name} must report malformedFrameCount`).toBe(1)
    }
  })

  it('wraps peer TCP reset ("aborted") into UpstreamStreamResetError when local signal is not aborted', async () => {
    const controller = new AbortController()
    const peerResetStream = new ReadableStream<Uint8Array>({
      pull() {
        return Promise.reject(new Error('aborted'))
      }
    })
    let caught: unknown
    try {
      for await (const _chunk of readChunksWithStallWatch(peerResetStream, {
        signal: controller.signal,
        stallMs: 5000
      })) {
        // unreachable
      }
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(UpstreamStreamResetError)
    expect((caught as UpstreamStreamResetError).code).toBe('upstream_stream_reset')
    expect((caught as Error).message).toContain('upstream_stream_reset')
  })

  it('detects HTTP 200 HTML gateway pages in parseJsonObjectResponse with upstream_html_response code', () => {
    const html = Buffer.from('<html><body>502 Bad Gateway disguised as 200 HTML</body></html>', 'utf8')
    let caught: unknown
    try {
      parseJsonObjectResponse(html, 'openai-chat', [], 'fake-malformed')
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(ModelFabricInProcessError)
    const mfErr = caught as ModelFabricInProcessError
    expect(mfErr.code).toBe('upstream_html_response')
    expect(mfErr.status).toBe(502)
    expect(mfErr.message).toContain('upstream_html_response')
    expect(mfErr.message).not.toContain('Unexpected token')
  })
})
