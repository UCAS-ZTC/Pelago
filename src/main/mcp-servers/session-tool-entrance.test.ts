// Pelago's own tool entrance among a session's servers: a server of the owner's under its name always wins.
import { describe, expect, it } from 'vitest'
import type { BotToolServer } from '../../shared/bot-tools'
import { deliverHostMcpServers, isSessionToolEntrance, sessionHostMcpDelivered } from './session-host-mcp-delivery'
import { SessionMcpTools } from './session-mcp-tools'

const relay = { grant: async () => ({ origin: 'http://127.0.0.1:1', token: 'token' }) }
const bot = { botId: 'ada', folder: '/tmp/ada' }
const launch = { bot, agent: 'codex', entrancePath: '/employee-tools/key/mcp' }
const named = (name: string): BotToolServer => ({ name, command: 'x', args: [] })

describe('the tool entrance of a session', () => {
  it('is a relayed server with the employee’s token, and not one of the host list', async () => {
    const tools = await SessionMcpTools.for(relay, launch, {})
    expect(tools.servers).toEqual([
      { name: 'pelago', url: 'http://127.0.0.1:1/employee-tools/key/mcp', transport: 'http', headers: { authorization: 'Bearer token' } }
    ])
    expect(tools.relayed).toBe(true)
    expect(tools.hostNames.size).toBe(0)
    await deliverHostMcpServers('s1', 'Codex', tools, async () => [])
    expect(isSessionToolEntrance('s1', 'pelago')).toBe(true)
    expect(isSessionToolEntrance('s1', 'other')).toBe(false)
    expect(isSessionToolEntrance('s2', 'pelago')).toBe(false)
    expect(sessionHostMcpDelivered('s1')).toEqual(new Set())
  })

  it('stays away when the bot, the host list or the agent’s own config has that name', async () => {
    const own = await SessionMcpTools.for(relay, launch, { own: [named('Pelago')] })
    const host = await SessionMcpTools.for(relay, launch, { host: { folder: '/tmp/h', servers: [named('pelago')] } })
    for (const tools of [own, host]) {
      expect(tools.entrance).toBeNull()
      expect(tools.servers).toHaveLength(1)
    }
    const offered = await SessionMcpTools.for(relay, launch, { own: [named('git')] })
    const kept = await deliverHostMcpServers('s3', 'Codex', offered, async () => ['PELAGO'])
    expect(kept.servers.map(({ name }) => name)).toEqual(['git'])
    expect(isSessionToolEntrance('s3', 'pelago')).toBe(false)
  })

  it('is forgotten when the chat starts again without it', async () => {
    await deliverHostMcpServers('s4', 'Codex', await SessionMcpTools.for(relay, launch, {}), async () => [])
    await deliverHostMcpServers('s4', 'Codex', await SessionMcpTools.for(relay, { bot, agent: 'codex' }, {}), async () => [])
    expect(isSessionToolEntrance('s4', 'pelago')).toBe(false)
  })
})
