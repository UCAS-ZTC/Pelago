// Regression tests for D080 and D095:
// - Normal workspace chats (`kind: 'workspace'`) can connect plain-env local stdio MCP servers.
// - Vault-referenced stdio MCP servers MUST route through shared process relay (never return plaintext/vault refs
//   directly) and MUST be refused if not running as a shared process.
// - Workspace tokens CANNOT impersonate employee sessions, group members, structured workers, or bot homes.
// - Company employee bot-cli sessions remain blocked from reading secret stdio env directly.
// - Concurrent changes to disabledHostMcpIds or paused state during async awaits stop both relay and non-relay grants.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment,
  type AppEnvironment
} from '../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../shared/bot-types'
import type { OrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { botToolsPath } from '../bots/bot-tools-path'
import { structuredWorkerProcessIncarnation } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import type { BotCliAuthSession } from '../runtime/rpc/server/bot-cli-auth-tokens'
import { mcpServerConnection } from './mcp-server-connection'

const tempDirs: string[] = []

function writeToolsFile(folder: string, payload: unknown): void {
  const filePath = botToolsPath(folder)
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify(payload))
}

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-mcp-conn-'))
  tempDirs.push(dir)
  return dir
}

function makeBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-alpha',
    name: 'Alpha',
    hostId: 'local',
    folder: 'bot-alpha',
    folderWorkspaceId: 'fw-bot-alpha',
    agent: 'codex',
    avatar: null,
    chatSessionId: 'sess-bot-alpha',
    paused: false,
    hostMcpServers: true,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides
  }
}

let prevAppEnv: AppEnvironment | null = null

beforeEach(() => {
  prevAppEnv = hasAppEnvironment() ? getAppEnvironment() : null
  const appDir = makeTempDir()
  setAppEnvironment({
    isPackaged: () => true,
    getPath: () => appDir
  } as unknown as AppEnvironment)
})

afterEach(() => {
  if (prevAppEnv) {
    setAppEnvironment(prevAppEnv)
    prevAppEnv = null
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('mcpServerConnection workspace env access, vault fence, impersonation block, and concurrent revocation (D080/D095)', () => {
  it('lets kind:workspace connect plain-env local stdio servers while routing/refusing vault refs and blocking employee bot-cli sessions', async () => {
    const folder = makeTempDir()
    const plainId = 'srv-stdio-env-1'
    const vaultSharedId = 'srv-vault-shared-1'
    const vaultUnsharedId = 'bad'
    const vaultCmdId = 'srv-vault-cmd-1'
    writeToolsFile(folder, {
      servers: [
        {
          id: plainId,
          name: 'local-tool',
          command: 'node',
          args: ['tool.js'],
          env: { NODE_ENV: 'production' }
        },
        {
          id: vaultSharedId,
          name: 'vault-shared-tool',
          command: 'node',
          args: ['vault-tool.js'],
          env: { API_KEY: '${vault:prod-api}' }
        },
        {
          id: vaultUnsharedId,
          name: 'vault-unshared-tool',
          command: 'node',
          args: ['vault-unshared.js'],
          env: { API_KEY: '${vault:prod-api}' }
        },
        {
          id: vaultCmdId,
          name: 'vault-cmd-tool',
          command: '${vault:cmd-secret}',
          args: []
        }
      ]
    })

    const bot = makeBot()
    const workerSession = 'orca_sess_cccccccc-cccc-4ccc-8ccc-cccccccccccc' as OrcaSessionId
    const workerIncarnation = structuredWorkerProcessIncarnation(workerSession)
    const runtime = {
      bots: { enabled: () => true, list: () => [bot] },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      getExistingOrchestrationDb: () => ({
        getWorkerTerminalResourceByProcessIncarnation: () => undefined,
        hasRecordedStructuredWorkerSession: (s: string, p: string) =>
          s === workerSession && p === workerIncarnation
      }),
      pelagoPipelines: {
        getBoundBotIdForSession: (sid: string) => (sid === 'sess-bot-alpha' ? bot.id : null)
      }
    }
    const wsAuth = { kind: 'workspace', sessionId: null } as unknown as BotCliAuthSession

    // 1. Workspace token connects plain-env local stdio server (same as upstream Orca).
    const wsResult = await mcpServerConnection(
      runtime as never,
      {
        id: plainId,
        agent: 'codex',
        workspaceId: 'repo:project-1',
        callerSessionId: 'sess-workspace-1',
        botCliAuth: wsAuth
      },
      { folder }
    )
    expect(wsResult).toEqual({
      on: true,
      command: 'node',
      args: ['tool.js'],
      env: { NODE_ENV: 'production' }
    })

    // 2. Vault-referenced stdio server with valid ID routes via shared process relay (no plaintext secrets returned!).
    const grant = vi.fn(async () => ({ origin: 'http://127.0.0.1:19876', token: 'relay-ws-tok' }))
    const wsVaultShared = await mcpServerConnection(
      runtime as never,
      {
        id: vaultSharedId,
        agent: 'codex',
        workspaceId: 'repo:project-1',
        callerSessionId: 'sess-workspace-1',
        botCliAuth: wsAuth
      },
      { folder, relay: { grant } }
    )
    expect(wsVaultShared).toEqual({
      on: true,
      url: `http://127.0.0.1:19876/mcp-processes/${vaultSharedId}/mcp`,
      headers: { authorization: 'Bearer relay-ws-tok' }
    })
    expect('env' in wsVaultShared).toBe(false)

    // 3. Vault-referenced stdio servers NOT eligible for shared process MUST be refused (env or command vault ref).
    await expect(
      mcpServerConnection(
        runtime as never,
        {
          id: vaultUnsharedId,
          agent: 'codex',
          workspaceId: 'repo:project-1',
          callerSessionId: 'sess-workspace-1',
          botCliAuth: wsAuth
        },
        { folder }
      )
    ).rejects.toThrow(/vault|shared process/i)

    await expect(
      mcpServerConnection(
        runtime as never,
        {
          id: vaultCmdId,
          agent: 'codex',
          workspaceId: 'repo:project-1',
          callerSessionId: 'sess-workspace-1',
          botCliAuth: wsAuth
        },
        { folder }
      )
    ).rejects.toThrow(/vault|shared process/i)

    // 4. Workspace token CANNOT impersonate an employee, group member, persisted structured worker, or bot home.
    for (const badCaller of [
      { callerSessionId: 'sess-bot-alpha', workspaceId: 'repo:project-1' },
      { callerSessionId: 'bot-group-member-grp-1-bot-alpha', workspaceId: 'repo:project-1' },
      { callerSessionId: workerSession, workspaceId: 'repo:project-1' },
      { botToken: ['spoofed', 'bot', 'tok'].join('-'), workspaceId: 'repo:project-1' },
      { workspaceId: 'folder:fw-bot-alpha' }
    ]) {
      await expect(
        mcpServerConnection(
          runtime as never,
          { id: plainId, agent: 'codex', ...badCaller, botCliAuth: wsAuth },
          { folder }
        )
      ).rejects.toThrow()
    }

    // 5. Company employee bot-cli call is still strictly refused on non-shared stdio servers with env.
    await expect(
      mcpServerConnection(
        runtime as never,
        {
          id: plainId,
          agent: 'codex',
          workspaceId: 'folder:fw-bot-alpha',
          callerSessionId: 'sess-bot-alpha',
          botCliAuth: { kind: 'session', sessionId: 'sess-bot-alpha' }
        },
        { folder }
      )
    ).rejects.toThrow(/shared process mode/i)
  })

  it('blocks relay grant when an admin adds the server to disabledHostMcpIds concurrently during mcpServerConnection (D080)', async () => {
    const folder = makeTempDir()
    const serverId = 'srv-shared-race-1'
    writeToolsFile(folder, {
      servers: [
        {
          id: serverId,
          name: 'shared-tool',
          command: 'node',
          args: ['shared.js'],
          sharedProcess: true
        }
      ]
    })

    let disabledNow = false
    const grant = vi.fn(async () => ({ origin: 'http://127.0.0.1:12345', token: 'relay-tok-1' }))
    const runtime = {
      bots: {
        enabled: () => true,
        list: () => [
          makeBot(disabledNow ? { disabledHostMcpIds: [serverId] } : { disabledHostMcpIds: [] })
        ]
      },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      pelagoPipelines: {
        getBoundBotIdForSession: (sid: string) => (sid === 'sess-bot-alpha' ? 'bot-alpha' : null)
      }
    }

    const res = await mcpServerConnection(
      runtime,
      {
        id: serverId,
        agent: 'codex',
        workspaceId: 'folder:fw-bot-alpha',
        callerSessionId: 'sess-bot-alpha',
        botCliAuth: { kind: 'session', sessionId: 'sess-bot-alpha' }
      },
      {
        folder,
        relay: {
          grant,
          hostRevocationGeneration: () => {
            disabledNow = true
            return 1
          }
        }
      }
    )
    expect(res).toEqual({ on: false })
    expect(grant).not.toHaveBeenCalled()
  })

  it('blocks non-shared stdio return when a bot is paused or loses the server concurrently during async reads (D080)', async () => {
    const folder = makeTempDir()
    const serverId = 'srv-plain-race-1'
    writeToolsFile(folder, {
      servers: [
        {
          id: serverId,
          name: 'plain-tool',
          command: 'node',
          args: ['plain.js']
        }
      ]
    })

    let pausedNow = false
    const runtime = {
      bots: {
        enabled: () => true,
        list: () => [makeBot({ paused: pausedNow })]
      },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      pelagoPipelines: {
        getBoundBotIdForSession: (sid: string) => (sid === 'sess-bot-alpha' ? 'bot-alpha' : null)
      }
    }

    await expect(
      mcpServerConnection(
        runtime,
        {
          id: serverId,
          agent: 'codex',
          workspaceId: 'folder:fw-bot-alpha',
          callerSessionId: 'sess-bot-alpha',
          botCliAuth: { kind: 'session', sessionId: 'sess-bot-alpha' }
        },
        {
          folder,
          relay: {
            grant: vi.fn(),
            hostRevocationGeneration: () => {
              pausedNow = true
              return 1
            }
          }
        }
      )
    ).rejects.toThrow(/paused/i)
  })
})
