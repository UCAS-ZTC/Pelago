// Regression test for D119:
// When currentExcludeIds changes without affecting a session's delivered servers (or when
// delivered === 'ignored'), sessionLaunchToolsChanged must sync host.excludeIds so subsequent
// turns short-circuit without re-reading the host MCP config file on every turn.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sessionLaunchToolsChanged, sessionMcpLaunchTools } from './session-mcp-launch'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-d119-'))
  writeFileSync(
    join(dir, 'mcp-servers.json'),
    JSON.stringify({
      version: 1,
      servers: [
        {
          id: 'srv-alpha',
          name: 'alpha',
          enabled: true,
          transport: { type: 'http', url: 'https://example.invalid/mcp' }
        }
      ]
    }),
    'utf8'
  )
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('sessionLaunchToolsChanged syncs host.excludeIds when unchanged (D119)', () => {
  it('updates host.excludeIds after a non-touching exclusion edit and after ignored delivery', async () => {
    const relay = {
      grant: async () => ({ origin: 'http://127.0.0.1:43210', token: 'tok' }),
      hostRevocationGeneration: () => 0
    }
    const bot = { id: 'bot-mcp-1', hostMcpServers: true, disabledHostMcpIds: [] as string[] }
    const { launched } = await sessionMcpLaunchTools(
      bot,
      { sessionId: 'sess-mcp-1', provider: 'claude', location: { workspaceId: 'folder:bot-mcp-1' } },
      dir,
      { relay, hostFolder: dir }
    )
    expect(launched?.host).not.toBeNull()
    expect(launched!.host!.excludeIds).toBeUndefined()

    // Muting a server ID not present in this session's delivered set does not touch the session,
    // so host.excludeIds must advance to ['srv-unrelated'] to restore O(1) short-circuiting.
    const changed = await sessionLaunchToolsChanged(
      launched!,
      new Set(['alpha']),
      ['srv-unrelated']
    )
    expect(changed).toBe(false)
    expect(launched!.host!.excludeIds).toEqual(['srv-unrelated'])

    // Similarly, when delivered === 'ignored', host.excludeIds must sync too.
    const changedIgnored = await sessionLaunchToolsChanged(launched!, 'ignored', ['srv-alpha'])
    expect(changedIgnored).toBe(false)
    expect(launched!.host!.excludeIds).toEqual(['srv-alpha'])
  })
})
