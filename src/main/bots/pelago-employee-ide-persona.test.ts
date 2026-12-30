import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { localBotHomeFilesystem } from './bot-home'
import { createBotMemoryRecord } from './bot-memory-record'
import { buildPelagoEmployeeIdePersona } from './pelago-employee-ide-persona'
import { botStructuredSessionWiring } from './bot-structured-session-wiring'
import { SessionMcpTools } from '../mcp-servers/session-mcp-tools'

const tempDirs: string[] = []
const DUMMY_OPENAI_KEY = ['sk', '123456789012345678901234567890'].join('-')

function setupBotRoot() {
  const root = mkdtempSync(join(tmpdir(), 'pelago-ide-persona-'))
  tempDirs.push(root)
  mkdirSync(join(root, 'dev-bot'), { recursive: true })
  mkdirSync(join(root, '_shared'), { recursive: true })
  mkdirSync(join(root, '_departments', 'dept-eng'), { recursive: true })
  writeFileSync(join(root, 'dev-bot', 'SOUL.md'), 'Always write clean TypeScript and tests.', 'utf8')
  writeFileSync(join(root, 'dev-bot', 'MEMORY.md'), 'Prefer pure functions.', 'utf8')
  writeFileSync(
    join(root, '_shared', 'SOUL.md'),
    `Company Charter: Always sign PR summaries with [ACME-ENG]. Secret ${DUMMY_OPENAI_KEY} should be redacted.`,
    'utf8'
  )
  writeFileSync(join(root, '_shared', 'MEMORY.md'), 'Use strict ESLint rules.', 'utf8')
  writeFileSync(
    join(root, '_departments', 'dept-eng', 'MEMORY.md'),
    'Engineering Dept Rule: Add unit tests for every bug fix.',
    'utf8'
  )
  return root
}

function makeBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-dev-1',
    name: '陈明',
    folder: 'dev-bot',
    folderWorkspaceId: 'ws-bot-home',
    agent: 'pelago-direct',
    hostId: 'local',
    createdAt: 1,
    org: { role: 'member', title: '高级研发工程师', departmentId: 'dept-eng', department: '研发部' },
    modelFabric: { providerId: 'ztc-fuse', modelId: 'group/gm' },
    ...overrides
  } as Bot
}

function makeSessionRecord(overrides: Partial<AgentSessionRecord> = {}): AgentSessionRecord {
  return {
    schemaVersion: 2,
    sessionId: 'sess-ide-12345',
    location: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: 'wt-project-repo',
      workspaceKind: 'git-worktree'
    },
    provider: 'pelago-direct',
    providerHandleChain: [],
    accountHome: { variable: 'CODEX_HOME', path: '/tmp/home' },
    lease: {
      sessionId: 'sess-ide-12345',
      runtimeKind: 'native',
      runtimeFence: 1,
      handoffStage: null,
      provenHandleLinkId: null,
      ownerProcess: null,
      reservedSpawnToken: null,
      leaseDeadlineAt: 0,
      lastRenewedAt: 0,
      handoffOperationId: null,
      claimKeyId: 'k',
      claimStatus: 'released',
      unreconciled: false,
      deathEvidence: null
    },
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('pelago-employee-ide-persona & botStructuredSessionWiring isolation', () => {
  it('assembles SOUL, Company Charter, Department Charter & Memory and redacts secrets', async () => {
    const root = setupBotRoot()
    const bot = makeBot()
    const text = await buildPelagoEmployeeIdePersona({
      bot,
      departments: [
        {
          deptId: 'dept-eng',
          name: '研发部',
          charter: 'Ship reliable, tested code.',
          parentDeptId: null,
          headBotId: null,
          createdAt: 1,
          updatedAt: 1
        } as never
      ],
      botsRoot: root
    })

    expect(text).toContain('Active Company Employee Identity: 陈明')
    expect(text).toContain('Always write clean TypeScript and tests.')
    expect(text).toContain('Company Charter: Always sign PR summaries with [ACME-ENG].')
    expect(text).not.toContain(DUMMY_OPENAI_KEY)
    expect(text).toContain('Ship reliable, tested code.')
    expect(text).toContain('Engineering Dept Rule: Add unit tests for every bug fix.')
    expect(text).toContain('Prefer pure functions.')
  })

  it('respects inheritSharedSoul=false and inheritSharedMemory=false flags', async () => {
    const root = setupBotRoot()
    const bot = makeBot({ inheritSharedSoul: false, inheritSharedMemory: false })
    const text = await buildPelagoEmployeeIdePersona({ bot, botsRoot: root })

    expect(text).toContain('Always write clean TypeScript and tests.')
    expect(text).not.toContain('[ACME-ENG]')
    expect(text).not.toContain('Use strict ESLint rules.')
  })

  it('attributes persona-bound IDE sessions to the employee while keeping botToolsToken and isBotHome strictly isolated', async () => {
    const activeBot = makeBot()
    const pausedBot = makeBot({ id: 'bot-paused', name: 'Paused', paused: true })
    const wiring = botStructuredSessionWiring({
      store: () => ({
        getBots: () => [activeBot, pausedBot],
        getRepos: () => []
      }),
      bots: {
        endFirstRun: async () => {},
        memory: (() => null) as never
      },
      chats: {
        messagesSince: async () => [],
        lastReply: async () => null
      } as never,
      work: {
        turnNote: async () => null,
        handedOver: () => {},
        turnEnded: () => {}
      },
      lookAround: {
        botOfLook: () => null,
        botOfTidyUp: () => null,
        lookTurnIsQuiet: () => false,
        update: vi.fn()
      },
      turnReplied: () => {}
    })

    const ideRecord = makeSessionRecord({ personaBotId: activeBot.id })
    expect(wiring.isBotHome(ideRecord.location.workspaceId)).toBe(false)
    expect(wiring.resolveSessionBot(ideRecord)?.id).toBe(activeBot.id)
    expect(wiring.isSessionModelFabricEnabled(ideRecord)).toBe(true)

    // Non-home persona session MUST NOT receive a botToolsToken!
    const tools = await wiring.resolveSessionToolServers(ideRecord, '/tmp/project', false, 'tok')
    expect(tools).toBe(SessionMcpTools.none)

    // Paused employee must NOT bind on non-home code workspace.
    const pausedRecord = makeSessionRecord({ personaBotId: pausedBot.id })
    expect(wiring.resolveSessionBot(pausedRecord)).toBeNull()

    // WSL worktrees must NOT resolve a native local persona bot.
    const wslRecord = makeSessionRecord({
      personaBotId: activeBot.id,
      location: {
        executionHostId: 'local',
        wslDistro: 'Ubuntu',
        workspaceId: 'wt-wsl-1',
        workspaceKind: 'git-worktree'
      }
    })
    expect(wiring.resolveSessionBot(wslRecord)).toBeNull()
  })

  it.each(['pelago-direct', 'antigravity'] as const)(
    'hears an owner of a %s employee ask to forget something',
    async (agent) => {
      const root = setupBotRoot()
      const bot = makeBot({ agent })
      const update = vi.fn()
      const wiring = botStructuredSessionWiring({
        store: () => ({ getBots: () => [bot], getRepos: () => [] }),
        bots: { endFirstRun: async () => {}, memory: createBotMemoryRecord(localBotHomeFilesystem) },
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this path reads no chat.
        chats: { messagesSince: async () => [], lastReply: async () => null } as never,
        work: { turnNote: async () => null, handedOver: () => {}, turnEnded: () => {} },
        lookAround: {
          botOfLook: () => null,
          botOfTidyUp: () => null,
          lookTurnIsQuiet: () => false,
          update
        },
        turnReplied: () => {}
      })
      const record = makeSessionRecord({
        provider: agent,
        providerHandleChain: [],
        location: {
          executionHostId: 'local',
          wslDistro: null,
          workspaceId: folderWorkspaceKey('ws-bot-home'),
          workspaceKind: 'folder'
        }
      })
      await wiring.resolveSessionInstructions(record, join(root, 'dev-bot'), null, true)
      const say = (text: string) =>
        wiring.turnContext.handedOver?.(record.sessionId, {
          kind: 'message',
          role: 'user',
          blocks: [{ type: 'text', text }]
        })
      say('季度报告写好了吗')
      expect(update).not.toHaveBeenCalled()
      say('季度报告那件事忘掉吧')
      expect(update).toHaveBeenCalledWith(bot.id, expect.any(Function))
    }
  )
})
