// Regression tests for D114 and D115:
// Both BotLookAroundRunner.tick() and BotTidyUpRunner.tick() must still perform abandoned-run
// cleanup and unsettled session pruning while emergency stop is active (or unreadable), without
// starting any new background runs.
import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { EMPTY_BOT_LOOK, type BotLookState } from './bot-look-around-state'
import { BotLookAroundRunner } from './bot-look-around-runner'
import { BotTidyUpRunner } from './bot-memory-tidy-up-runner'
import { UnsettledBotSessions } from './bot-unsettled-sessions'

function makeBot(id = 'bot-bg-1'): Bot {
  return {
    id,
    name: 'Monitor',
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'codex',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    chatSessionId: null,
    linear: null,
    github: null,
    createdAt: 0,
    updatedAt: 0
  }
}

describe('background bot runners still close abandoned runs under emergency stop (D114/D115)', () => {
  it('BotLookAroundRunner.tick closes abandoned runs and prunes unsettled sessions without starting new looks (D114)', async () => {
    const bot = makeBot('bot-look-1')
    const states = new Map<string, BotLookState>([
      [
        bot.id,
        {
          ...EMPTY_BOT_LOOK,
          armedAt: 1_000,
          runs: [{ sessionId: 'abandoned-look-1', startedAt: 5_000 }]
        }
      ]
    ])
    const unsettled = new UnsettledBotSessions()
    const releaseUnsettled = vi.fn(async () => {})
    let stillRunning = true
    unsettled.finish(bot.id, 'unsettled-look-1', () => stillRunning, releaseUnsettled)
    stillRunning = false

    const startConversation = vi.fn()
    const runner = new BotLookAroundRunner({
      bots: () => [bot],
      store: {
        get: (id) => states.get(id) ?? EMPTY_BOT_LOOK,
        update: (id, fn) => {
          const { state, result } = fn(states.get(id) ?? EMPTY_BOT_LOOK)
          states.set(id, state)
          return result
        }
      },
      sessions: {
        startConversation,
        sendToChat: vi.fn(async () => {}),
        release: vi.fn(async () => {})
      } as never,
      watchTurns: vi.fn(),
      stopTurn: vi.fn(async () => ({ outcome: 'accepted' as const })) as never,
      turnRunning: () => false,
      hadConversation: async () => true,
      usageLimitOf: async () => null,
      usageLimitContinues: async () => false,
      closeSupersededLooks: async () => {},
      turnOff: async () => {},
      power: {
        settled: () => true,
        checkFullWake: async () => true,
        suspends: () => 0,
        epoch: () => 0,
        awakeNow: () => 0,
        onSuspend: () => () => {}
      } as never,
      now: () => 10_000,
      unsettled,
      isEmergencyStopped: async () => true
    })

    await runner.tick()

    expect(states.get(bot.id)?.runs[0]?.endedAt).toBe(10_000)
    expect(releaseUnsettled).toHaveBeenCalledWith('unsettled-look-1')
    expect(startConversation).not.toHaveBeenCalled()
  })

  it('BotTidyUpRunner.tick closes abandoned runs and prunes unsettled sessions without starting new tidy-ups (D115)', async () => {
    const bot = makeBot('bot-tidy-1')
    const states = new Map<string, BotLookState>([
      [
        bot.id,
        {
          ...EMPTY_BOT_LOOK,
          tidyUp: {
            runs: [{ sessionId: 'abandoned-tidy-1', startedAt: 5_000 }]
          }
        }
      ]
    ])
    const unsettled = new UnsettledBotSessions()
    const releaseUnsettled = vi.fn(async () => {})
    let stillRunning = true
    unsettled.finish(bot.id, 'unsettled-tidy-1', () => stillRunning, releaseUnsettled)
    stillRunning = false

    const startConversation = vi.fn()
    const onNightlyTick = vi.fn()
    const runner = new BotTidyUpRunner({
      bots: () => [bot],
      store: {
        get: (id) => states.get(id) ?? EMPTY_BOT_LOOK,
        update: (id, fn) => {
          const { state, result } = fn(states.get(id) ?? EMPTY_BOT_LOOK)
          states.set(id, state)
          return result
        }
      },
      newChats: async () => [{ title: null, lines: [{ by: 'owner', text: 'note' }] }],
      busy: () => false,
      memory: { change: vi.fn(async () => ({}) as never), history: async () => [] } as never,
      fs: {
        readText: async () => '',
        statFile: async () => null,
        writeText: async () => true,
        replaceText: async () => true,
        makeDirectory: async () => {}
      },
      memoryFiles: async () => [],
      homeFolder: () => '/homes/bot-tidy-1',
      sessions: {
        startConversation,
        sendToChat: vi.fn(async () => {}),
        release: vi.fn(async () => {})
      } as never,
      watchTurns: vi.fn(),
      stopTurn: vi.fn(async () => ({ outcome: 'accepted' as const })) as never,
      turnRunning: () => false,
      noteTidied: () => {},
      turnOff: async () => {},
      onNightlyTick,
      power: {
        settled: () => true,
        checkFullWake: async () => true,
        suspends: () => 0,
        epoch: () => 0,
        awakeNow: () => 0,
        onSuspend: () => () => {}
      } as never,
      now: () => 10_000,
      unsettled,
      isEmergencyStopped: async () => true
    })

    await runner.tick()

    expect(states.get(bot.id)?.tidyUp?.runs[0]?.endedAt).toBe(10_000)
    expect(releaseUnsettled).toHaveBeenCalledWith('unsettled-tidy-1')
    expect(startConversation).not.toHaveBeenCalled()
    expect(onNightlyTick).not.toHaveBeenCalled()
  })
})
