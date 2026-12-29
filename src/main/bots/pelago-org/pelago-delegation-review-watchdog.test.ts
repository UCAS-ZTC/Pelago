// Submitted-delegation review reminder & upward escalation watchdog tests.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { DELEGATION_UPDATE_SOURCE, pelagoWorkNotice } from '../../../shared/ztc-bots/pelago-work-notice'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import {
  SUBMITTED_REVIEW_ESCALATE_MS,
  SUBMITTED_REVIEW_REMIND_MS
} from './pelago-delegation-watchdog'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined)
  }
})

function makeBot(id: string, name: string, org: Bot['org'], paused = false): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    chatSessionId: `home-${id}`,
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

function createReviewHarness(store: PelagoOrgStore, botsRef: { bots: Bot[] }, initialNow = 1_000_000) {
  let currentNow = initialNow
  let seq = 0
  let busyBotIds = new Set<string>()
  const woken: { botId: string; sessionId: string | null; prompt: string; messageId?: string }[] = []
  const ownerNotes: { sessionId: string | null; delegationId: string; text: string; unavailable: boolean }[] = []
  let watchdogArmed = 0

  const supervisor = new PelagoDelegationSupervisor({
    store: () => inProcessPelagoOrg(() => store),
    listBots: () => botsRef.bots,
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 30 }),
    startSubordinateSession: async (bot) => `sess-${bot.id}-${++seq}`,
    sendToBotSession: async (bot, sessionId, prompt, routing) => {
      woken.push({ botId: bot.id, sessionId, prompt, messageId: routing?.messageId })
    },
    hasActiveWorkersForSession: () => false,
    armWatchdog: () => {
      watchdogArmed += 1
    },
    isSuperiorBusyWithDelegation: (superiorBot) => busyBotIds.has(superiorBot.id),
    notifyOwnerChat: async (input) => {
      ownerNotes.push({
        sessionId: input.sessionId,
        delegationId: input.delegation.delegationId,
        text: input.text,
        unavailable: input.superiorUnavailable
      })
    },
    emitEvent: async () => undefined,
    notifyChanged: () => undefined,
    now: () => currentNow
  })

  return {
    supervisor,
    woken,
    ownerNotes,
    getWatchdogArmed: () => watchdogArmed,
    setNow: (ms: number) => {
      currentNow = ms
    },
    setBusyBots: (ids: string[]) => {
      busyBotIds = new Set(ids)
    }
  }
}

describe('Submitted delegation review reminder and upward escalation watchdog', () => {
  it('reminds superior once after 10m (skipping while busy), escalates up one level after 30m, then notifies owner once', async () => {
    const store = PelagoOrgStore.open(':memory:')
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const lead = makeBot('lead', 'OpsLead', { role: 'lead', managerBotId: 'chief' })
    const staff = makeBot('staff', 'Analyst', { role: 'member', managerBotId: 'lead' })
    const h = createReviewHarness(store, { bots: [chief, lead, staff] }, 100_000)

    try {
      const parent = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'home-chief',
        toBot: 'OpsLead',
        title: 'Q4 pricing',
        body: 'Coordinate pricing.',
        timeoutMinutes: 240
      })
      const child = await h.supervisor.dispatch({
        issuerBot: lead,
        issuerSessionId: parent.assigneeSessionId,
        parentDelegationId: parent.delegationId,
        toBot: 'Analyst',
        title: 'Build price table',
        body: 'Save to deliverables.'
      })
      await h.supervisor.report({
        callerBot: staff,
        delegationId: child.delegationId,
        summary: 'Price table ready.',
        result: { deliverablePaths: ['/bots/_departments/ops/deliverables/prices.xlsx'] }
      })
      expect(h.woken).toHaveLength(1) // initial report wake to Lead
      expect(h.getWatchdogArmed()).toBeGreaterThan(0)

      // Before 10 min: no reminder.
      h.setNow(100_000 + SUBMITTED_REVIEW_REMIND_MS - 1_000)
      await h.supervisor.sweepStalledDelegations()
      expect(h.woken).toHaveLength(1)

      // At 10 min while Lead is busy: deferred!
      h.setBusyBots(['lead'])
      h.setNow(100_000 + SUBMITTED_REVIEW_REMIND_MS + 1_000)
      await h.supervisor.sweepStalledDelegations()
      expect(h.woken).toHaveLength(1)

      // Once Lead is idle: reminds Lead ONCE with task & deliverable path!
      h.setBusyBots([])
      h.setNow(100_000 + SUBMITTED_REVIEW_REMIND_MS + 30_000)
      await h.supervisor.sweepStalledDelegations()
      expect(h.woken).toHaveLength(2)
      expect(h.woken[1]).toMatchObject({
        botId: 'lead',
        sessionId: parent.assigneeSessionId
      })
      expect(h.woken[1]!.prompt).toContain('[Pelago Review Reminder')
      expect(h.woken[1]!.prompt).toContain('Build price table')
      expect(h.woken[1]!.prompt).toContain('/bots/_departments/ops/deliverables/prices.xlsx')
      // Verify UI notice parser recognizes it (never displayed as owner-typed message).
      const parsedReminder = pelagoWorkNotice({
        memorySource: DELEGATION_UPDATE_SOURCE,
        blocks: [{ type: 'text', text: h.woken[1]!.prompt }]
      })
      expect(parsedReminder?.mark.kind).toBe('question')

      // Sweeping again at +15m after reminder does NOT spam Lead.
      h.setNow(100_000 + SUBMITTED_REVIEW_REMIND_MS + 30_000 + 15 * 60_000)
      await h.supervisor.sweepStalledDelegations()
      expect(h.woken).toHaveLength(2)

      // At +30m after reminder: escalates ONCE to Chief!
      const escalatedAt = 100_000 + SUBMITTED_REVIEW_REMIND_MS + 30_000 + SUBMITTED_REVIEW_ESCALATE_MS
      h.setNow(escalatedAt)
      await h.supervisor.sweepStalledDelegations()
      expect(h.woken).toHaveLength(3)
      expect(h.woken[2]).toMatchObject({ botId: 'chief', sessionId: null })
      expect(h.woken[2]!.prompt).toContain('[Pelago Review Escalation')
      expect(h.woken[2]!.prompt).toContain('/bots/_departments/ops/deliverables/prices.xlsx')
      const parsedEscalation = pelagoWorkNotice({
        memorySource: DELEGATION_UPDATE_SOURCE,
        blocks: [{ type: 'text', text: h.woken[2]!.prompt }]
      })
      expect(parsedEscalation?.mark.kind).toBe('question')

      // At +15m after escalating to Chief: no spam.
      h.setNow(escalatedAt + 15 * 60_000)
      await h.supervisor.sweepStalledDelegations()
      expect(h.woken).toHaveLength(3)
      expect(h.ownerNotes).toHaveLength(0)

      // At +30m after escalating to Chief: top is Owner -> ONE note in owner's chat!
      h.setNow(escalatedAt + SUBMITTED_REVIEW_ESCALATE_MS)
      await h.supervisor.sweepStalledDelegations()
      expect(h.ownerNotes).toHaveLength(1)
      expect(h.ownerNotes[0]).toMatchObject({
        sessionId: 'home-chief',
        delegationId: child.delegationId,
        unavailable: false
      })
      expect(h.ownerNotes[0]!.text).toContain('Build price table')
      expect(h.ownerNotes[0]!.text).toContain('/bots/_departments/ops/deliverables/prices.xlsx')

      // Sweeping much later never notifies anyone again.
      h.setNow(escalatedAt + 5 * SUBMITTED_REVIEW_ESCALATE_MS)
      await h.supervisor.sweepStalledDelegations()
      expect(h.woken).toHaveLength(3)
      expect(h.ownerNotes).toHaveLength(1)
    } finally {
      store.dispose()
    }
  })

  it('skips reminder when superior already handled it, ignores owner-dispatched tasks, and immediately escalates when superior is paused or deleted', async () => {
    const store = PelagoOrgStore.open(':memory:')
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const lead = makeBot('lead', 'OpsLead', { role: 'lead', managerBotId: 'chief' })
    const staff = makeBot('staff', 'Analyst', { role: 'member', managerBotId: 'lead' })
    const botsRef = { bots: [chief, lead, staff] }
    const h = createReviewHarness(store, botsRef, 500_000)

    try {
      // 1. Owner-dispatched task (`issuerBotId: null`) is never reminded or escalated.
      const ownerDel = await h.supervisor.dispatch({
        issuerBot: null,
        toBot: 'Chief',
        title: 'Owner direct task',
        body: 'Report to me.'
      })
      await h.supervisor.report({
        callerBot: chief,
        delegationId: ownerDel.delegationId,
        summary: 'Ready for owner.'
      })
      h.setNow(500_000 + 2 * SUBMITTED_REVIEW_ESCALATE_MS)
      await h.supervisor.sweepStalledDelegations()
      expect(h.woken).toHaveLength(0)
      expect(h.ownerNotes).toHaveLength(0)

      // 2. Superior accepts before 10 min -> zero reminders.
      h.setNow(600_000)
      const handled = await h.supervisor.dispatch({
        issuerBot: lead,
        issuerSessionId: 'home-lead',
        toBot: 'Analyst',
        title: 'Handled fast',
        body: 'Quick task.'
      })
      await h.supervisor.report({ callerBot: staff, delegationId: handled.delegationId, summary: 'Done.' })
      await h.supervisor.actOnDelegation({
        callerBot: lead,
        delegationId: handled.delegationId,
        action: 'accept'
      })
      const wokenAfterHandled = h.woken.length
      h.setNow(600_000 + 2 * SUBMITTED_REVIEW_ESCALATE_MS)
      await h.supervisor.sweepStalledDelegations()
      expect(h.woken).toHaveLength(wokenAfterHandled)

      // 3. Superior paused after submission -> immediate escalation to Chief (no 10m wait), then if Chief deleted -> Owner!
      h.setNow(700_000)
      const pausedCase = await h.supervisor.dispatch({
        issuerBot: lead,
        issuerSessionId: 'home-lead',
        toBot: 'Analyst',
        title: 'Paused lead task',
        body: 'Needs review.'
      })
      await h.supervisor.report({ callerBot: staff, delegationId: pausedCase.delegationId, summary: 'Submitted.' })
      const wokenBeforePause = h.woken.length
      botsRef.bots = [chief, { ...lead, paused: true }, staff]
      h.setNow(700_000 + 60_000) // only 1 min later!
      await h.supervisor.sweepStalledDelegations()
      expect(h.woken).toHaveLength(wokenBeforePause + 1)
      expect(h.woken.at(-1)?.botId).toBe('chief')

      // Now Chief is deleted -> immediate escalation to Owner!
      botsRef.bots = [{ ...lead, paused: true }, staff]
      h.setNow(700_000 + 120_000)
      await h.supervisor.sweepStalledDelegations()
      expect(h.ownerNotes).toHaveLength(1)
      expect(h.ownerNotes[0]).toMatchObject({
        delegationId: pausedCase.delegationId,
        unavailable: true
      })
    } finally {
      store.dispose()
    }
  })

  it('does not repeat reminders or escalations across app restarts (persisted in SQLite)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pelago-review-restart-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'pelago-org.sqlite')
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const lead = makeBot('lead', 'OpsLead', { role: 'lead', managerBotId: 'chief' })

    const store1 = PelagoOrgStore.open(dbPath)
    let delId = ''
    try {
      const h1 = createReviewHarness(store1, { bots: [chief, lead] }, 1_000_000)
      const del = await h1.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'home-chief',
        toBot: 'OpsLead',
        title: 'Persist across restart',
        body: 'Write brief.'
      })
      delId = del.delegationId
      await h1.supervisor.report({ callerBot: lead, delegationId: delId, summary: 'Brief done.' })
      h1.setNow(1_000_000 + SUBMITTED_REVIEW_REMIND_MS)
      await h1.supervisor.sweepStalledDelegations()
      expect(h1.woken).toHaveLength(2) // 1 initial + 1 reminder
      expect(store1.hasSweepableDelegations()).toBe(true)
    } finally {
      store1.dispose()
    }

    // Simulate app restart: brand new PelagoOrgStore + Supervisor reading same SQLite file!
    const store2 = PelagoOrgStore.open(dbPath)
    try {
      const h2 = createReviewHarness(
        store2,
        { bots: [chief, lead] },
        1_000_000 + SUBMITTED_REVIEW_REMIND_MS + 5 * 60_000
      )
      await h2.supervisor.sweepStalledDelegations()
      // Must NOT re-remind Chief after restart!
      expect(h2.woken).toHaveLength(0)
      expect(h2.ownerNotes).toHaveLength(0)

      // Once 30m passes after original reminder, escalates ONCE to Owner.
      h2.setNow(1_000_000 + SUBMITTED_REVIEW_REMIND_MS + SUBMITTED_REVIEW_ESCALATE_MS)
      await h2.supervisor.sweepStalledDelegations()
      expect(h2.ownerNotes).toHaveLength(1)
      expect(h2.ownerNotes[0]?.delegationId).toBe(delId)
      expect(store2.hasSweepableDelegations()).toBe(false)
    } finally {
      store2.dispose()
    }

    // Third restart after owner already notified -> still zero duplicate notifications.
    const store3 = PelagoOrgStore.open(dbPath)
    try {
      const h3 = createReviewHarness(
        store3,
        { bots: [chief, lead] },
        1_000_000 + 10 * SUBMITTED_REVIEW_ESCALATE_MS
      )
      await h3.supervisor.sweepStalledDelegations()
      expect(h3.woken).toHaveLength(0)
      expect(h3.ownerNotes).toHaveLength(0)
    } finally {
      store3.dispose()
    }
  })
})
