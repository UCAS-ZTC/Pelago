// Comprehensive unit tests for W1-02: Stream-level DSML/Qwen leak recovery & 16 KB runaway circuit breaker.
import { describe, expect, it } from 'vitest'
import { streamCrossProtocolSse } from './model-fabric-protocol-bridge'
import { parseAnthropicSseStream } from './model-fabric-sse-anthropic-parser'
import { parseGeminiSseStream } from './model-fabric-sse-gemini-parser'
import { parseOpenAiChatSseStream } from './model-fabric-sse-openai-chat-parser'
import { parseOpenAiResponsesSseStream } from './model-fabric-sse-responses-parser'
import {
  detectRunawayToolArgsUnit,
  RUNAWAY_TOOL_ARGS_ERROR_CODE,
  RUNAWAY_TOOL_ARGS_WINDOW_CHARS,
  RunawayToolArgsBreaker
} from './model-fabric-sse-tool-recovery'
import type { ModelFabricStreamEvent } from './model-fabric-stream-ir-types'

function buildSseFromTextChunks(chunks: readonly string[], finishReason = 'stop'): ReadableStream<Uint8Array> {
  const enc = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const content of chunks) {
        const frame = `data: ${JSON.stringify({
          id: 'chat_leak',
          model: 'deepseek-chat',
          choices: [{ index: 0, delta: { content }, finish_reason: null }]
        })}\n\n`
        controller.enqueue(enc.encode(frame))
      }
      controller.enqueue(
        enc.encode(
          `data: ${JSON.stringify({
            id: 'chat_leak',
            model: 'deepseek-chat',
            choices: [{ index: 0, delta: {}, finish_reason: finishReason }]
          })}\n\ndata: [DONE]\n\n`
        )
      )
      controller.close()
    }
  })
}

async function collectStream(gen: AsyncIterable<ModelFabricStreamEvent>): Promise<ModelFabricStreamEvent[]> {
  const out: ModelFabricStreamEvent[] = []
  for await (const ev of gen) {
    out.push(ev)
  }
  return out
}

function splitFixedChunks(text: string, size: number): string[] {
  const out: string[] = []
  for (let i = 0; i < text.length; i += size) {
    out.push(text.slice(i, i + size))
  }
  return out
}

describe('W1-02: Stream-level DeepSeek DSML & Qwen tool leak recovery', () => {
  it('recovers DeepSeek V4 DSML function_calls streamed across tiny chunks into structured tool_call events', async () => {
    const leaked =
      'Let me inspect the file.\n' +
      '<\uFF5CDSML\uFF5Cfunction_calls>\n' +
      '<\uFF5CDSML\uFF5Cinvoke name="read_file">\n' +
      '<\uFF5CDSML\uFF5Cparameter name="path" string="true">README.md</\uFF5CDSML\uFF5Cparameter>\n' +
      '<\uFF5CDSML\uFF5Cparameter name="start_line" string="false">5</\uFF5CDSML\uFF5Cparameter>\n' +
      '</\uFF5CDSML\uFF5Cinvoke>\n' +
      '</\uFF5CDSML\uFF5Cfunction_calls>'

    const events = await collectStream(
      parseOpenAiChatSseStream(buildSseFromTextChunks(splitFixedChunks(leaked, 7)), {
        model: 'deepseek-chat',
        allowedToolNames: new Set(['read_file', 'edit_file'])
      })
    )

    const textOut = events
      .filter((e): e is Extract<ModelFabricStreamEvent, { kind: 'block_delta' }> => e.kind === 'block_delta' && e.deltaType === 'text')
      .map((e) => e.text)
      .join('')
    expect(textOut).toBe('Let me inspect the file.\n')

    const toolStart = events.find(
      (e): e is Extract<ModelFabricStreamEvent, { kind: 'block_start' }> =>
        e.kind === 'block_start' && e.blockKind === 'tool_call'
    )
    expect(toolStart?.name).toBe('read_file')

    const toolArgs = events
      .filter((e): e is Extract<ModelFabricStreamEvent, { kind: 'block_delta' }> => e.kind === 'block_delta' && e.deltaType === 'tool_args')
      .map((e) => e.text)
      .join('')
    expect(JSON.parse(toolArgs)).toEqual({ path: 'README.md', start_line: 5 })

    const endEv = events.at(-1)
    expect(endEv?.kind).toBe('stream_end')
    if (endEv?.kind === 'stream_end') {
      expect(endEv.stopReason).toBe('tool_use')
    }
  })

  it('recovers DeepSeek V3/R1 special-token tool calls', async () => {
    const leaked =
      '<\uFF5Ctool\u2581calls\u2581begin\uFF5C><\uFF5Ctool\u2581call\u2581begin\uFF5C>function<\uFF5Ctool\u2581sep\uFF5C>grep\n' +
      '```json\n{"pattern":"TODO","glob":"*.ts"}\n```' +
      '<\uFF5Ctool\u2581call\u2581end\uFF5C><\uFF5Ctool\u2581calls\u2581end\uFF5C>'

    const events = await collectStream(
      parseOpenAiChatSseStream(buildSseFromTextChunks(splitFixedChunks(leaked, 11)), {
        model: 'deepseek-r1',
        allowedToolNames: new Set(['grep'])
      })
    )

    const toolStart = events.find((e) => e.kind === 'block_start' && e.blockKind === 'tool_call')
    expect(toolStart && toolStart.kind === 'block_start' ? toolStart.name : null).toBe('grep')
    const toolArgs = events
      .filter((e): e is Extract<ModelFabricStreamEvent, { kind: 'block_delta' }> => e.kind === 'block_delta' && e.deltaType === 'tool_args')
      .map((e) => e.text)
      .join('')
    expect(JSON.parse(toolArgs)).toEqual({ pattern: 'TODO', glob: '*.ts' })
  })

  it('recovers Qwen3-Coder XML and Qwen2.5 JSON <tool_call> blocks and strips duplicate </tool_call>', async () => {
    const qwenXml =
      'Checking code:\n<tool_call>\n<function=edit_file>\n<parameter=path>\nsrc/app.ts\n</parameter>\n' +
      '<parameter=old_text>\nconst a = 1\n</parameter>\n<parameter=new_text>\nconst a = 2\n</parameter>\n' +
      '</function>\n</tool_call></tool_call>'

    const xmlEvents = await collectStream(
      parseOpenAiChatSseStream(buildSseFromTextChunks(splitFixedChunks(qwenXml, 9)), {
        model: 'qwen3-coder',
        allowedToolNames: new Set(['edit_file'])
      })
    )
    const xmlArgs = xmlEvents
      .filter((e): e is Extract<ModelFabricStreamEvent, { kind: 'block_delta' }> => e.kind === 'block_delta' && e.deltaType === 'tool_args')
      .map((e) => e.text)
      .join('')
    expect(JSON.parse(xmlArgs)).toEqual({ path: 'src/app.ts', old_text: 'const a = 1', new_text: 'const a = 2' })
    const xmlText = xmlEvents
      .filter((e): e is Extract<ModelFabricStreamEvent, { kind: 'block_delta' }> => e.kind === 'block_delta' && e.deltaType === 'text')
      .map((e) => e.text)
      .join('')
    expect(xmlText).not.toContain('</tool_call>')

    const qwenJson = '<tool_call>{"name": "list_files", "arguments": {"path": "src"}}</tool_call>'
    const jsonEvents = await collectStream(
      parseOpenAiChatSseStream(buildSseFromTextChunks([qwenJson]), {
        model: 'qwen2.5:14b',
        allowedToolNames: new Set(['list_files'])
      })
    )
    const jsonStart = jsonEvents.find((e) => e.kind === 'block_start' && e.blockKind === 'tool_call')
    expect(jsonStart && jsonStart.kind === 'block_start' ? jsonStart.name : null).toBe('list_files')
  })

  it('keeps unknown/undeclared tools and prototype-polluted blocks as plain text or safely ignored', async () => {
    const prose = '<tool_call>{"name": "unauthorized_evil", "arguments": {"x": 1}}</tool_call>'
    const events = await collectStream(
      parseOpenAiChatSseStream(buildSseFromTextChunks([prose]), {
        model: 'qwen2.5:7b',
        allowedToolNames: new Set(['read_file'])
      })
    )
    expect(events.some((e) => e.kind === 'block_start' && e.blockKind === 'tool_call')).toBe(false)
    const textOut = events
      .filter((e): e is Extract<ModelFabricStreamEvent, { kind: 'block_delta' }> => e.kind === 'block_delta' && e.deltaType === 'text')
      .map((e) => e.text)
      .join('')
    expect(textOut).toContain('unauthorized_evil')

    // Empty allowedToolNames (chat-only mode) never converts leaked markup
    const chatOnly = await collectStream(
      parseOpenAiChatSseStream(
        buildSseFromTextChunks(['<tool_call>{"name":"read_file","arguments":{"path":"a.ts"}}</tool_call>']),
        { model: 'qwen2.5:7b', allowedToolNames: new Set() }
      )
    )
    expect(chatOnly.some((e) => e.kind === 'block_start' && e.blockKind === 'tool_call')).toBe(false)

    // Prototype pollution inside leaked JSON is rejected
    const proto = '<tool_call>{"name":"read_file","arguments":{"__proto__":{"polluted":true}}}</tool_call>'
    const protoEvents = await collectStream(
      parseOpenAiChatSseStream(buildSseFromTextChunks([proto]), {
        model: 'qwen2.5:7b',
        allowedToolNames: new Set(['read_file'])
      })
    )
    expect(protoEvents.some((e) => e.kind === 'block_start' && e.blockKind === 'tool_call')).toBe(false)
  })
})

describe('W1-02: 16 KB runaway repetitive-argument circuit breaker', () => {
  it('detects repeating tokens and irregular whitespace floods at 16 KB without false positives on real code', () => {
    expect(detectRunawayToolArgsUnit('time '.repeat(400))).toBeNull()
    expect(detectRunawayToolArgsUnit('time '.repeat(4_000))).toBeTruthy()
    expect(detectRunawayToolArgsUnit(' \n\t  \n '.repeat(3_000))).toBeTruthy()

    // Non-periodic irregular whitespace flood (period > 256) triggers the whitespace flood detector.
    const irregularWs = Array.from({ length: RUNAWAY_TOOL_ARGS_WINDOW_CHARS + 512 }, (_, i) =>
      i % 257 === 0 ? '\n' : i % 263 === 0 ? '\t' : ' '
    ).join('')
    expect(detectRunawayToolArgsUnit(irregularWs)).toBe('whitespace')

    // Legitimate 24 KB unique source code payload MUST NOT trip the breaker!
    const validCode = Array.from({ length: 600 }, (_, i) => `export const value_${i} = ${i * 37};\n`).join('')
    expect(validCode.length).toBeGreaterThan(RUNAWAY_TOOL_ARGS_WINDOW_CHARS)
    expect(detectRunawayToolArgsUnit(validCode)).toBeNull()
  })

  it('trips the 16 KB runaway circuit breaker inside an unclosed leaked <tool_call> block', async () => {
    const leakedRunaway = `<tool_call>{"name":"write_file","arguments":{"content":"${'abc '.repeat(4_500)}`
    const events = await collectStream(
      parseOpenAiChatSseStream(buildSseFromTextChunks(splitFixedChunks(leakedRunaway, 512)), {
        model: 'qwen2.5:7b',
        allowedToolNames: new Set(['write_file'])
      })
    )
    const errEv = events.find(
      (e): e is Extract<ModelFabricStreamEvent, { kind: 'stream_error' }> => e.kind === 'stream_error'
    )
    expect(errEv?.code).toBe(RUNAWAY_TOOL_ARGS_ERROR_CODE)
  })

  it('aborts an infinite runaway OpenAI tool_calls SSE stream early with structured runaway_tool_args error', async () => {
    const enc = new TextEncoder()
    let pullsEmitted = 0
    let cancelled = false
    const repeatingChunk = 'time '.repeat(128) // 640 chars per chunk

    const runawayBody = new ReadableStream<Uint8Array>({
      pull(controller) {
        pullsEmitted += 1
        if (pullsEmitted === 1) {
          controller.enqueue(
            enc.encode(
              `data: ${JSON.stringify({
                id: 'run_1',
                model: 'deepseek-chat',
                choices: [
                  {
                    index: 0,
                    delta: {
                      tool_calls: [{ index: 0, id: 'call_run', function: { name: 'write_file', arguments: '{"content":"' } }]
                    }
                  }
                ]
              })}\n\n`
            )
          )
          return
        }
        // Would stream 1,000 chunks (~640 KB) if not aborted early!
        if (pullsEmitted > 1_000) {
          controller.close()
          return
        }
        controller.enqueue(
          enc.encode(
            `data: ${JSON.stringify({
              id: 'run_1',
              model: 'deepseek-chat',
              choices: [
                {
                  index: 0,
                  delta: { tool_calls: [{ index: 0, function: { arguments: repeatingChunk } }] }
                }
              ]
            })}\n\n`
          )
        )
      },
      cancel() {
        cancelled = true
      }
    })

    const events = await collectStream(
      parseOpenAiChatSseStream(runawayBody, { model: 'deepseek-chat', allowedToolNames: new Set(['write_file']) })
    )
    const errEv = events.find(
      (e): e is Extract<ModelFabricStreamEvent, { kind: 'stream_error' }> => e.kind === 'stream_error'
    )
    expect(errEv).toBeDefined()
    expect(errEv?.code).toBe(RUNAWAY_TOOL_ARGS_ERROR_CODE)
    expect(errEv?.message).toContain('write_file')
    expect(errEv?.message).toContain('time ')
    expect(cancelled).toBe(true)
    // Stopped right after 16 KB (~27-35 chunks), nowhere near 1,000 chunks!
    expect(pullsEmitted).toBeLessThan(45)
  })

  it('[P0-04] never executes <tool_call> or DSML examples inside Markdown code fences (``` / ~~~) or inline backticks', async () => {
    const fencedBacktick =
      'Here is an example:\n```xml\n<tool_call>{"name":"read_file","arguments":{"path":"README.md"}}</tool_call>\n```\nDone.'
    const backtickEvents = await collectStream(
      parseOpenAiChatSseStream(buildSseFromTextChunks(splitFixedChunks(fencedBacktick, 3)), {
        model: 'qwen2.5:14b',
        allowedToolNames: new Set(['read_file'])
      })
    )
    expect(backtickEvents.some((e) => e.kind === 'block_start' && e.blockKind === 'tool_call')).toBe(false)
    const backtickText = backtickEvents
      .filter((e): e is Extract<ModelFabricStreamEvent, { kind: 'block_delta' }> => e.kind === 'block_delta' && e.deltaType === 'text')
      .map((e) => e.text)
      .join('')
    expect(backtickText).toBe(fencedBacktick)
    expect(backtickEvents.at(-1)).toMatchObject({ kind: 'stream_end', stopReason: 'end_turn' })

    const fencedTilde =
      'Example:\n~~~\n<\uFF5CDSML\uFF5Cfunction_calls>\n<\uFF5CDSML\uFF5Cinvoke name="read_file"></\uFF5CDSML\uFF5Cinvoke>\n</\uFF5CDSML\uFF5Cfunction_calls>\n~~~\nEnd.'
    const tildeEvents = await collectStream(
      parseOpenAiChatSseStream(buildSseFromTextChunks(splitFixedChunks(fencedTilde, 5)), {
        model: 'deepseek-chat',
        allowedToolNames: new Set(['read_file'])
      })
    )
    expect(tildeEvents.some((e) => e.kind === 'block_start' && e.blockKind === 'tool_call')).toBe(false)

    const inlineCode =
      'Single `<tool_call>{"name":"read_file","arguments":{"path":"a.ts"}}</tool_call>` and double ``<tool_call>{"name":"read_file","arguments":{"path":"b.ts"}}</tool_call>``.'
    const inlineEvents = await collectStream(
      parseOpenAiChatSseStream(buildSseFromTextChunks(splitFixedChunks(inlineCode, 4)), {
        model: 'qwen2.5:14b',
        allowedToolNames: new Set(['read_file'])
      })
    )
    expect(inlineEvents.some((e) => e.kind === 'block_start' && e.blockKind === 'tool_call')).toBe(false)

    // Real leaked call AFTER closing a Markdown code fence MUST still recover!
    const fenceThenReal =
      '```xml\n<tool_call>{"name":"read_file","arguments":{"path":"example.ts"}}</tool_call>\n```\n' +
      '<tool_call>{"name":"read_file","arguments":{"path":"real.ts"}}</tool_call>'
    const mixedEvents = await collectStream(
      parseOpenAiChatSseStream(buildSseFromTextChunks(splitFixedChunks(fenceThenReal, 6)), {
        model: 'qwen2.5:14b',
        allowedToolNames: new Set(['read_file'])
      })
    )
    const recoveredArgs = mixedEvents
      .filter((e): e is Extract<ModelFabricStreamEvent, { kind: 'block_delta' }> => e.kind === 'block_delta' && e.deltaType === 'tool_args')
      .map((e) => JSON.parse(e.text))
    expect(recoveredArgs).toEqual([{ path: 'real.ts' }])
  })

  it('[P0-04] fails closed when allowedToolNames is omitted in parser and streamCrossProtocolSse', async () => {
    const leak = '<tool_call>{"name":"read_file","arguments":{"path":"README.md"}}</tool_call>'
    const omittedEvents = await collectStream(
      parseOpenAiChatSseStream(buildSseFromTextChunks([leak]), { model: 'qwen2.5:14b' })
    )
    expect(omittedEvents.some((e) => e.kind === 'block_start' && e.blockKind === 'tool_call')).toBe(false)

    const emittedNoTools: string[] = []
    await streamCrossProtocolSse({
      incomingProtocol: 'anthropic-messages',
      upstreamProtocol: 'openai-chat',
      body: buildSseFromTextChunks([leak]),
      writeText: (t) => { emittedNoTools.push(t) },
      model: 'qwen2.5:14b'
    })
    expect(emittedNoTools.join('')).not.toContain('"type":"tool_use"')

    const emittedWithTools: string[] = []
    await streamCrossProtocolSse({
      incomingProtocol: 'anthropic-messages',
      upstreamProtocol: 'openai-chat',
      body: buildSseFromTextChunks([leak]),
      writeText: (t) => { emittedWithTools.push(t) },
      model: 'qwen2.5:14b',
      allowedToolNames: new Set(['read_file'])
    })
    expect(emittedWithTools.join('')).toContain('"type":"tool_use"')
  })

  it('[P1-4] enforces 16 KB runaway breaker across Anthropic, OpenAI Responses (function + custom), Gemini & throttles cleanly', async () => {
    const enc = new TextEncoder()
    const chunk = 'repeat_unit '.repeat(128) // 1536 chars

    // 1. Anthropic Messages SSE runaway input_json_delta
    let anthPulls = 0
    let anthCancelled = false
    const anthStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        anthPulls += 1
        if (anthPulls === 1) {
          controller.enqueue(enc.encode(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id: 'm1', model: 'claude' } })}\n\nevent: content_block_start\ndata: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'tu1', name: 'write_file', input: {} } })}\n\n`))
          return
        }
        if (anthPulls > 100) { controller.close(); return }
        controller.enqueue(enc.encode(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: chunk } })}\n\n`))
      },
      cancel() { anthCancelled = true }
    })
    const anthEvents = await collectStream(parseAnthropicSseStream(anthStream, { model: 'claude' }))
    expect(anthEvents.find((e) => e.kind === 'stream_error')).toMatchObject({ code: RUNAWAY_TOOL_ARGS_ERROR_CODE })
    expect(anthCancelled).toBe(true)
    expect(anthPulls).toBeLessThan(25)

    // 2. OpenAI Responses SSE runaway function_call AND custom_tool_call
    const respBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode(`data: ${JSON.stringify({ type: 'response.created', response: { id: 'r1', model: 'gpt-5' } })}\n\ndata: ${JSON.stringify({ type: 'response.output_item.added', output_index: 0, item: { id: 'fc1', type: 'function_call', call_id: 'c1', name: 'write_file' } })}\n\n`))
        for (let i = 0; i < 16; i += 1) {
          controller.enqueue(enc.encode(`data: ${JSON.stringify({ type: 'response.function_call_arguments.delta', item_id: 'fc1', delta: chunk })}\n\n`))
        }
        controller.close()
      }
    })
    const respEvents = await collectStream(parseOpenAiResponsesSseStream(respBody, { model: 'gpt-5' }))
    expect(respEvents.find((e) => e.kind === 'stream_error')).toMatchObject({ code: RUNAWAY_TOOL_ARGS_ERROR_CODE })

    const customRespBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode(`data: ${JSON.stringify({ type: 'response.output_item.added', output_index: 0, item: { id: 'ct1', type: 'custom_tool_call', call_id: 'c2', name: 'apply_patch' } })}\n\n`))
        for (let i = 0; i < 16; i += 1) {
          controller.enqueue(enc.encode(`data: ${JSON.stringify({ type: 'response.custom_tool_call_input.delta', item_id: 'ct1', delta: chunk })}\n\n`))
        }
        controller.close()
      }
    })
    const customEvents = await collectStream(parseOpenAiResponsesSseStream(customRespBody, { model: 'gpt-5' }))
    expect(customEvents.find((e) => e.kind === 'stream_error')).toMatchObject({ code: RUNAWAY_TOOL_ARGS_ERROR_CODE })

    // 3. Gemini SSE runaway functionCall args
    const gemBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ functionCall: { name: 'write_file', args: { content: 'gem_loop '.repeat(2200) } } }] }, finishReason: 'STOP' }] })}\n\n`))
        controller.close()
      }
    })
    const gemEvents = await collectStream(parseGeminiSseStream(gemBody, { model: 'gemini-2.5-pro' }))
    expect(gemEvents.find((e) => e.kind === 'stream_error')).toMatchObject({ code: RUNAWAY_TOOL_ARGS_ERROR_CODE })

    // 4. Throttle sanity: 28 KB legitimate non-repeating args in tiny 32-char deltas stays clean & fast.
    const breaker = new RunawayToolArgsBreaker()
    breaker.register('k1', 'write_file')
    const valid = Array.from({ length: 700 }, (_, i) => `const line_${i} = ${i * 17};\n`).join('')
    for (let i = 0; i < valid.length; i += 32) {
      expect(breaker.observe('k1', valid.slice(i, i + 32))).toBeNull()
    }
    expect(breaker.checkFinal('k1')).toBeNull()
  })

  it('[P2-3] preserves trailing prose after bare DSML invoke, avoids truncating fenced JSON in <tool_call>, and catches stream_end runaway', async () => {
    // 1. Bare <|DSML|invoke> closes on </|DSML|invoke> and preserves trailing prose
    const bareInvoke =
      '<\uFF5CDSML\uFF5Cinvoke name="read_file"><\uFF5CDSML\uFF5Cparameter name="path" string="true">a.ts</\uFF5CDSML\uFF5Cparameter></\uFF5CDSML\uFF5Cinvoke>\nTrailing prose stays intact.'
    const bareEvents = await collectStream(
      parseOpenAiChatSseStream(buildSseFromTextChunks(splitFixedChunks(bareInvoke, 8)), {
        model: 'deepseek-chat',
        allowedToolNames: new Set(['read_file'])
      })
    )
    const bareText = bareEvents
      .filter((e): e is Extract<ModelFabricStreamEvent, { kind: 'block_delta' }> => e.kind === 'block_delta' && e.deltaType === 'text')
      .map((e) => e.text)
      .join('')
    expect(bareText).toContain('Trailing prose stays intact.')
    expect(bareEvents.some((e) => e.kind === 'block_start' && e.blockKind === 'tool_call' && e.name === 'read_file')).toBe(true)

    // 2. Fenced JSON inside <tool_call> containing literal </tool_call> inside a string value
    const fencedJsonLeak =
      '<tool_call>\n```json\n{"name":"write_file","arguments":{"content":"literal </tool_call> tag"}}\n```\n</tool_call>'
    const fencedEvents = await collectStream(
      parseOpenAiChatSseStream(buildSseFromTextChunks(splitFixedChunks(fencedJsonLeak, 10)), {
        model: 'qwen2.5:14b',
        allowedToolNames: new Set(['write_file'])
      })
    )
    const fencedArgs = fencedEvents
      .filter((e): e is Extract<ModelFabricStreamEvent, { kind: 'block_delta' }> => e.kind === 'block_delta' && e.deltaType === 'tool_args')
      .map((e) => JSON.parse(e.text))
    expect(fencedArgs).toEqual([{ content: 'literal </tool_call> tag' }])

    // 3. stream_end without prior block_stop still checks runawayUnit!
    const { applyOpenAiChatSseToolRecovery } = await import('./model-fabric-sse-tool-recovery')
    const rawRunawayEnd = (async function* (): AsyncGenerator<ModelFabricStreamEvent> {
      yield { kind: 'block_start', blockKey: 'tx0', blockKind: 'text' }
      yield { kind: 'block_delta', blockKey: 'tx0', deltaType: 'text', text: `<tool_call>{"a":"${'z '.repeat(8180)}` }
      // Push just over 16 KB with unchecked remainder then jump straight to stream_end (no block_stop)
      yield { kind: 'block_delta', blockKey: 'tx0', deltaType: 'text', text: 'z '.repeat(20) }
      yield { kind: 'stream_end', stopReason: 'end_turn' }
    })()
    const endEvents = await collectStream(
      applyOpenAiChatSseToolRecovery(rawRunawayEnd, { allowedToolNames: new Set(['write_file']) })
    )
    expect(endEvents.find((e) => e.kind === 'stream_error')).toMatchObject({ code: RUNAWAY_TOOL_ARGS_ERROR_CODE })
  })

  it('[P1-3] catches >32 KB single-frame runaway tool calls ending in JSON close delimiters (e.g. Gemini 40 KB functionCall)', async () => {
    // Direct breaker test: 40 KB single-frame JSON ending in `"}` AND max 64-char closing delimiter tail.
    const breaker = new RunawayToolArgsBreaker()
    breaker.register('single-40k', 'write_file')
    const singleFrame40k = JSON.stringify({ content: 'x'.repeat(40_000) })
    expect(singleFrame40k.length).toBeGreaterThan(2 * RUNAWAY_TOOL_ARGS_WINDOW_CHARS)
    expect(breaker.observe('single-40k', singleFrame40k)).toMatchObject({
      toolName: 'write_file',
      unit: 'x'
    })

    breaker.register('single-64close', 'write_file')
    const maxClose40k = `{"content":"${'ab'.repeat(20_000)}${'}'.repeat(64)}`
    expect(breaker.observe('single-64close', maxClose40k)).toMatchObject({
      toolName: 'write_file'
    })

    // End-to-end Gemini SSE single-frame 40 KB functionCall payload.
    const enc = new TextEncoder()
    const gem40kBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          enc.encode(
            `data: ${JSON.stringify({
              candidates: [
                {
                  content: { parts: [{ functionCall: { name: 'write_file', args: { content: 'x'.repeat(40_000) } } }] },
                  finishReason: 'STOP'
                }
              ]
            })}\n\n`
          )
        )
        controller.close()
      }
    })
    const gemEvents = await collectStream(parseGeminiSseStream(gem40kBody, { model: 'gemini-2.5-pro' }))
    expect(gemEvents.find((e) => e.kind === 'stream_error')).toMatchObject({
      code: RUNAWAY_TOOL_ARGS_ERROR_CODE
    })
  })
})
