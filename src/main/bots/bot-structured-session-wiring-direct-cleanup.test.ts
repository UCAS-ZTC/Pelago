// Regression test for D069:
// Switching a bot session from an external engine (codex) to pelago-direct must clear stale
// launchedTools and sessionBotIds so launchTools.changed/outdated/hostChanges do not report drift.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import { botToolsPath } from './bot-tools-path'
import { botStructuredSessionWiring } from './bot-structured-session-wiring'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-d069-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('botStructuredSessionWiring clears stale external tool state on pelago-direct switch (D069)', () => {
  it('clears launchedTools and sessionBotIds when resolving tool servers for pelago-direct', async () => {
    const botHome = makeTempDir()
    const ownToolsFile = botToolsPath(botHome)
    mkdirSync(dirname(ownToolsFile), { recursive: true })
    writeFileSync(
      ownToolsFile,
      JSON.stringify({
        servers: [
          {
            id: 'srv-bot-own-1',
            name: 'bot-own',
            command: 'node',
            args: ['tool.js']
          }
        ]
      })
    )

    const bot: Bot = {
      id: 'bot-switch-1',
      name: 'Switcher',
      hostId: 'local',
      folder: 'bot-switch-1',
      folderWorkspaceId: 'fw-switch-1',
      agent: 'codex',
      avatar: null,
      paused: false,
      hostMcpServers: false,
      notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
      members: [],
      slack: null,
      chatSessionId: 'sess-switch-1',
      linear: null,
      github: null,
      createdAt: 0,
      updatedAt: 0
    }

    const wiring = botStructuredSessionWiring({
      store: () => ({
        getBots: () => [bot],
        getRepos: () => []
      }),
      bots: {
        endFirstRun: vi.fn(async () => {}),
        memory: {} as never
      },
      chats: {} as never,
      work: {
        turnNote: vi.fn(),
        handedOver: vi.fn(),
        turnEnded: vi.fn()
      },
      lookAround: {
        botOfLook: () => null,
        botOfTidyUp: () => null,
        lookTurnIsQuiet: () => false,
        update: vi.fn()
      },
      turnReplied: vi.fn()
    })

    const codexRecord = {
      sessionId: 'sess-switch-1',
      provider: 'codex',
      location: { executionHostId: 'local', wslDistro: null, workspaceId: 'folder:fw-switch-1' }
    } as unknown as AgentSessionRecord

    await wiring.resolveSessionToolServers(codexRecord, botHome, false, 'spawn-1')

    // Mutate the bot's own tools file so an external codex session would detect tool drift.
    writeFileSync(
      ownToolsFile,
      JSON.stringify({
        servers: [
          {
            id: 'srv-bot-own-1',
            name: 'bot-own',
            command: 'node',
            args: ['tool-v2.js']
          }
        ]
      })
    )
    expect(await wiring.launchTools.changed('sess-switch-1')).toBe(true)

    // Now switch the same session to pelago-direct: stale external launchedTools must be cleared.
    const directRecord = {
      ...codexRecord,
      provider: 'pelago-direct'
    } as unknown as AgentSessionRecord
    await wiring.resolveSessionToolServers!(directRecord, botHome, false, 'spawn-2')

    expect(await wiring.launchTools.changed('sess-switch-1')).toBe(false)
    expect(wiring.launchTools.outdated('sess-switch-1')).toBe(false)
    expect((await wiring.launchTools.hostChanges!('sess-switch-1')).size).toBe(0)
  })
})
