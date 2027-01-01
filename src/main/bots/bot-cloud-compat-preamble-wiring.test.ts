// Regression tests for D016:
// Verify that settings.pelagoCloudCompatEnabled is wired into bot session instructions and
// Pelago Direct standing instructions, and that when OFF the prompt is byte-for-byte identical.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment,
  type AppEnvironment
} from '../../shared/app-lifecycle/app-environment'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { botStructuredSessionWiring } from './bot-structured-session-wiring'
import { refreshDirectStandingInstructions } from '../pelago-direct/pelago-direct-standing-instructions'

let dir: string
let previousEnv: AppEnvironment | null = null

beforeEach(() => {
  previousEnv = hasAppEnvironment() ? getAppEnvironment() : null
  dir = mkdtempSync(join(tmpdir(), 'pelago-d016-'))
  const userData = join(dir, 'userdata')
  const tempHome = join(dir, 'home')
  setAppEnvironment({
    getPath: (name) => (name === 'home' ? tempHome : name === 'temp' ? tmpdir() : userData),
    getAppPath: () => process.cwd(),
    getVersion: () => '0.0.0-test',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  writeFileSync(join(dir, 'SOUL.md'), 'You are a helpful employee.', 'utf8')
  writeFileSync(join(dir, 'MEMORY.md'), '- Remember quarterly goals.', 'utf8')
})

afterEach(() => {
  if (previousEnv) {
    setAppEnvironment(previousEnv)
    previousEnv = null
  }
  rmSync(dir, { recursive: true, force: true })
})

function makeBot(agent: Bot['agent']): Bot {
  return {
    id: 'bot-d016',
    name: 'Nova',
    hostId: 'local' as Bot['hostId'],
    folder: dir,
    folderWorkspaceId: 'fw-d016',
    agent,
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: 'sess-d016',
    createdAt: 1,
    updatedAt: 1
  }
}

function makeRecord(agent: Bot['agent']): AgentSessionRecord {
  return {
    sessionId: 'sess-d016',
    provider: agent,
    location: {
      kind: 'native-local',
      hostId: 'local',
      workspaceId: folderWorkspaceKey('fw-d016')
    },
    providerHandleChain: [],
    createdAt: 1,
    updatedAt: 1
  } as unknown as AgentSessionRecord
}

describe('pelagoCloudCompatEnabled wiring into bot prompts (D016)', () => {
  it('threads pelagoCloudCompatEnabled into botStructuredSessionWiring and keeps OFF byte-for-byte identical', async () => {
    const bot = makeBot('claude')
    const record = makeRecord('claude')
    let cloudCompatSetting = false

    const wiring = botStructuredSessionWiring({
      store: () => ({
        getBots: () => [bot],
        getRepos: () => [],
        getSettings: () => ({ pelagoCloudCompatEnabled: cloudCompatSetting })
      }),
      bots: { endFirstRun: vi.fn(async () => {}), memory: { started: vi.fn(), version: () => 0 } as never },
      chats: {} as never,
      work: {
        turnNote: vi.fn(async () => null),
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

    const offInstructions = await wiring.resolveSessionInstructions(record, dir, null, true)
    const defaultWiring = botStructuredSessionWiring({
      store: () => ({
        getBots: () => [bot],
        getRepos: () => [],
        getSettings: () => ({})
      }),
      bots: { endFirstRun: vi.fn(async () => {}), memory: { started: vi.fn(), version: () => 0 } as never },
      chats: {} as never,
      work: {
        turnNote: vi.fn(async () => null),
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
    const baselineOffInstructions = await defaultWiring.resolveSessionInstructions(
      record,
      dir,
      null,
      true
    )
    // When OFF, prompt must be byte-for-byte identical to baseline default.
    expect(offInstructions).toBe(baselineOffInstructions)
    expect(offInstructions).not.toContain('slack find')
    expect(offInstructions).not.toContain('automations watch-pr')

    cloudCompatSetting = true
    const onInstructions = await wiring.resolveSessionInstructions(record, dir, null, true)
    expect(onInstructions).toContain('slack find')
    expect(onInstructions).toContain('automations watch-pr')
    expect(onInstructions).toContain('bot connectors')
  })

  it('threads readCloudCompat into refreshDirectStandingInstructions and keeps OFF byte-for-byte identical', async () => {
    const bot = makeBot('pelago-direct')
    const record = makeRecord('pelago-direct')
    let cloudCompatSetting = false

    const makeCall = () =>
      refreshDirectStandingInstructions({
        sessionId: record.sessionId,
        record,
        launchDirectory: dir,
        readOnlyMode: null,
        liveBot: bot,
        isBotHomeSession: true,
        actsForOwner: false,
        fallbackStandingInstructions: null,
        sources: {} as never,
        listBots: () => [bot],
        readCloudCompat: () => cloudCompatSetting
      } as Parameters<typeof refreshDirectStandingInstructions>[0])

    const baselineOffSnapshot = await refreshDirectStandingInstructions({
      sessionId: record.sessionId,
      record,
      launchDirectory: dir,
      readOnlyMode: null,
      liveBot: bot,
      isBotHomeSession: true,
      actsForOwner: false,
      fallbackStandingInstructions: null,
      sources: {} as never,
      listBots: () => [bot]
    })
    const offSnapshot = await makeCall()
    // When OFF, Pelago Direct standing instructions must be byte-for-byte identical to baseline.
    expect(offSnapshot.standingInstructions).toBe(baselineOffSnapshot.standingInstructions)
    expect(offSnapshot.standingInstructions).not.toContain('slack find')

    cloudCompatSetting = true
    const onSnapshot = await makeCall()
    expect(onSnapshot.standingInstructions).toContain('slack find')
    expect(onSnapshot.standingInstructions).toContain('automations watch-pr')
    expect(onSnapshot.standingInstructions).toContain('bot connectors')
  })
})
