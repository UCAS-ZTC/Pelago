import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { EMPTY_BOT_LOOK, type BotLookState } from './bot-look-around-state'
import { BotTidyUpRunner } from './bot-memory-tidy-up-runner'
import type { BotTidyUpRunnerDeps } from './bot-memory-tidy-up-runner-deps'
import type { BotTurnEnd } from './bot-run-turn-watch'

const NIGHT = new Date(2026, 10, 29, 6, 30).getTime()

function makeBot(id = 'bot-1'): Bot {
  return {
    id,
    name: 'Analyst',
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'codex',
    avatar: null,
    paused: false,
    permissionMode: 'ask',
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

describe('BotTidyUpRunner re-evaluates eligibility after checkFullWake resolves', () => {
  it('does not launch a concurrent scheduled tidy-up or drop the slot when tidyNow starts during checkFullWake', async () => {
    const bot = makeBot()
    const states = new Map<string, BotLookState>()
    let resolveWake!: (awake: boolean) => void
    const wakePromise = new Promise<boolean>((resolve) => {
      resolveWake = resolve
    })
    let resolveTidyNowChats!: (chats: { title: null; lines: { by: 'owner'; text: string }[] }[]) => void
    const tidyNowChats = new Promise<{ title: null; lines: { by: 'owner'; text: string }[] }[]>(
      (resolve) => {
        resolveTidyNowChats = resolve
      }
    )

    let newChatsCalls = 0
    const startConversation = vi.fn(async (_bot: Bot, input: { sessionId?: string }) => ({
      sessionId: input.sessionId!,
      clientMessageId: 'msg-1',
      fingerprint: 'fp-1'
    }))

    const deps: BotTidyUpRunnerDeps = {
      bots: () => [bot],
      store: {
        get: (botId) => states.get(botId) ?? EMPTY_BOT_LOOK,
        update: (botId, change) => {
          const { state, result } = change(states.get(botId) ?? EMPTY_BOT_LOOK)
          states.set(botId, state)
          return result
        }
      },
      newChats: async () => {
        newChatsCalls += 1
        if (newChatsCalls === 1) {
          return await tidyNowChats
        }
        // Second (rogue scheduled) run gets empty chats and exits immediately, dropping shared slot!
        return []
      },
      busy: () => false,
      memory: { change: async () => { throw new Error('unused') }, history: async () => [] },
      fs: {
        readText: async () => '',
        statFile: async () => null,
        writeText: async () => { throw new Error('unused') },
        replaceText: async () => { throw new Error('unused') },
        makeDirectory: async () => { throw new Error('unused') }
      },
      memoryFiles: async () => [],
      homeFolder: () => '/homes/bot-1',
      sessions: {
        startConversation,
        release: async () => {}
      },
      watchTurns: async () => ({
        next: () => new Promise<BotTurnEnd>(() => {}),
        dispose: () => {}
      }),
      stopTurn: async () => ({ outcome: 'accepted' }),
      turnRunning: () => false,
      noteTidied: () => {},
      turnOff: async () => {},
      power: {
        settled: () => true,
        checkFullWake: () => wakePromise,
        suspends: () => 0,
        epoch: () => 0,
        awakeNow: () => 0,
        wallNow: () => 0,
        holdAwake: () => () => {}
      },
      now: () => NIGHT
    }

    const runner = new BotTidyUpRunner(deps)
    const tickDone = runner.tick()

    // While checkFullWake is pending, the user triggers Tidy Now.
    expect(runner.tidyNow(bot.id)).toEqual({ started: true })
    expect(runner.slots.holds(bot.id)).toBe(true)

    // Now checkFullWake resolves. Scheduled tick must NOT start a second run for bot-1.
    resolveWake(true)
    await tickDone
    await Promise.resolve()
    await Promise.resolve()

    expect(newChatsCalls).toBe(1)
    expect(runner.slots.holds(bot.id)).toBe(true)

    // Cleanup: let tidyNowChats resolve empty-free or abort cleanly.
    resolveTidyNowChats([])
  })

  it('does not launch a scheduled tidy-up when the bot is paused while checkFullWake is pending', async () => {
    let bot = makeBot('bot-2')
    const states = new Map<string, BotLookState>()
    let resolveWake!: (awake: boolean) => void
    const wakePromise = new Promise<boolean>((resolve) => {
      resolveWake = resolve
    })
    const newChats = vi.fn(async () => [{ title: null, lines: [{ by: 'owner' as const, text: 'hi' }] }])

    const deps: BotTidyUpRunnerDeps = {
      bots: () => [bot],
      store: {
        get: (botId) => states.get(botId) ?? EMPTY_BOT_LOOK,
        update: (botId, change) => {
          const { state, result } = change(states.get(botId) ?? EMPTY_BOT_LOOK)
          states.set(botId, state)
          return result
        }
      },
      newChats,
      busy: () => false,
      memory: { change: async () => { throw new Error('unused') }, history: async () => [] },
      fs: {
        readText: async () => '',
        statFile: async () => null,
        writeText: async () => { throw new Error('unused') },
        replaceText: async () => { throw new Error('unused') },
        makeDirectory: async () => { throw new Error('unused') }
      },
      memoryFiles: async () => [],
      homeFolder: () => '/homes/bot-2',
      sessions: {
        startConversation: async (_bot, input) => ({
          sessionId: input.sessionId!,
          clientMessageId: 'm',
          fingerprint: 'f'
        }),
        release: async () => {}
      },
      watchTurns: async () => ({
        next: () => new Promise<BotTurnEnd>(() => {}),
        dispose: () => {}
      }),
      stopTurn: async () => ({ outcome: 'accepted' }),
      turnRunning: () => false,
      noteTidied: () => {},
      turnOff: async () => {},
      power: {
        settled: () => true,
        checkFullWake: () => wakePromise,
        suspends: () => 0,
        epoch: () => 0,
        awakeNow: () => 0,
        wallNow: () => 0,
        holdAwake: () => () => {}
      },
      now: () => NIGHT
    }

    const runner = new BotTidyUpRunner(deps)
    const tickDone = runner.tick()

    bot = { ...bot, paused: true }
    resolveWake(true)
    await tickDone
    await Promise.resolve()
    await Promise.resolve()

    expect(newChats).not.toHaveBeenCalled()
  })
})
