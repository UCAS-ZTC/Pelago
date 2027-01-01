// Regression tests for D070:
// BotToolRelay must track the admitted RelayCall and failure label for employee-tools entrance
// requests so credential revocation returns 404 SESSION_ENDED and 5xx failures log with label.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BotToolRelay } from './bot-tool-relay'

const ENTRANCE_KEY_1 = 'A'.repeat(43)
const ENTRANCE_KEY_2 = 'B'.repeat(43)

describe('BotToolRelay employee-tools entrance abort & failure attribution (D070)', () => {
  let relay: BotToolRelay | null = null

  afterEach(() => {
    relay?.close()
    relay = null
  })

  it('returns 404 SESSION_ENDED instead of 502 when a bot token is revoked during an employee-tools call', async () => {
    relay = new BotToolRelay(async () => new Response('unused'))
    let startedResolve!: () => void
    const started = new Promise<void>((resolve) => {
      startedResolve = resolve
    })
    relay.toolEntrance = {
      handle: async ({ signal }) => {
        startedResolve()
        await new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        })
        return true
      }
    }

    const grant = await relay.grant('bot-ent-1', { bot: '/tmp/bot-ent-1' })
    const reqPromise = fetch(`${grant.origin}/employee-tools/${ENTRANCE_KEY_1}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${grant.token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    })

    await started
    await relay.revoke('bot-ent-1')

    const res = await reqPromise
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'This tool’s session ended. Start a new one.' })
  })

  it('logs the employee-tools failure label when the entrance handler throws unexpectedly', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      relay = new BotToolRelay(async () => new Response('unused'))
      relay.toolEntrance = {
        handle: async () => {
          throw new Error('unexpected entrance boom')
        }
      }

      const grant = await relay.grant('bot-ent-2', { bot: '/tmp/bot-ent-2' })
      const res = await fetch(`${grant.origin}/employee-tools/${ENTRANCE_KEY_2}/mcp`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${grant.token}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
      })

      expect(res.status).toBe(502)
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('[bot-tool-relay] bot-ent-2 employee-tools POST failed:')
      )
    } finally {
      warnSpy.mockRestore()
    }
  })
})
