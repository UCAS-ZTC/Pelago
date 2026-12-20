import { expect, it, vi } from 'vitest'
import type { UpstreamFetchInput } from '../model-fabric/model-fabric-pinned-fetch'
import { sendPelagoA2aPeerTask } from './pelago-a2a-client'

const request = {
  endpointUrl: 'http://127.0.0.1:19865/a2a',
  allowPrivateNetwork: true,
  text: 'dispatch',
  messageId: 'msg_stable'
}

it.each(['null', '[]', 'false', '', '{}', 'invalid'])(
  'does not submit again after an ambiguous HTTP 200 acknowledgement (%s)', async (body) => {
    const fetchFn = vi.fn(async () => new Response(body))
    await expect(sendPelagoA2aPeerTask({ ...request, fetchFn })).rejects.toThrow()
    expect(fetchFn).toHaveBeenCalledOnce()
  }
)

it('preserves message identity on explicit fallback and never sends the key on polling', async () => {
  const calls: unknown[] = []
  const fetchFn = async ({ headers, body }: UpstreamFetchInput) => {
    const { method, params } = JSON.parse(Buffer.from(body!).toString())
    calls.push([method, params.message?.messageId, headers['Idempotency-Key']])
    if (method === 'message/stream') {
      return Response.json({ error: { code: -32601, message: 'not supported' } })
    }
    return Response.json({
      result: { id: 'task1', status: { state: method === 'tasks/get' ? 'completed' : 'working' } }
    })
  }
  await sendPelagoA2aPeerTask({ ...request, fetchFn })
  expect(calls).toEqual([
    ['message/stream', 'msg_stable', 'msg_stable'],
    ['message/send', 'msg_stable', 'msg_stable'],
    ['tasks/get', undefined, undefined]
  ])
})
