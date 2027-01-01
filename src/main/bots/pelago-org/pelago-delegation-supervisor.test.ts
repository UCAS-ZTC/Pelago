import { describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { botTurnFailureText } from '../../../shared/bots/bot-group'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

function makeBot(id: string, name: string, org?: Bot['org'], paused = false): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'codex',
    avatar: null,
    chatSessionId: null,
    paused,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    org,
    createdAt: 1,
    updatedAt: 1
  }
}

function createHarness(bots: Bot[]) {
  const store = PelagoOrgStore.open(':memory:')
  let currentNow = 10_000
  let sessionSeq = 0
  let activeWorkerSessions = new Set<string>()
  const woken: { botId: string; sessionId: string | null; prompt: string }[] = []
  const canceledSessions: string[] = []
  const events: {
    type: string
    subject?: string
    payload?: Record<string, unknown>
    result?: Record<string, unknown>
  }[] = []

  const supervisor = new PelagoDelegationSupervisor({
    store: () => inProcessPelagoOrg(() => store),
    listBots: () => bots,
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 10 }),
    startSubordinateSession: async (bot) => `sess-${bot.id}-${++sessionSeq}`,
    sendToBotSession: async (bot, sessionId, prompt) => {
      woken.push({ botId: bot.id, sessionId, prompt })
    },
    cancelSessionTurn: async (sessionId) => {
      canceledSessions.push(sessionId)
    },
    hasActiveWorkersForSession: (sessionId) => activeWorkerSessions.has(sessionId),
    emitEvent: async (ev) => {
      events.push({ type: ev.type, subject: ev.subject, payload: ev.payload, result: ev.result })
    },
    notifyChanged: () => {},
    now: () => currentNow
  })

  return {
    store,
    supervisor,
    woken,
    canceledSessions,
    events,
    setNow: (ms: number) => {
      currentNow = ms
    },
    setActiveWorkerSessions: (ids: string[]) => {
      activeWorkerSessions = new Set(ids)
    }
  }
}

describe('PelagoDelegationSupervisor (zero-token event-driven supervision)', () => {
  it('auto-harvests and wakes superior when subordinate finishes silently without calling report', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const fe = makeBot('fe', 'Frontend', { role: 'member', managerBotId: 'chief' })
    const h = createHarness([chief, fe])
    try {
      const del = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief-home',
        toBot: 'Frontend',
        title: 'Fix chart padding',
        body: 'Align legend spacing.'
      })

      // Subordinate ends its turn cleanly WITHOUT calling `orca bot report`!
      const captured = await h.supervisor.onSubordinateTurnFinished({
        botId: 'fe',
        sessionId: del.assigneeSessionId!,
        outcome: 'success',
        assistantText: 'Updated chart padding in ZtcCartesianChartSvg.tsx; verified 0 lint errors.'
      })

      expect(captured?.status).toBe('submitted')
      expect(captured?.autoCaptured).toBe(true)
      expect(h.woken).toHaveLength(1)
      expect(h.woken[0]?.botId).toBe('chief')
      expect(h.woken[0]?.prompt).toContain('Auto-Captured Report')
      expect(h.woken[0]?.prompt).toContain('Updated chart padding')
      expect(h.events.map((e) => e.type)).toContain('delegation.reported')
    } finally {
      h.store.dispose()
    }
  })

  it('lets the real report take the place of what was noted when the turn ended, until the superior has answered', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const lead = makeBot('lead', 'Lead', { role: 'lead', managerBotId: 'chief' })
    const h = createHarness([chief, lead])
    try {
      const del = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief-home',
        toBot: 'Lead',
        title: 'Price list',
        body: 'Have a colleague make it.'
      })
      const sessionId = del.assigneeSessionId!
      await h.supervisor.onSubordinateTurnFinished({
        botId: 'lead',
        sessionId,
        outcome: 'success',
        assistantText: 'Handed to a colleague, not done yet.'
      })
      const report = (summary: string) =>
        h.supervisor.report({
          delegationId: del.delegationId,
          callerBot: lead,
          callerSessionId: sessionId,
          summary
        })
      const reported = await report('Checked: prices.xlsx is ready.')
      expect(reported).toMatchObject({
        status: 'submitted',
        autoCaptured: false,
        summary: 'Checked: prices.xlsx is ready.'
      })
      expect(h.woken).toHaveLength(2)
      expect(h.woken[1]).toMatchObject({ botId: 'chief', prompt: expect.stringContaining('prices.xlsx') })
      expect(await report('Once more.')).toMatchObject({
        status: 'submitted',
        summary: 'Once more.',
        reportReceipt: { outcome: 'corrected' }
      })
      expect(h.woken).toHaveLength(3)
      await h.supervisor.actOnDelegation({
        callerBot: chief,
        delegationId: del.delegationId,
        action: 'accept',
        reportVersion: 3
      })
      await expect(report('Too late.')).rejects.toThrow('cannot accept a new report')
    } finally {
      h.store.dispose()
    }
  })

  it('does NOT falsely wake Chief when a Lead finishes its turn while waiting on child delegations or workers', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const lead = makeBot('lead', 'EngLead', { role: 'lead', managerBotId: 'chief' })
    const fe = makeBot('fe', 'Frontend', { role: 'member', managerBotId: 'lead' })
    const h = createHarness([chief, lead, fe])
    try {
      const parent = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'EngLead',
        title: 'Ship UI redesign',
        body: 'Coordinate FE.'
      })
      // Lead dispatches child delegation to FE
      await h.supervisor.dispatch({
        issuerBot: lead,
        issuerSessionId: parent.assigneeSessionId,
        toBot: 'Frontend',
        title: 'Build Org Chart',
        body: 'Implement tree view.'
      })

      // Lead ends its turn while waiting for FE — must NOT falsely wake Chief!
      const res = await h.supervisor.onSubordinateTurnFinished({
        botId: 'lead',
        sessionId: parent.assigneeSessionId!,
        outcome: 'success',
        assistantText: 'Dispatched to Frontend, waiting for report.'
      })
      expect(res?.status).toBe('in_progress')
      expect(h.woken).toHaveLength(0)

      // Also verify background worker active suppresses premature harvest
      h.setActiveWorkerSessions([parent.assigneeSessionId!])
      expect(h.woken).toHaveLength(0)
    } finally {
      h.store.dispose()
    }
  })

  it('supports Fan-Out / Fan-In batch_all interim review + completion barrier AND Fail-Fast on crash', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const fe = makeBot('fe', 'Frontend', { role: 'member', managerBotId: 'chief' })
    const be = makeBot('be', 'Backend', { role: 'member', managerBotId: 'chief' })
    const h = createHarness([chief, fe, be])
    try {
      const d1 = await h.supervisor.dispatch({
        issuerBot: chief,
        toBot: 'Frontend',
        title: 'FE task',
        body: 'Do FE',
        batchId: 'batch-alpha',
        notifyPolicy: 'batch_all'
      })
      const d2 = await h.supervisor.dispatch({
        issuerBot: chief,
        toBot: 'Backend',
        title: 'BE task',
        body: 'Do BE',
        batchId: 'batch-alpha',
        notifyPolicy: 'batch_all'
      })

      // First subordinate finishes -> wakes Chief for interim review without firing Batch Complete yet!
      await h.supervisor.report({
        callerBot: fe,
        delegationId: d1.delegationId,
        summary: 'FE ready'
      })
      expect(h.woken).toHaveLength(1)
      expect(h.woken[0]?.botId).toBe('chief')
      expect(h.woken[0]?.prompt).toContain('Batch Interim Review')
      expect(h.woken[0]?.prompt).toContain('1 of 2')
      expect(h.woken[0]?.prompt).toContain('Backend')
      expect(h.woken[0]?.prompt).toContain('FE ready')

      // Second subordinate finishes silently -> barrier opens and wakes Chief with Batch Complete!
      await h.supervisor.onSubordinateTurnFinished({
        botId: 'be',
        sessionId: d2.assigneeSessionId!,
        outcome: 'success',
        assistantText: 'BE API ready'
      })
      expect(h.woken).toHaveLength(2)
      expect(h.woken[1]?.botId).toBe('chief')
      expect(h.woken[1]?.prompt).toContain('Batch Complete')
      expect(h.woken[1]?.prompt).toContain('FE ready')
      expect(h.woken[1]?.prompt).toContain('BE API ready')

      // Now verify Fail-Fast on crash even in batch_all mode
      const d3 = await h.supervisor.dispatch({
        issuerBot: chief,
        toBot: 'Frontend',
        title: 'Crash task',
        body: 'Will fail',
        batchId: 'batch-beta',
        notifyPolicy: 'batch_all'
      })
      await h.supervisor.dispatch({
        issuerBot: chief,
        toBot: 'Backend',
        title: 'Still running',
        body: 'Slow work',
        batchId: 'batch-beta',
        notifyPolicy: 'batch_all'
      })
      await h.supervisor.onSubordinateTurnFinished({
        botId: 'fe',
        sessionId: d3.assigneeSessionId!,
        outcome: 'error',
        assistantText: 'Model rate limit exceeded'
      })
      expect(h.woken).toHaveLength(3)
      expect(h.woken[2]?.prompt).toContain('FAILED')
      expect(h.woken[2]?.prompt).toContain('Model rate limit exceeded')
    } finally {
      h.store.dispose()
    }
  })

  it('triggers zero-token stall watchdog once after timeout and refuses non-superior dispatch', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const fe = makeBot('fe', 'Frontend', { role: 'member', managerBotId: 'chief' })
    const be = makeBot('be', 'Backend', { role: 'member', managerBotId: 'chief' })
    const h = createHarness([chief, fe, be])
    try {
      // Peer cannot dispatch directive to another peer
      await expect(
        h.supervisor.dispatch({
          issuerBot: fe,
          toBot: 'Backend',
          title: 'Boss around',
          body: 'Do my work'
        })
      ).rejects.toThrow(/not a superior/)

      await h.supervisor.dispatch({
        issuerBot: chief,
        toBot: 'Frontend',
        title: 'Long task',
        body: 'Might hang',
        timeoutMinutes: 5
      })

      h.setNow(10_000 + 2 * 60_000)
      expect(await h.supervisor.sweepStalledDelegations()).toHaveLength(0)

      h.setNow(10_000 + 6 * 60_000)
      const stalled = await h.supervisor.sweepStalledDelegations()
      expect(stalled).toHaveLength(1)
      expect(h.woken).toHaveLength(1)
      expect(h.woken[0]?.prompt).toContain('STALLED')

      // Sweeping again must NOT spam Chief a second time!
      h.setNow(10_000 + 12 * 60_000)
      expect(await h.supervisor.sweepStalledDelegations()).toHaveLength(0)
      expect(h.woken).toHaveLength(1)
    } finally {
      h.store.dispose()
    }
  })

  it('guards mid-turn report + instant reject race, open-child stall exemption, and cancel batch_all barrier', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const lead = makeBot('lead', 'EngLead', { role: 'lead', managerBotId: 'chief' })
    const fe = makeBot('fe', 'Frontend', { role: 'member', managerBotId: 'lead' })
    const be = makeBot('be', 'Backend', { role: 'member', managerBotId: 'lead' })
    const h = createHarness([chief, lead, fe, be])
    try {
      // 1. Mid-turn report() followed immediately by reject() before Turn 1 finishes:
      const d1 = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'EngLead',
        title: 'API audit',
        body: 'Review auth.',
        timeoutMinutes: 5
      })
      await h.supervisor.report({
        callerBot: lead,
        callerSessionId: d1.assigneeSessionId!,
        delegationId: d1.delegationId,
        summary: 'Draft v1'
      })
      await h.supervisor.actOnDelegation({
        callerBot: chief,
        delegationId: d1.delegationId,
        action: 'reject',
        feedback: 'Add threat model'
      })
      // Turn 1 finishing right after reject must NOT prematurely harvest Draft v1 as Revision 1!
      const skipped = await h.supervisor.onSubordinateTurnFinished({
        botId: 'lead',
        sessionId: d1.assigneeSessionId!,
        outcome: 'success',
        assistantText: 'Draft v1 trailing text'
      })
      expect(skipped).toBeNull()
      expect(h.store.getDelegation(d1.delegationId)?.status).toBe('in_progress')

      // 2. Lead waiting on open child delegations MUST NOT be falsely stalled!
      const c1 = await h.supervisor.dispatch({
        issuerBot: lead,
        issuerSessionId: d1.assigneeSessionId,
        toBot: 'Frontend',
        title: 'Child FE',
        body: 'Work',
        batchId: 'b-cancel',
        notifyPolicy: 'batch_all',
        timeoutMinutes: 15
      })
      const c2 = await h.supervisor.dispatch({
        issuerBot: lead,
        issuerSessionId: d1.assigneeSessionId,
        toBot: 'Backend',
        title: 'Child BE',
        body: 'Work',
        batchId: 'b-cancel',
        notifyPolicy: 'batch_all',
        timeoutMinutes: 15
      })
      h.setNow(10_000 + 8 * 60_000)
      const stalled = await h.supervisor.sweepStalledDelegations()
      expect(stalled.some((item) => item.delegationId === d1.delegationId)).toBe(false)

      // 3. Interim review wakes on first report; batch barrier fires cleanly when last active sibling is canceled!
      const wokenBefore = h.woken.length
      await h.supervisor.report({
        callerBot: fe,
        delegationId: c1.delegationId,
        summary: 'FE finished'
      })
      expect(h.woken.length).toBe(wokenBefore + 1)
      expect(h.woken.at(-1)?.prompt).toContain('Batch Interim Review')
      await h.supervisor.actOnDelegation({
        callerBot: lead,
        delegationId: c2.delegationId,
        action: 'cancel',
        feedback: 'No longer needed'
      })
      expect(h.woken.length).toBe(wokenBefore + 2)
      expect(h.woken.at(-1)?.botId).toBe('lead')
      expect(h.woken.at(-1)?.sessionId).toBe(d1.assigneeSessionId)
      expect(h.woken.at(-1)?.prompt).toContain('Batch Complete')
      expect(h.woken.at(-1)?.prompt).toContain('FE finished')

      // 4. Steered/superseded turn does NOT fail active delegation; real finish auto-harvests!
      expect(
        await h.supervisor.onSubordinateTurnFinished({
          botId: 'lead',
          sessionId: d1.assigneeSessionId!,
          outcome: 'superseded',
          assistantText: 'Steered'
        })
      ).toBeNull()
      expect(h.store.getDelegation(d1.delegationId)?.status).toBe('in_progress')

      const finalHarvest = await h.supervisor.onSubordinateTurnFinished({
        botId: 'lead',
        sessionId: d1.assigneeSessionId!,
        outcome: 'success',
        assistantText: 'Final synthesis with threat model.'
      })
      expect(finalHarvest?.status).toBe('submitted')
    } finally {
      h.store.dispose()
    }
  })

  it('aborts active siblings and interrupts their sessions once under fail_fast_cancel without touching other batches', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const fe = makeBot('fe', 'Frontend', { role: 'member', managerBotId: 'chief' })
    const be = makeBot('be', 'Backend', { role: 'member', managerBotId: 'chief' })
    const qa = makeBot('qa', 'QA', { role: 'member', managerBotId: 'chief' })
    const h = createHarness([chief, fe, be, qa])
    try {
      const d1 = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'Frontend',
        title: 'Build checkout',
        body: 'Will crash',
        batchId: 'ff-batch',
        notifyPolicy: 'fail_fast_cancel'
      })
      const d2 = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'Backend',
        title: 'Build payment API',
        body: 'Still running',
        batchId: 'ff-batch',
        notifyPolicy: 'fail_fast_cancel'
      })
      const unrelated = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'QA',
        title: 'Other batch task',
        body: 'Must survive',
        batchId: 'other-batch',
        notifyPolicy: 'fail_fast_cancel'
      })

      // Trigger failure on d1 -> d2 must be canceled + session interrupted; unrelated must remain active!
      await h.supervisor.onSubordinateTurnFinished({
        botId: 'fe',
        sessionId: d1.assigneeSessionId!,
        outcome: 'error',
        assistantText: 'Typecheck exploded'
      })

      expect(h.store.getDelegation(d1.delegationId)?.status).toBe('failed')
      expect(h.store.getDelegation(d2.delegationId)?.status).toBe('canceled')
      expect(h.store.getDelegation(unrelated.delegationId)?.status).toBe('in_progress')
      expect(h.canceledSessions).toEqual([d2.assigneeSessionId])

      const cancelEv = h.events.find(
        (ev) => ev.type === 'delegation.canceled' && ev.subject === d2.delegationId
      )
      expect(cancelEv?.payload?.failFastBy).toBe(d1.delegationId)

      // Chief wakes ONCE with consolidated Fail-Fast Aborted batch prompt (no double wake).
      expect(h.woken).toHaveLength(1)
      expect(h.woken[0]?.prompt).toContain('Batch Fail-Fast Aborted')
      expect(h.woken[0]?.prompt).toContain('Typecheck exploded')
      expect(h.woken[0]?.prompt).toContain('Batch fail-fast circuit-breaker')

      // Late turn exit from the interrupted sibling session must be a clean no-op!
      const late = await h.supervisor.onSubordinateTurnFinished({
        botId: 'be',
        sessionId: d2.assigneeSessionId!,
        outcome: 'canceled',
        assistantText: 'Interrupted'
      })
      expect(late).toBeNull()
      expect(h.woken).toHaveLength(1)

      // Missing batchId with fail_fast_cancel must be rejected!
      await expect(
        h.supervisor.dispatch({
          issuerBot: chief,
          toBot: 'Frontend',
          title: 'Missing batch',
          body: 'Should throw',
          notifyPolicy: 'fail_fast_cancel'
        })
      ).rejects.toThrow(/batchId is required/i)
    } finally {
      h.store.dispose()
    }
  })

  it('prevents dispatch() CAS race from resurrecting a sibling canceled while its session is starting', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const fe = makeBot('fe', 'Frontend', { role: 'member', managerBotId: 'chief' })
    const be = makeBot('be', 'Backend', { role: 'member', managerBotId: 'chief' })
    const store = PelagoOrgStore.open(':memory:')
    const canceledSessions: string[] = []
    let releaseBeStart!: (sid: string) => void
    const supervisor = new PelagoDelegationSupervisor({
      store: () => inProcessPelagoOrg(() => store),
      listBots: () => [chief, fe, be],
      readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 10 }),
      startSubordinateSession: async (bot) => {
        if (bot.id === 'be') {
          return new Promise<string>((resolve) => {
            releaseBeStart = resolve
          })
        }
        return 'sess-fe-fast'
      },
      sendToBotSession: async () => {},
      cancelSessionTurn: async (sid) => {
        canceledSessions.push(sid)
      },
      hasActiveWorkersForSession: () => false,
      emitEvent: async () => {},
      notifyChanged: () => {}
    })
    try {
      const d1 = await supervisor.dispatch({
        issuerBot: chief,
        toBot: 'Frontend',
        title: 'Fast fail',
        body: 'Fail',
        batchId: 'cas-batch',
        notifyPolicy: 'fail_fast_cancel'
      })
      const d2Promise = supervisor.dispatch({
        issuerBot: chief,
        toBot: 'Backend',
        title: 'Slow start',
        body: 'Start slowly',
        batchId: 'cas-batch',
        notifyPolicy: 'fail_fast_cancel'
      })
      // Yield microtask so d2 inserts its 'assigned' row and awaits startSubordinateSession
      await Promise.resolve()
      await Promise.resolve()

      // d1 fails before d2's session even finishes starting -> d2 is canceled in DB!
      await supervisor.onSubordinateTurnFinished({
        botId: 'fe',
        sessionId: d1.assigneeSessionId!,
        outcome: 'error',
        assistantText: 'Crashed fast'
      })

      // Now d2's session resolves -> CAS guard must NOT resurrect d2 and MUST cancel its just-started session!
      releaseBeStart('sess-be-late')
      const d2Settled = await d2Promise
      expect(d2Settled.status).toBe('canceled')
      expect(store.getDelegation(d2Settled.delegationId)?.status).toBe('canceled')
      expect(canceledSessions).toContain('sess-be-late')
    } finally {
      store.dispose()
    }
  })

  it('waits for expectedCount in batch_all and sends a late-recovery supplement wake when a stalled sibling recovers', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const fe = makeBot('fe', 'Frontend', { role: 'member', managerBotId: 'chief' })
    const be = makeBot('be', 'Backend', { role: 'member', managerBotId: 'chief' })
    const h = createHarness([chief, fe, be])
    try {
      // 1. expectedCount=2 prevents premature batch firing if sibling #1 finishes before sibling #2 is dispatched!
      const d1 = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'Frontend',
        title: 'Part 1',
        body: 'Fast work',
        batchId: 'expected-batch',
        expectedCount: 2,
        notifyPolicy: 'batch_all',
        timeoutMinutes: 5
      })
      await h.supervisor.report({
        callerBot: fe,
        delegationId: d1.delegationId,
        summary: 'Part 1 done'
      })
      // Still only 1/2 rows in batch -> sends interim review, MUST NOT fire Batch Complete yet!
      expect(h.woken).toHaveLength(1)
      expect(h.woken[0]?.prompt).toContain('Batch Interim Review')
      expect(h.woken[0]?.prompt).toContain('1 of 2')

      // Dispatch sibling #2, then let it stall so batch barrier fires with 1 submitted + 1 stalled.
      const d2 = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'Backend',
        title: 'Part 2',
        body: 'Slow work',
        batchId: 'expected-batch',
        expectedCount: 2,
        notifyPolicy: 'batch_all',
        timeoutMinutes: 5
      })
      h.setNow(10_000 + 6 * 60_000)
      const stalled = await h.supervisor.sweepStalledDelegations()
      expect(stalled).toHaveLength(1)
      expect(stalled[0]?.delegationId).toBe(d2.delegationId)
      expect(h.woken).toHaveLength(2)
      expect(h.woken[1]?.prompt).toContain('Batch Complete')

      // 2. Now the stalled sibling recovers and submits its real deliverable AFTER batch already fired!
      const recovered = await h.supervisor.report({
        callerBot: be,
        delegationId: d2.delegationId,
        summary: 'Recovered Part 2 deliverable with schema migration SQL'
      })
      expect(recovered.status).toBe('submitted')
      // Manager MUST receive a late-recovery supplement wake instead of silently losing the deliverable!
      expect(h.woken).toHaveLength(3)
      expect(h.woken[2]?.botId).toBe('chief')
      expect(h.woken[2]?.prompt).toContain('Late Batch Recovery')
      expect(h.woken[2]?.prompt).toContain('Recovered Part 2 deliverable with schema migration SQL')
    } finally {
      h.store.dispose()
    }
  })

  it('takes the report of an employee who finished the task after a failed run', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const lead = makeBot('lead', 'Lead', { role: 'member', managerBotId: 'chief' })
    const h = createHarness([chief, lead])
    try {
      const sent = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'Lead',
        title: 'Guide',
        body: 'Write it'
      })
      await h.store.updateDelegation(sent.delegationId, {
        status: 'failed',
        lastError: 'Upstream request failed with HTTP 502.'
      })
      const done = await h.supervisor.report({
        callerBot: lead,
        delegationId: sent.delegationId,
        summary: 'Guide is ready'
      })
      expect(done).toMatchObject({ status: 'submitted', lastError: null })
      expect(h.woken.at(-1)).toMatchObject({ botId: 'chief' })
      expect(h.woken.at(-1)?.prompt).toContain('Guide is ready')
    } finally {
      h.store.dispose()
    }
  })

  it('short-circuits fail_fast_cancel barrier even before expectedCount is reached when a sibling fails early (P2-47a)', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const fe = makeBot('fe', 'Frontend', { role: 'member', managerBotId: 'chief' })
    const be = makeBot('be', 'Backend', { role: 'member', managerBotId: 'chief' })
    const h = createHarness([chief, fe, be])
    try {
      // Planned batch of 3 tasks, only 2 dispatched so far before task 1 fails!
      const d1 = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'Frontend',
        title: 'Task 1 of 3',
        body: 'Fails fast',
        batchId: 'ff-short-batch',
        expectedCount: 3,
        notifyPolicy: 'fail_fast_cancel'
      })
      const d2 = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'Backend',
        title: 'Task 2 of 3',
        body: 'In flight',
        batchId: 'ff-short-batch',
        expectedCount: 3,
        notifyPolicy: 'fail_fast_cancel'
      })

      await h.supervisor.onSubordinateTurnFinished({
        botId: 'fe',
        sessionId: d1.assigneeSessionId!,
        outcome: 'error',
        assistantText: 'Fatal schema error'
      })

      // Task 2 must be canceled and chief MUST be woken immediately instead of hanging forever waiting for task 3!
      expect(h.store.getDelegation(d2.delegationId)?.status).toBe('canceled')
      expect(h.woken).toHaveLength(1)
      expect(h.woken[0]?.botId).toBe('chief')
      expect(h.woken[0]?.prompt).toContain('Batch Fail-Fast Aborted')
      expect(h.woken[0]?.prompt).toContain('Fatal schema error')
    } finally {
      h.store.dispose()
    }
  })

  it('extracts real error reasons from failed turn status items via botTurnFailureText', () => {
    expect(
      botTurnFailureText([
        {
          id: 'i1',
          body: {
            kind: 'message',
            role: 'assistant',
            blocks: [{ type: 'text', text: 'Working...' }]
          }
        },
        {
          id: 'i2',
          body: {
            kind: 'status',
            tone: 'error',
            text: 'API 429 rate limit exceeded on provider'
          }
        }
      ] as never)
    ).toBe('API 429 rate limit exceeded on provider')

    expect(
      botTurnFailureText([
        {
          id: 'i3',
          body: {
            kind: 'status',
            tone: 'info',
            orcaStop: { cause: 'process_exited_137' }
          }
        }
      ] as never)
    ).toBe('Stopped (process_exited_137)')
  })

  it('allows owner/superior to accept, rework, or close escalated and failed delegations without zombies (G-01)', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const fe = makeBot('fe', 'Frontend', { role: 'member', managerBotId: 'chief' })
    const h = createHarness([chief, fe])
    try {
      const dEscRework = await h.supervisor.dispatch({
        issuerBot: null,
        toBot: 'Frontend',
        title: 'Escalated then reworked',
        body: 'Needs guidance.'
      })
      await h.supervisor.escalate({
        callerBot: fe,
        delegationId: dEscRework.delegationId,
        reason: 'Missing API schema'
      })
      expect(h.store.getDelegation(dEscRework.delegationId)?.status).toBe('escalated')

      const reworked = await h.supervisor.actOnDelegation({
        callerBot: null,
        delegationId: dEscRework.delegationId,
        action: 'reject',
        feedback: 'Use v2 OpenAPI schema.'
      })
      expect(reworked.status).toBe('in_progress')
      expect(reworked.revisionCount).toBe(1)
      expect(reworked.lastError).toBeNull()

      const dEscAccept = await h.supervisor.dispatch({
        issuerBot: null,
        toBot: 'Frontend',
        title: 'Escalated then accepted',
        body: 'Partial acceptable.'
      })
      await h.supervisor.escalate({
        callerBot: fe,
        delegationId: dEscAccept.delegationId,
        reason: 'Blocked on external review'
      })
      const accepted = await h.supervisor.actOnDelegation({
        callerBot: null,
        delegationId: dEscAccept.delegationId,
        action: 'accept'
      })
      expect(accepted.status).toBe('accepted')

      const dFailed = await h.supervisor.dispatch({
        issuerBot: null,
        toBot: 'Frontend',
        title: 'Failed then closed',
        body: 'Will crash.'
      })
      await h.supervisor.onSubordinateTurnFinished({
        botId: 'fe',
        sessionId: dFailed.assigneeSessionId!,
        outcome: 'error',
        assistantText: 'Provider 502'
      })
      expect(h.store.getDelegation(dFailed.delegationId)?.status).toBe('failed')

      const closed = await h.supervisor.actOnDelegation({
        callerBot: null,
        delegationId: dFailed.delegationId,
        action: 'cancel'
      })
      expect(closed.status).toBe('canceled')
    } finally {
      h.store.dispose()
    }
  })
})
