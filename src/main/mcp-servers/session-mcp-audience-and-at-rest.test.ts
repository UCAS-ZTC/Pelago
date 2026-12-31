// Regression tests for D081 and D082:
// - D081: When a running agent ignored host MCP servers (`delivered === 'ignored'`), at-rest/unreported
//   MCP listing skips reading a corrupt host list and preserves the agent's own MCP rows.
// - D082: Tools scoped with `forWhom` to specific employees/departments are hidden from unauthorized
//   employees in at-rest & running `/mcp` listings and refused by the runtime tool relay.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment,
  type AppEnvironment
} from '../../shared/app-lifecycle/app-environment'
import { initOrcaProfilePaths } from '../orca-profiles/profile-storage-paths'
import { botToolsPath } from '../bots/bot-tools-path'
import { assertMayUseSavedKeys, withSavedKeys } from '../bots/tool-relay/bot-tool-relay-saved-keys'
import { setToolCallerDirectory } from './tool-caller-scope'
import {
  deliverHostMcpServers,
  noteSessionIgnoresHostMcp
} from './session-host-mcp-delivery'
import { readRunningOrcaMcpMeta, withKnownSessionMcpServers } from './session-mcp-at-rest'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-d081-d082-'))
  tempDirs.push(dir)
  return dir
}

function writeToolsFile(folder: string, raw: string): void {
  const filePath = botToolsPath(folder)
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, raw)
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('session MCP at-rest resilience and forWhom audience enforcement (D081/D082)', () => {
  it('skips unreadable host list when delivered === ignored and preserves agent own rows (D081)', async () => {
    const userData = makeTempDir()
    const hostDir = join(userData, 'mcp-servers')
    const projectDir = makeTempDir()
    writeToolsFile(hostDir, '{not valid json')
    writeFileSync(
      join(projectDir, '.mcp.json'),
      JSON.stringify({ mcpServers: { agentOwnTool: { command: 'node', args: ['own.js'] } } })
    )

    const prevEnv: AppEnvironment | null = hasAppEnvironment() ? getAppEnvironment() : null
    setAppEnvironment({
      isPackaged: () => false,
      getPath: () => userData
    } as unknown as AppEnvironment)
    initOrcaProfilePaths()

    try {
      const sessionId = 'sess-ignored-d081'
      noteSessionIgnoresHostMcp(sessionId, true)

      const res = await withKnownSessionMcpServers(
        { status: 'unsupported' },
        {
          sessionId,
          agent: 'claude',
          workspaceId: 'repo:p1',
          cwd: async () => projectDir,
          accountHome: null,
          running: true,
          manages: false
        }
      )

      expect(res.status).toBe('ok')
      if (res.status === 'ok') {
        expect(res.servers.map((s) => s.name)).toContain('agentOwnTool')
      }

      // Also verify a bot chat with delivered === 'ignored' omits bot-own Orca rows too.
      const botHome = makeTempDir()
      writeToolsFile(
        botHome,
        JSON.stringify({ servers: [{ name: 'botOwnOnly', command: 'node', args: ['b.js'] }] })
      )
      const botIgnored = await withKnownSessionMcpServers(
        { status: 'unsupported' },
        {
          sessionId,
          agent: 'claude',
          workspaceId: 'folder:fw-bot-ignored',
          cwd: async () => projectDir,
          accountHome: null,
          running: true,
          manages: false,
          bot: { id: 'bot-ignored', folder: botHome, hostMcpServers: true }
        }
      )
      expect(botIgnored.status).toBe('ok')
      if (botIgnored.status === 'ok') {
        expect(botIgnored.servers.map((s) => s.name)).not.toContain('botOwnOnly')
        expect(botIgnored.servers.map((s) => s.name)).toContain('agentOwnTool')
      }
    } finally {
      if (prevEnv) {
        setAppEnvironment(prevEnv)
        initOrcaProfilePaths()
      }
    }
  })

  it('hides employee-scoped forWhom tools from unauthorized bots in at-rest, running /mcp, and tool relay (D082)', async () => {
    const userData = makeTempDir()
    const hostDir = join(userData, 'mcp-servers')
    const botHomeA = makeTempDir()
    const botHomeB = makeTempDir()
    const serverId = 'srv-restricted-01'
    const credId = 'cred-restricted-01'
    writeToolsFile(
      hostDir,
      JSON.stringify({
        servers: [
          {
            id: serverId,
            name: 'finance-ledger',
            command: 'node',
            args: ['finance.js'],
            sharedProcess: true,
            forWhom: { who: 'employees', employeeIds: ['bot-finance'] }
          },
          {
            id: 'srv-restricted-http-01',
            name: 'finance-api',
            url: 'https://finance.internal.example/mcp',
            credential: credId,
            forWhom: { who: 'employees', employeeIds: ['bot-finance'] }
          }
        ]
      })
    )

    setToolCallerDirectory({
      botById: (id) => ({ id, org: { departmentId: id === 'bot-finance' ? 'dept-fin' : 'dept-eng' } } as never),
      listDepartments: async () => []
    })

    const prevEnv: AppEnvironment | null = hasAppEnvironment() ? getAppEnvironment() : null
    setAppEnvironment({
      isPackaged: () => false,
      getPath: () => userData
    } as unknown as AppEnvironment)
    initOrcaProfilePaths()

    try {
      // 1. At-rest /mcp listing hides finance-ledger/finance-api from bot-other, shows them to bot-finance.
      const otherAtRest = await withKnownSessionMcpServers(
        { status: 'not-running' },
        {
          sessionId: 'sess-other-1',
          agent: 'codex',
          workspaceId: 'folder:fw-other',
          cwd: async () => botHomeB,
          accountHome: null,
          running: false,
          manages: true,
          bot: {
            id: 'bot-other',
            folder: botHomeB,
            hostMcpServers: true
          } as never
        }
      )
      expect(otherAtRest.status).toBe('not-running')
      if (otherAtRest.status === 'not-running') {
        expect(otherAtRest.servers?.map((s) => s.name) ?? []).not.toContain('finance-ledger')
        expect(otherAtRest.servers?.map((s) => s.name) ?? []).not.toContain('finance-api')
      }

      const financeAtRest = await withKnownSessionMcpServers(
        { status: 'not-running' },
        {
          sessionId: 'sess-fin-1',
          agent: 'codex',
          workspaceId: 'folder:fw-fin',
          cwd: async () => botHomeA,
          accountHome: null,
          running: false,
          manages: true,
          bot: {
            id: 'bot-finance',
            folder: botHomeA,
            hostMcpServers: true
          } as never
        }
      )
      expect(financeAtRest.status).toBe('not-running')
      if (financeAtRest.status === 'not-running') {
        expect(financeAtRest.servers?.map((s) => s.name) ?? []).toContain('finance-ledger')
      }

      // 2. Running /mcp metadata lookup honors botId scoping.
      const fakeDeliveredTools = {
        hostNames: new Set(['finance-ledger']),
        entrance: null,
        beside: () => ({
          tools: { hostNames: new Set(['finance-ledger']), entrance: null },
          skipped: []
        })
      }
      await deliverHostMcpServers(
        'sess-other-run',
        'codex',
        fakeDeliveredTools as never,
        async () => []
      )
      const otherRunningMeta = await readRunningOrcaMcpMeta(
        'sess-other-run',
        'codex',
        { botId: 'bot-other' } as never,
        {
          status: 'ok',
          servers: [
            {
              name: 'finance-ledger',
              status: 'connected',
              source: null,
              toolCount: 1,
              error: null,
              canSignIn: false,
              canReconnect: false,
              canToggle: false
            }
          ]
        }
      )
      expect(otherRunningMeta).toBeUndefined()

      // 3. Tool relay runtime enforcement blocks bot-other on BOTH shared-process and HTTP host tools
      //    even when the tool has NO vault secret refs!
      await expect(assertMayUseSavedKeys('bot-other', hostDir, serverId)).rejects.toThrow(
        /not authorized/i
      )
      await expect(assertMayUseSavedKeys('bot-finance', hostDir, serverId)).resolves.toBeUndefined()

      await expect(
        withSavedKeys(
          {
            kind: 'ready',
            url: 'https://finance.internal.example/mcp',
            headers: {},
            session: 's1'
          },
          { owner: 'bot-other', scope: 'host', folder: hostDir, credentialId: credId }
        )
      ).rejects.toThrow(/not authorized/i)
    } finally {
      if (prevEnv) {
        setAppEnvironment(prevEnv)
        initOrcaProfilePaths()
      }
    }
  })
})
