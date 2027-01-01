// Regression test for D083:
// Concurrent host MCP disablement or per-bot exclusion updates arriving while sessionMcpLaunchTools
// awaits entrancePath must never leak disabled non-relay host servers into the launched session.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { botToolsPath } from '../bots/bot-tools-path'
import { sessionMcpLaunchTools } from './session-mcp-launch'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-d083-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('sessionMcpLaunchTools enforces live exclusions after async entrancePath awaits (D083)', () => {
  it('omits host servers when host MCP is disabled or muted during entrancePath', async () => {
    const hostDir = makeTempDir()
    const botHome = makeTempDir()
    const hostFile = botToolsPath(hostDir)
    mkdirSync(dirname(hostFile), { recursive: true })
    writeFileSync(
      hostFile,
      JSON.stringify({
        servers: [
          {
            id: 'srv-concurrent-1',
            name: 'local-stdio',
            command: 'node',
            args: ['tool.js']
          }
        ]
      })
    )

    // Case 1: Host MCP disabled while entrancePath is awaiting.
    let hostEnabled = true
    const res1 = await sessionMcpLaunchTools(
      { id: 'bot-1', hostMcpServers: true, disabledHostMcpIds: [] },
      { sessionId: 'sess-1', provider: 'codex', location: { workspaceId: 'folder:fw-1' } },
      botHome,
      {
        hostFolder: hostDir,
        isHostMcpEnabled: () => hostEnabled,
        getDisabledHostMcpIds: () => [],
        entrancePath: async () => {
          hostEnabled = false
          return null
        }
      }
    )
    expect(res1.tools.servers.map((s) => s.name)).not.toContain('local-stdio')

    // Case 2: Specific server added to disabledHostMcpIds while entrancePath is awaiting.
    let disabledIds: string[] = []
    const res2 = await sessionMcpLaunchTools(
      { id: 'bot-1', hostMcpServers: true, disabledHostMcpIds: [] },
      { sessionId: 'sess-2', provider: 'codex', location: { workspaceId: 'folder:fw-1' } },
      botHome,
      {
        hostFolder: hostDir,
        isHostMcpEnabled: () => true,
        getDisabledHostMcpIds: () => disabledIds,
        entrancePath: async () => {
          disabledIds = ['srv-concurrent-1']
          return null
        }
      }
    )
    expect(res2.tools.servers.map((s) => s.name)).not.toContain('local-stdio')
  })
})
