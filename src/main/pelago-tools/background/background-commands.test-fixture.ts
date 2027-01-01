// A company whose employees leave real commands running: on the real chat host, stores and engine adapters, with the end
// of a turn told as the app tells it. A command ends when the test says so, never after a time.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { runtimeBotChats } from '../../bots/bot-chat-session'
import type { StandInAgent } from '../../bots/bot-finished-job-chats.test-fixture'
import { eventually, openMatterCompany } from '../../bots/pelago-org/pelago-matter-stop.test-fixture'
import {
  forgetToolEntranceForTests,
  installToolEntrance,
  reconcileToolEntranceOnStartup,
  toolEntranceTurnEnded
} from '../entrance/tool-entrance-runtime'
import { backgroundCommandsOf, forgetBackgroundCommands } from './background-commands'
import { BACKGROUND_COMMAND } from './background-command-words'

const TOLD = new RegExp(`^\\[Pelago Tool Result .* ${BACKGROUND_COMMAND}\\]`)

export async function openCommandCompany(agent: StandInAgent) {
  forgetBackgroundCommands()
  const c = await openMatterCompany(agent)
  installToolEntrance(c.runtime)
  const ends: { sessionId: string; outcome?: string }[] = []
  // Before the org host hears of it, as `botTurnEnded` does.
  const listen = () =>
    getStructuredAgentSessionHost()!.subscribeTurnCompletions({
      id: 'commands',
      emit: (event) => {
        if (event.type === 'completion') {
          const { sessionId, turnId, outcome } = event.completion
          toolEntranceTurnEnded(c.runtime, sessionId, turnId, { outcome })
          c.pipelines.engine.onSessionTurnSettled({ sessionId, turnId, ok: outcome === 'success', text: 'Done.' })
          ends.push({ sessionId, outcome })
        }
      }
    })
  let stopListening = listen()
  const messages = async (chat: string) => (await c.texts(chat)).filter((text) => TOLD.test(text))
  /** As the owner adds something in the page of a task: the running turn takes it up at once. */
  const addWords = (chat: string) =>
    runtimeBotChats(c.runtime).sendToSession(c.botOf(chat).id, chat, 'and one thing more', { delivery: 'now' })
  const isRunning = (chat: string): boolean => getStructuredAgentSessionHost()!.publishedWork(chat)?.working ?? false
  const turnsEnded = (chat: string): number => ends.filter(({ sessionId }) => sessionId === chat).length

  return {
    ...c,
    get org() { return c.org },
    ends,
    messages,
    turnsEnded,
    endCommand: (name: string, how: 'done' | 'fail' = 'done') => writeFileSync(join(c.folder, `end-${name}`), how),
    afterTurns: (chat: string, count: number) =>
      eventually(() => {
        expect(turnsEnded(chat)).toBeGreaterThanOrEqual(count)
        expect(isRunning(chat)).toBe(false)
      }, 60_000),
    /** An order whose command is still running when the turn is over. Pelago Direct waits for a command, until the owner
     *  adds something: then it goes to the background. */
    async leaveRunning(chat: string, names: readonly string[], ask?: (order: string) => Promise<unknown>) {
      for (const [index, name] of names.entries()) {
        const before = turnsEnded(chat)
        const order = `look up [[runs ${name}]]`
        await (index === 0 && ask ? ask(order) : c.ask(chat, order))
        if (agent === 'pelago-direct') {
          await eventually(async () => expect(await c.waiters()).toBeGreaterThan(index))
          await addWords(chat)
        }
        await eventually(() => {
          expect(turnsEnded(chat)).toBeGreaterThan(before)
          expect(isRunning(chat)).toBe(false)
          expect(backgroundCommandsOf(chat)).toHaveLength(index + 1)
        })
      }
    },
    async handOutRunning(name: string) {
      const before = ends.length
      const task = await c.handOut(null, 'nora', `Cups ${name}`, `look up [[runs ${name}]]`)
      if (agent === 'pelago-direct') {
        await eventually(async () => expect(await c.waiters()).toBe(1))
        await addWords(task.chat)
      }
      await eventually(() => {
        expect(ends.length).toBeGreaterThan(before)
        expect(isRunning(task.chat)).toBe(false)
        expect(backgroundCommandsOf(task.chat)).toHaveLength(1)
      })
      return task
    },
    /** The app is closed and started again on the same records. */
    async restart() {
      stopListening()
      await c.quit()
      forgetToolEntranceForTests()
      forgetBackgroundCommands()
      await c.startAgain()
      installToolEntrance(c.runtime)
      stopListening = listen()
      await reconcileToolEntranceOnStartup(c.runtime)
    },
    async close() {
      stopListening()
      forgetToolEntranceForTests()
      await c.close()
      forgetBackgroundCommands()
    }
  }
}
export type CommandCompany = Awaited<ReturnType<typeof openCommandCompany>>
