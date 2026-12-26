// Comprehensive unit tests for W1-02: Stream-level DSML/Qwen leak recovery & 16 KB runaway circuit breaker.
import { describe, expect, it } from 'vitest'
import { parseOpenAiChatSseStream } from './model-fabric-sse-openai-chat-parser'
import {
  detectRunawayToolArgsUnit,
  RUNAWAY_TOOL_ARGS_ERROR_CODE,
  RUNAWAY_TOOL_ARGS_WINDOW_CHARS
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
})
