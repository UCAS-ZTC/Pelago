// A dispatch that fails leaves no open row, and every delegation turn says who asked for it.
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { isSuperiorDelegationPrompt } from '../../../shared/orchestration/workers/dispatched-worker-attention'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

const stores: PelagoOrgStore[] = []

afterEach(() => {
  while (stores.length > 0) {
    stores.pop()?.dispose()
  }
})

function makeBot(id: string, name: string, org: Bot['org']): Bot {
  return { id, name, agent: 'codex', chatSessionId: null, paused: false, org } as unknown as Bot
}

const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
const worker = makeBot('fe', 'Frontend', { role: 'member', managerBotId: 'chief' })
const second = makeBot('be', 'Backend', { role: 'member', managerBotId: 'chief' })

function createHarness(overrides: Partial<PelagoSupervisorDeps> = {}) {
  const store = PelagoOrgStore.open(':memory:')
  stores.push(store)
  const sent: { botId: string; prompt: string }[] = []
  const started: string[] = []
  const canceled: string[] = []
  const deps: PelagoSupervisorDeps = {
    store: () => inProcessPelagoOrg(() => store),
    listBots: () => [chief, worker, second],
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 30 }),
    startSubordinateSession: async (_bot, prompt) => `sess-${started.push(prompt)}`,
    sendToBotSession: async (bot, sessionId, prompt) => {
      sent.push({ botId: bot.id, prompt })
      return sessionId ?? 'home'
    },
    cancelSessionTurn: async (sessionId) => {
      canceled.push(sessionId)
    },
    hasActiveWorkersForSession: () => false,
    emitEvent: async () => undefined,
    notifyChanged: () => undefined,
    ...overrides
  }
  return { store, supervisor: new PelagoDelegationSupervisor(deps), sent, started, canceled }
}

describe('a dispatch whose started session could not be recorded', () => {
  function harnessThatCannotRecord(failures: number) {
    let left = failures
    const h = createHarness({
      store: () => {
        const real = inProcessPelagoOrg(() => h.store)
        return {
          ...real,
          updateDelegation: async (...args) => {
            if (left > 0) {
              left -= 1
              throw new Error('disk I/O error')
            }
            return real.updateDelegation(...args)
          }
        }
      }
    })
    return h
  }
  const task = { issuerBot: chief, title: 'Build', body: 'Do it' }

  it('is marked failed, its session stopped, and the store error reaches the caller', async () => {
    const h = harnessThatCannotRecord(1)
    await expect(h.supervisor.dispatch({ ...task, toBot: 'Frontend' })).rejects.toThrow(
      'disk I/O error'
    )
    expect(h.canceled).toEqual(['sess-1'])
    const [row] = h.store.listDelegations({})
    expect(row?.status).toBe('failed')
    expect(row?.lastError).toContain('disk I/O error')
  })

  it('does not keep its batch waiting', async () => {
    const h = harnessThatCannotRecord(1)
    const batch = { ...task, batchId: 'b1', expectedCount: 2, notifyPolicy: 'batch_all' as const }
    await expect(h.supervisor.dispatch({ ...batch, toBot: 'Frontend' })).rejects.toThrow()
    const other = await h.supervisor.dispatch({ ...batch, toBot: 'Backend' })
    await h.supervisor.report({ callerBot: second, delegationId: other.delegationId, summary: 'ok' })
    expect(h.sent.map((turn) => turn.botId)).toEqual(['chief'])
    expect(h.sent[0]?.prompt).toContain('Batch Complete')
  })

  it('still reports the first error when the store refuses the second write too', async () => {
    const h = harnessThatCannotRecord(2)
    await expect(h.supervisor.dispatch({ ...task, toBot: 'Frontend' })).rejects.toThrow(
      'disk I/O error'
    )
  })
})

describe('who a rework turn says asked for it', () => {
  const escalation = (agent: Bot['agent']): PelagoSupervisorDeps['resolveDelegationEscalation'] =>
    async (target) =>
      ({
        bot: { ...target, agent },
        meta: { tier: 'frontier', taskKind: 'delegation_general', escalationCount: 1 }
      }) as never

  async function rework(
    issuerBot: Bot | null,
    callerBot: Bot | null,
    resolveDelegationEscalation?: PelagoSupervisorDeps['resolveDelegationEscalation']
  ): Promise<string> {
    const h = createHarness({ resolveDelegationEscalation })
    const del = await h.supervisor.dispatch({
      issuerBot,
      toBot: 'Frontend',
      title: 'Build',
      body: 'Do it'
    })
    await h.supervisor.report({ callerBot: worker, delegationId: del.delegationId, summary: 'v1' })
    await h.supervisor.actOnDelegation({
      callerBot,
      delegationId: del.delegationId,
      action: 'reject',
      feedback: 'Fix it'
    })
    const prompt = h.sent.findLast((turn) => turn.botId === 'fe')?.prompt ?? h.started.at(-1)
    expect(prompt).toContain('Fix it')
    // Attention reads the prompt as the session list keeps it: one line, cut short.
    return (prompt ?? '').replace(/\s+/g, ' ').slice(0, 200)
  }

  const paths = [
    ['the same session', undefined],
    ['the same session on a stronger model', escalation('codex')],
    ['a new session on a stronger model', escalation('claude')]
  ] as const

  it.each(paths)('keeps the end of a superior bot\u2019s rework in %s its own news', async (_n, up) => {
    expect(isSuperiorDelegationPrompt(await rework(chief, chief, up))).toBe(true)
  })

  it.each(paths)('alerts the owner for the rework they asked for in %s', async (_name, up) => {
    expect(isSuperiorDelegationPrompt(await rework(chief, null, up))).toBe(false)
    expect(isSuperiorDelegationPrompt(await rework(null, null, up))).toBe(false)
  })

  it('alerts the owner when no bot issued the task, whoever rejected it', async () => {
    expect(isSuperiorDelegationPrompt(await rework(null, chief))).toBe(false)
  })

  it('alerts for a header stored before it named a sender', () => {
    for (const header of [
      '[Pelago Rework Request (1/3) \u00b7 Delegation D-abc]',
      '[Pelago auto-escalation on rework (balanced -> frontier)]',
      '[Pelago Directive \u00b7 Delegation D-abc]'
    ]) {
      expect(isSuperiorDelegationPrompt(`${header}\nFrom: Chief (chief)`)).toBe(false)
    }
  })
})
