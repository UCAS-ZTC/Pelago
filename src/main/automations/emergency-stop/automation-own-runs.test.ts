// Whether something the owner started by hand is at work, told from the real task table and chat record.
import { afterEach, expect, it, vi } from 'vitest'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { openMatterCompany, type MatterCompany } from '../../bots/pelago-org/pelago-matter-stop.test-fixture'
import { AUTOMATION_UNIFIED_RUNS_METHODS } from '../../runtime/rpc/methods/automations/automation-unified-runs-methods'
import { hasOwnRunsAtWork } from './automation-own-runs'

let company: MatterCompany | undefined
afterEach(async () => {
  await company?.close()
  company = undefined
  vi.restoreAllMocks()
})

// The stand-ins are found with `ps`.
it.skipIf(process.platform === 'win32')('a run started by hand counts with the tasks it handed out, one by the clock does not', { timeout: 60_000 }, async () => {
  const c = await openMatterCompany('codex')
  company = c
  const runs: AutomationRun[] = []
  Object.defineProperty(c.runtime, 'listAutomationRuns', { value: () => runs })
  const run = (trigger: 'manual' | 'scheduled', status: 'dispatched' | 'completed', chatSessionId: string): void => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fields a run has in the app's list that this reads.
    runs.splice(0, runs.length, {
      id: 'r1', automationId: 'a1', title: 'Cups', trigger, status, chatSessionId, sessionKind: 'chat', createdAt: startedAt
    } as unknown as AutomationRun)
  }
  const startedAt = Date.now()
  const chat = await c.openChat(c.bot('chief'))
  expect(await hasOwnRunsAtWork(c.runtime)).toBe(false)
  run('manual', 'dispatched', chat)
  expect(await hasOwnRunsAtWork(c.runtime)).toBe(true)
  run('manual', 'completed', chat)
  expect(await hasOwnRunsAtWork(c.runtime)).toBe(false)

  // The run itself is over, and what it handed out goes on.
  const task = await c.handOut('chief', 'nora', 'Shelf', c.works('shelf.txt'), chat)
  await c.commandsRun(1)
  expect(await hasOwnRunsAtWork(c.runtime)).toBe(true)
  const status = async (): Promise<{ ownRunsGoOn?: boolean }> => {
    const method = AUTOMATION_UNIFIED_RUNS_METHODS.find(({ name }) => name === 'automation.emergencyStop.get')!
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the owner's own window asks.
    return (await method.handler({} as never, { runtime: c.runtime, caller: { kind: 'desktop' } } as never)) as { ownRunsGoOn?: boolean }
  }
  expect((await status()).ownRunsGoOn).toBe(true)
  run('scheduled', 'completed', chat)
  expect(await hasOwnRunsAtWork(c.runtime)).toBe(false)
  expect((await status()).ownRunsGoOn).toBeUndefined()
  run('manual', 'completed', chat)
  await c.stop(task.delegationId)
  expect(await hasOwnRunsAtWork(c.runtime)).toBe(false)
})
