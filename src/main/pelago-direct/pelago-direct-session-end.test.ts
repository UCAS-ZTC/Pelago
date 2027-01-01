// What a Pelago Direct chat starts ends with it, and what still runs in it keeps it.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  nextRound,
  openToolReachBench,
  writeRunner,
  type ToolReachBench
} from '../bots/pelago-company-tools/pelago-tool-reach.test-fixture'
import { botToolRelay } from '../bots/tool-relay/bot-tool-relay'
import { PelagoDirectSession } from './pelago-direct-session-state'

let bench: ToolReachBench
beforeEach(() => {
  nextRound()
  bench = openToolReachBench()
})
afterEach(() => {
  botToolRelay.close()
  bench.close()
})

const openSession = () =>
  new PelagoDirectSession({
    sessionId: 'chat-1',
    fence: 1,
    spawnToken: 'spawn-1',
    generation: 'generation-1',
    launchDirectory: bench.dir,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: nothing is written in these tests.
    sink: {} as never,
    reads: () => ({
      contextFloor: async () => null,
      visitItems: async () => undefined,
      cursor: async () => ({ epoch: 'e1', sequence: 0 })
    }),
    readRecord: () => null,
    readBot: () => bench.bot,
    initialBotId: bench.bot.id,
    readOnlyMode: null,
    standingInstructions: null,
    initialOptions: {},
    initialPermissionMode: 'ask',
    onLifecycle: vi.fn()
  })

async function processes(): Promise<number> {
  const { stdout } = await promisify(execFile)('ps', ['-axo', 'args='], { maxBuffer: 32 * 1024 * 1024 })
  return stdout.split('\n').filter((line) => line.includes(bench.dir)).length
}

describe('the end of a Pelago Direct chat', () => {
  it.skipIf(process.platform === 'win32')('ends its command servers, also one a package runner starts', async () => {
    const runner = writeRunner(bench.dir, 'look_up')
    await bench.list([{ name: 'shop', command: runner.command, args: ['-y', 'shop'] }])
    const session = openSession()
    await vi.waitFor(
      async () => {
        const { tools } = await session.mcpBridge.prepareForTurn({
          sessionId: 'chat-1',
          bot: bench.bot,
          readBot: () => bench.bot,
          actsForOwner: true,
          worktreeId: null,
          readOnlyMode: null
        })
        session.mcpBridge.endTurn()
        expect(tools).toHaveLength(1)
      },
      { timeout: 20_000 }
    )
    expect(await processes()).toBeGreaterThan(0)
    await session.close(true)
    await vi.waitFor(async () => expect(await processes()).toBe(0), { timeout: 10_000 })
  })

  it('waits for a command that went on in the background past its turn', async () => {
    const session = openSession()
    expect(session.hasOpenWork).toBe(false)
    const command = Promise.withResolvers<{ text: string; isError: boolean }>()
    await session.backgroundJobs.runPromotable({
      toolName: 'bash',
      callId: 'call-1',
      label: 'npm run build',
      secrets: [],
      foregroundSignal: new AbortController().signal,
      shouldPromoteImmediately: () => true,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only text and isError are read of a command's end.
      execute: () => command.promise as never
    })
    expect(session.hasOpenWork).toBe(true)
    command.resolve({ text: 'built', isError: false })
    await vi.waitFor(() => expect(session.hasOpenWork).toBe(false))
  })
})
