// CLI tests for Finding #3: read-only subordinate inspection on `bot tools --bot` and `bot connectors --bot`.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BOT_CONNECTORS_HANDLERS } from './bot-connectors'
import { BOT_TOOLS_HANDLERS } from './bot-tools'

describe('CLI subordinate read-only inspection (`bot tools --bot` & `bot connectors --bot`)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('falls back cleanly when problems refuses cross-bot probe and rejects `bot connectors --bot --offer`', async () => {
    const stdout: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      stdout.push(args.map(String).join(' '))
    })
    const client = {
      isRemote: false,
      call: vi.fn(async (method: string) => {
        if (method === 'bots.list') {
          return {
            result: {
              bots: [
                {
                  id: 'x-ops',
                  name: 'XOps',
                  agent: 'antigravity',
                  folderWorkspaceId: 'ws-x-ops',
                  chatSessionId: 'sess-x-ops',
                  paused: false
                }
              ],
              threadReplies: true
            }
          }
        }
        if (method === 'bots.tools.list') {
          return {
            result: {
              agent: 'antigravity',
              own: [{ name: 'notion', detail: 'https://mcp.notion.so', remote: true }],
              inherited: []
            }
          }
        }
        if (method === 'bots.tools.problems') {
          throw new Error('A bot can only manage its own tools.')
        }
        if (method === 'bots.connectors') {
          return { result: { bot: 'XOps', services: [], workspaces: [] } }
        }
        throw new Error(`Unexpected method ${method}`)
      })
    }

    await BOT_TOOLS_HANDLERS['bot tools']({
      flags: new Map([['bot', 'XOps']]),
      client: client as never,
      cwd: '/',
      json: false
    })
    expect(stdout.join('\n')).toContain('notion')

    stdout.length = 0
    await BOT_CONNECTORS_HANDLERS['bot connectors']({
      flags: new Map([['bot', 'XOps']]),
      client: client as never,
      cwd: '/',
      json: true
    })
    const connectorJson = JSON.parse(stdout.join('\n')) as {
      result?: { bot: string }
      bot?: string
    }
    expect(connectorJson.result?.bot ?? connectorJson.bot).toBe('XOps')

    await expect(
      BOT_CONNECTORS_HANDLERS['bot connectors']({
        flags: new Map([
          ['bot', 'XOps'],
          ['offer', 'slack']
        ]),
        client: client as never,
        cwd: '/',
        json: false
      })
    ).rejects.toThrow(/--bot is read-only/)
  })
})
