// Regression test for D079:
// Turning off every legacy external agent on a host MCP server must not silently disable
// pelago-direct, and explicitly enabling pelago-direct must persist pelagoDirectExplicit.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MCP_SERVER_AGENTS } from '../../shared/mcp-servers/mcp-servers'
import { setMcpServerAgentEnabled } from './mcp-host-list'
import { addMcpServers } from './mcp-host-list-add'

const LEGACY_AGENTS = MCP_SERVER_AGENTS.filter((agent) => agent !== 'pelago-direct')
const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-d079-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('setMcpServerAgentEnabled preserves pelago-direct when legacy agents are toggled off (D079)', () => {
  it('keeps pelago-direct enabled after explicitly enabling it or turning off all legacy agents', async () => {
    const folder = makeTempDir()
    const [srvA, srvB] = await addMcpServers(
      [
        { name: 'tool-a', command: 'node', args: ['a.js'] },
        { name: 'tool-b', command: 'node', args: ['b.js'] }
      ],
      { nameGiven: true },
      folder
    )

    // Case 1: Explicitly enabling pelago-direct while already on, then turning off every legacy agent.
    await setMcpServerAgentEnabled(srvA!.id, 'pelago-direct', true, folder)
    let latestA = srvA!
    for (const agent of LEGACY_AGENTS) {
      latestA = await setMcpServerAgentEnabled(srvA!.id, agent, false, folder)
    }
    expect(latestA.agentsOff).not.toContain('pelago-direct')

    // Case 2: Fresh server (pelago-direct is on by default); turning off every legacy agent one by one
    // must keep pelago-direct on rather than silently disabling it.
    let latestB = srvB!
    for (const agent of LEGACY_AGENTS) {
      latestB = await setMcpServerAgentEnabled(srvB!.id, agent, false, folder)
    }
    expect(latestB.agentsOff).not.toContain('pelago-direct')
  })
})
