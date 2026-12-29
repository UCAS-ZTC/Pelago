// One of several lines behind a model may refuse a chat whose earlier turns come without their thoughts. It names the
// switch that lets it go on; the owner must not see a broken answer for it.
import { expect, it } from 'vitest'
import { KeyCooldownTracker } from './model-fabric-key-cooldown'
import type { UpstreamFetchFn } from './model-fabric-pinned-fetch'
import { dispatchWithKeyFailover } from './model-fabric-upstream-dispatch'

const REFUSAL =
  "Invalid request. Details: The assistant turn at messages[2] is missing its reasoning. Send it back in 'reasoning_content', or set allow_missing_thinking=true to skip this check."

async function ask(answer: (body: Record<string, unknown>) => Response) {
  const seen: Record<string, unknown>[] = []
  const fetchUpstream: UpstreamFetchFn = async (req) => {
    const body: Record<string, unknown> = JSON.parse(Buffer.from(req.body ?? []).toString('utf8'))
    seen.push(body)
    return answer(body)
  }
  const result = await dispatchWithKeyFailover({
    provider: {
      id: 'p1',
      label: 'Relay',
      presetId: 'custom',
      protocol: 'openai-chat',
      baseUrl: 'https://relay.example.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      keys: [],
      models: [{ id: 'm' }],
      failover: { cooldownMs: 30_000, maxAttempts: 2 },
      createdAt: 1,
      updatedAt: 1
    },
    keys: [{ keyId: 'k1', label: 'k1', secret: ['sk', 'relay', 'test'].join('-') }],
    url: 'https://relay.example.com/v1/chat/completions',
    method: 'POST',
    body: Buffer.from(JSON.stringify({ model: 'm', stream: true, messages: [{ role: 'user', content: 'hi' }] })),
    cooldowns: new KeyCooldownTracker(),
    fetchUpstream
  })
  return { seen, result }
}
const refused = (message: string): Response => new Response(JSON.stringify({ error: { message } }), { status: 400 })

it('asks once more with the switch the refusal names', async () => {
  const { seen, result } = await ask((body) =>
    body.allow_missing_thinking === true ? new Response('data: [DONE]\n\n', { status: 200 }) : refused(REFUSAL)
  )
  expect(result.response.status).toBe(200)
  expect(seen).toHaveLength(2)
  expect(seen[0]).not.toHaveProperty('allow_missing_thinking')
  expect(seen[1]).toMatchObject({ allow_missing_thinking: true, stream: true, model: 'm' })
})

it('asks no third time, and passes any other refusal on unchanged', async () => {
  const again = await ask(() => refused(REFUSAL))
  expect(again.seen).toHaveLength(2)
  expect(again.result.response.status).toBe(400)
  const other = await ask(() => refused('max_tokens is too large'))
  expect(other.seen).toHaveLength(1)
  expect(await other.result.response.text()).toContain('max_tokens is too large')
})
