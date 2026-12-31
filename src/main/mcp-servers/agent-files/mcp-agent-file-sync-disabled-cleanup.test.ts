// Regression test for D078:
// Disabling an external agent in settings must still clean up Pelago's ledger-tracked MCP bridge
// entries from that agent's config file and clear the ledger instead of leaving stale entries behind.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agentMcpConfigLocations } from '../agent-configs/agent-mcp-config-locations'
import { setMcpAgentFileAllowed } from '../mcp-host-list'
import { addMcpServers } from '../mcp-host-list-add'
import { McpAgentFileLedger } from './mcp-agent-file-ledger'
import { syncMcpAgentFiles, type McpAgentFileSyncDeps } from './mcp-agent-file-sync'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('syncMcpAgentFiles cleans up ledger-tracked entries when an external agent is disabled (D078)', () => {
  it('removes Pelago bridge entries and clears the ledger after cursor is disabled', async () => {
    const folder = makeTempDir('pelago-d078-list-')
    const homeDir = makeTempDir('pelago-d078-home-')
    const userDataPath = makeTempDir('pelago-d078-ud-')
    const context = { homeDir, env: {}, platform: 'linux' as const }
    const [cursorLoc] = await agentMcpConfigLocations('cursor', context)
    mkdirSync(join(homeDir, '.cursor'), { recursive: true })
    const original = JSON.stringify(
      { mcpServers: { userOwn: { command: 'npx', args: ['user-tool'] } } },
      null,
      2
    )
    writeFileSync(cursorLoc!.path, original)

    await addMcpServers(
      [{ name: 'host-tool', command: 'node', args: ['host.js'] }],
      { nameGiven: true },
      folder
    )
    await setMcpAgentFileAllowed('cursor', true, folder)

    const ledger = new McpAgentFileLedger(join(folder, '.orca', 'agent-files-ledger.json'))
    const baseDeps: Omit<McpAgentFileSyncDeps, 'isAgentEnabled'> = {
      folder,
      userDataPath,
      launcher: '/usr/local/bin/pelago',
      context,
      ledger,
      log: () => {}
    }

    // 1. While cursor is enabled, sync writes Pelago's bridge entry and records it in the ledger.
    await syncMcpAgentFiles({ ...baseDeps, isAgentEnabled: (a) => a === 'cursor' })
    const syncedText = readFileSync(cursorLoc!.path, 'utf8')
    expect(syncedText).toContain('host-tool')
    expect(Object.keys((await ledger.read()).files)).toContain(cursorLoc!.path)

    // 2. User disables cursor in settings (no enabled file agents left): Pelago must still remove its
    //    previously-written bridge entry from cursor's config file and clear the ledger!
    await syncMcpAgentFiles({ ...baseDeps, isAgentEnabled: () => false })
    const cleanedText = readFileSync(cursorLoc!.path, 'utf8')
    expect(cleanedText).toContain('userOwn')
    expect(cleanedText).not.toContain('host-tool')
    expect(Object.keys((await ledger.read()).files)).toEqual([])
  })
})
