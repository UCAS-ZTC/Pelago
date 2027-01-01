import { describe, expect, it } from 'vitest'
import { buildGatewayUpstreamPayload } from './model-fabric-gateway-route-payload'
import { parseOpenAiResponsesRequestToIr } from './model-fabric-responses-request-codec'
import { encodeIrToOpenAiResponsesResponse } from './model-fabric-responses-response-codec'
import { collectToolGroups } from './model-fabric-responses-tools'
import { emitOpenAiResponsesSseStream } from './model-fabric-sse-responses-emitter'
import type { ModelFabricStreamEvent } from './model-fabric-stream-ir-types'

const fn = (name: string) => ({
  type: 'function',
  name,
  parameters: { type: 'object', properties: {} }
})
const group = (name: string, ...tools: object[]) => ({ type: 'namespace', name, tools })

/** What codex-cli 0.180 sends for a chat with one MCP server the user added. */
const REQUEST = {
  model: 'group/gm',
  stream: true,
  input: [
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'orders?' }] },
    {
      type: 'function_call',
      call_id: 'c1',
      name: 'list_orders',
      namespace: 'mcp__shop_orders',
      arguments: '{}'
    },
    { type: 'function_call_output', call_id: 'c1', output: '42 cups' }
  ],
  tools: [
    fn('exec_command'),
    group('multi_agent_v1', fn('spawn_agent'), fn('send_message')),
    group('mcp__shop_orders', fn('add_record'), fn('list_orders')),
    group('other', fn('send_message'))
  ]
}

describe('tools Codex hands over in groups', () => {
  it('gives every tool one name of its own, with the server in the name of an MCP tool', () => {
    const ir = parseOpenAiResponsesRequestToIr(REQUEST)
    expect(ir.tools.map((tool) => tool.name)).toEqual([
      'exec_command',
      'spawn_agent',
      'send_message',
      'mcp__shop_orders__add_record',
      'mcp__shop_orders__list_orders',
      'other__send_message'
    ])
    const call = ir.messages.flatMap((message) => message.parts).find((p) => p.kind === 'tool_call')
    expect(call).toMatchObject({ id: 'c1', name: 'mcp__shop_orders__list_orders' })
  })

  it('calls them back by their own name and group, streamed or whole', async () => {
    const toolGroups = collectToolGroups(parseOpenAiResponsesRequestToIr(REQUEST).tools)
    const want = { type: 'function_call', name: 'list_orders', namespace: 'mcp__shop_orders' }
    const whole = encodeIrToOpenAiResponsesResponse(
      {
        id: 'r1',
        model: 'group/gm',
        parts: [
          { kind: 'tool_call', id: 'c2', name: 'mcp__shop_orders__list_orders', argsJson: '{}' },
          { kind: 'tool_call', id: 'c3', name: 'exec_command', argsJson: '{}' }
        ],
        stopReason: 'tool_use',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 }
      },
      undefined,
      toolGroups
    )
    const output = whole.output as Record<string, unknown>[]
    expect(output[0]).toMatchObject(want)
    expect(output[1]).toMatchObject({ name: 'exec_command' })
    expect(output[1]).not.toHaveProperty('namespace')

    async function* events(): AsyncGenerator<ModelFabricStreamEvent> {
      yield { kind: 'stream_start', id: 'r1', model: 'group/gm' }
      yield {
        kind: 'block_start',
        blockKey: 'b1',
        blockKind: 'tool_call',
        callId: 'c2',
        name: 'mcp__shop_orders__list_orders'
      }
      yield { kind: 'block_stop', blockKey: 'b1', argsJson: '{}' }
      yield { kind: 'stream_end', stopReason: 'tool_use' }
    }
    let sse = ''
    await emitOpenAiResponsesSseStream(events(), (text) => void (sse += text), {
      model: 'group/gm',
      toolGroups
    })
    const items = sse
      .split('\n')
      .filter((line) => line.startsWith('data: {'))
      .map((line) => JSON.parse(line.slice(6)) as { type: string; item?: object })
      .filter((event) => /output_item\.(?:added|done)$/.test(event.type))
    expect(items.map((event) => event.type)).toEqual([
      'response.output_item.added',
      'response.output_item.done'
    ])
    for (const event of items) {
      expect(event.item).toMatchObject(want)
    }
  })

  it('reads the tools of a newer Codex model, which come as an input item', () => {
    const { tools: _none, ...rest } = REQUEST
    const ir = parseOpenAiResponsesRequestToIr({
      ...rest,
      input: [
        {
          type: 'additional_tools',
          role: 'developer',
          tools: [group('functions', { type: 'custom', name: 'exec' }, fn('wait'))]
        },
        ...REQUEST.input
      ]
    })
    expect(ir.tools).toMatchObject([
      { name: 'exec', kind: 'custom', group: { namespace: 'functions', name: 'exec' } },
      { name: 'wait', kind: 'function' }
    ])
  })

  it('leaves out such an item that an earlier model left in the chat', () => {
    const before = parseOpenAiResponsesRequestToIr(REQUEST).tools
    const after = parseOpenAiResponsesRequestToIr({
      ...REQUEST,
      input: [
        {
          type: 'additional_tools',
          role: 'developer',
          tools: [group('functions', { type: 'custom', name: 'exec' }, fn('wait'))]
        },
        ...REQUEST.input
      ]
    }).tools
    expect(after).toEqual(before)
  })

  it('keeps names within the limit and apart, however long the group is', () => {
    const long = `mcp__${'x'.repeat(70)}`
    const names = parseOpenAiResponsesRequestToIr({
      model: 'm',
      input: 'hi',
      tools: [group(long, fn('read')), group(`${long}y`, fn('read')), group(`${long}z`, fn('read'))]
    }).tools.map((tool) => tool.name)
    expect(new Set(names).size).toBe(3)
    expect(Math.max(...names.map((name) => name.length))).toBeLessThanOrEqual(64)
  })

  it('hands the groups from the request to the reply', () => {
    const built = buildGatewayUpstreamPayload({
      method: 'POST',
      route: { protocol: 'openai-responses', kind: 'infer' },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these two are read.
      provider: { protocol: 'openai-chat', baseUrl: 'https://ai.example.com/v1' } as never,
      parsedUrl: new URL('http://127.0.0.1/v1/responses'),
      rawBody: Buffer.from(JSON.stringify(REQUEST)),
      parsedBody: REQUEST,
      targetModel: 'gm'
    })
    if ('error' in built) {
      throw new Error(built.error)
    }
    expect(built.toolGroups?.get('mcp__shop_orders__list_orders')).toEqual({
      namespace: 'mcp__shop_orders',
      name: 'list_orders'
    })
    expect(Buffer.from(built.body!).toString()).toContain('mcp__shop_orders__list_orders')
  })
})

describe('what one agent of Codex writes to another', () => {
  const written = (content: unknown) =>
    parseOpenAiResponsesRequestToIr({
      model: 'group/gm',
      input: [
        { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'You are a sub-agent.' }] },
        { type: 'agent_message', author: '/root', recipient: '/root/cups', content }
      ]
    }).messages

  it('reaches the model: the task, and the answer to the main agent', () => {
    // As codex-cli 0.180 sends it to a provider that is not OpenAI: the task in clear, under the name of the sealed one.
    expect(
      written([
        { type: 'input_text', text: 'Message Type: NEW_TASK\nPayload:\n' },
        { type: 'encrypted_content', encrypted_content: 'Count the cups of 2026-12-28.' }
      ])
    ).toEqual([
      { role: 'user', parts: [{ kind: 'text', text: 'Message Type: NEW_TASK\nPayload:\nCount the cups of 2026-12-28.' }] }
    ])
    expect(written([{ type: 'input_text', text: 'Payload:\n42 cups' }])).toEqual([
      { role: 'user', parts: [{ kind: 'text', text: 'Payload:\n42 cups' }] }
    ])
  })
  it('leaves out what only OpenAI can read', () => {
    const sealed = ['gAAAA', 'Bn3x_opaque'].join('')
    expect(written([{ type: 'encrypted_content', encrypted_content: sealed }])).toEqual([])
  })
})
