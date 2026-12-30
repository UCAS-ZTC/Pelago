import { expect, it } from 'vitest'
import { sendableToolArgs } from './model-fabric-ir-normalization'
import type { ModelFabricIrRequest } from './model-fabric-ir-types'
import { parseOpenAiChatRequestToIr } from './model-fabric-openai-request-codec'
import { encodeIrToOpenAiChatRequest } from './model-fabric-openai-request-encoder'
import { encodeIrToOpenAiResponsesRequest } from './model-fabric-responses-request-encoder'

const BROKEN = '{"script":"const a = \\d+", "path": "x'

function historyWith(args: string): ModelFabricIrRequest {
  return parseOpenAiChatRequestToIr({
    model: 'any',
    messages: [
      { role: 'user', content: 'Check the price list.' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_file', arguments: args } }]
      },
      { role: 'tool', tool_call_id: 'call_1', content: 'Invalid tool arguments.' }
    ],
    tools: [{ type: 'function', function: { name: 'read_file', parameters: { type: 'object' } } }]
  })
}

const sentArgs = (args: string): string[] => {
  const ir = historyWith(args)
  const sent = JSON.stringify([
    encodeIrToOpenAiChatRequest(ir, 'm'),
    encodeIrToOpenAiResponsesRequest(ir, 'm')
  ])
  return [...sent.matchAll(/"arguments":("(?:[^"\\]|\\.)*")/g)].map((found) => JSON.parse(found[1]!))
}

it('never sends broken tool arguments back to a provider, which would refuse the whole request', () => {
  expect(sentArgs(BROKEN)).toEqual(['{}', '{}'])
  expect(sentArgs('')).toEqual(['{}', '{}'])
  expect(sentArgs('["a"]')).toEqual(['{"value":["a"]}', '{"value":["a"]}'])
})

it('leaves good arguments as the model wrote them, so that what is cached stays the same', () => {
  const written = '{ "path": "a.txt",  "n": 1 }'
  expect(sendableToolArgs(written)).toBe(written)
  expect(sentArgs(written)).toEqual([written, written])
})
