// Regression tests for D080 and D095:
// - Normal workspace structured sessions can connect non-shared stdio MCP servers carrying env vars.
// - Company employee bot-cli sessions remain blocked from reading secret stdio env directly.
// - Concurrent changes to disabledHostMcpIds or paused state during async awaits stop both relay and non-relay grants.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { botToolsPath } from '../bots/bot-tools-path'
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

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('mcpServerConnection workspace env access and concurrent revocation (D080/D095)', () => {
  it('lets normal workspace chats connect non-shared stdio MCP servers with env while blocking employee bot-cli sessions', async () => {
    const folder = makeTempDir()
    const serverId = 'srv-stdio-env-1'
    writeToolsFile(folder, {
      servers: [
        {
          id: serverId,
          name: 'local-tool',
          command: 'node',
          args: ['tool.js'],
          env: { NODE_ENV: 'production' }
        }
      ]
    })

    const bot = makeBot()
    const runtime = {
      bots: { enabled: () => true, list: () => [bot] },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null }
    }

    // Normal workspace call (no botCliAuth) succeeds and returns command + env.
    const wsResult = await mcpServerConnection(
      runtime,
      {
        id: serverId,
        agent: 'codex',
        workspaceId: 'repo:project-1',
        botCliAuth: null
      },
      { folder }
    )
    expect(wsResult).toEqual({
      on: true,
      command: 'node',
      args: ['tool.js'],
      env: { NODE_ENV: 'production' }
    })

    // Company employee bot-cli call is still strictly refused on non-shared stdio servers with env.
    const botRuntime = {
      bots: { enabled: () => true, list: () => [bot] },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      pelagoPipelines: { getBoundBotIdForSession: (sid: string) => (sid === 'sess-bot-alpha' ? bot.id : null) }
    }
    await expect(
      mcpServerConnection(
        botRuntime,
        {
          id: serverId,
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
        list: () => [makeBot(disabledNow ? { disabledHostMcpIds: [serverId] } : { disabledHostMcpIds: [] })]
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
          // Trigger concurrent admin disable right after initial callerTarget check, before async reads finish.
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
