// End-to-end verification for `batch_all` interim review ("随到随看"), busy-superior coalescing,
// owner-news suppression & work-notice parsing, mid-level parent completion guard, and 3-engine rule parity.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import type { AgentSessionAttentionEdge } from '../../../shared/agent-session/view/agent-session-attention'
import {
  isCoordinatorOnlyChatNews,
  isSuperiorDelegationPrompt
} from '../../../shared/orchestration/workers/dispatched-worker-attention'
import { pelagoPromptWords } from '../../../shared/ztc-bots/pelago-prompt-words'
import {
  DELEGATION_UPDATE_SOURCE,
  pelagoWorkNotice,
  pelagoWorkReportLine
} from '../../../shared/ztc-bots/pelago-work-notice'
import { buildBotPreamble } from '../bot-preamble'
import { buildPelagoOrgRosterSection } from '../ztc-shared/pelago-org-preamble'
import { buildBatchInterimWakeMessageId } from './pelago-delegation-batch-interim'
import { buildPelagoEscalationPrompt, buildPelagoSuperiorWakePrompt } from './pelago-delegation-prompts'
import { PelagoDelegationSupervisor, type PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import { isQueuedWakeForDelegation } from './pelago-delegation-wake-guard'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

const HOST_ADMISSIBLE_OP_ID_RE = /^\d{13}-[0-9a-f]{32}$/
const BASE_COMPLETION = {
  scope: {
    executionHostId: 'local' as const,
    wslDistro: null,
    workspaceId: 'ws-test',
    workspaceKind: 'folder' as const
  },
  sessionId: 'sess-test',
  turnId: 'turn-1',
  outcome: 'success' as const,
  completedAt: 1_000
}
const DONE_EDGE: AgentSessionAttentionEdge = {
  type: 'completion',
  completion: BASE_COMPLETION
}
const AWAITING_USER_EDGE: AgentSessionAttentionEdge = {
  type: 'completion',
  completion: { ...BASE_COMPLETION, awaitingUser: true }
}

const tempDirs: string[] = []
const openStores: PelagoOrgStore[] = []

afterEach(async () => {
  while (openStores.length > 0) {
    openStores.pop()?.dispose()
  }
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined)
  }
})

function makeBot(id: string, name: string, org: Bot['org'], agent: BotAgent = 'pelago-direct'): Bot {
  return {
    id,
    name,
    hostId: 'local',
    description: name,
    agent,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    avatar: null,
    chatSessionId: null,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    org,
    createdAt: 1_000,
    updatedAt: 1_000
  }
}

async function createBatchInterimHarness(bots: readonly Bot[]) {
  const dir = await mkdtemp(join(tmpdir(), 'pelago-batch-interim-'))
  tempDirs.push(dir)
  const dbPath = join(dir, 'pelago-org.sqlite')
  let store = PelagoOrgStore.open(dbPath)
  openStores.push(store)

  let clock = 50_000
  let nextSession = 1
  const busyBots = new Set<string>()
  const woken: { botId: string; sessionId: string | null; prompt: string; messageId?: string }[] = []
  const withdrawnBatches: string[] = []

  const deps: PelagoSupervisorDeps = {
    store: () => inProcessPelagoOrg(() => store),
    listBots: () => bots,
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 30 }),
    startSubordinateSession: async (bot) => `sess-${bot.id}-${nextSession++}`,
    sendToBotSession: async (bot, sessionId, prompt, routing) => {
      woken.push({ botId: bot.id, sessionId, prompt, messageId: routing?.messageId })
      return sessionId ?? `sess-wake-${bot.id}`
    },
    isSuperiorBusyWithDelegation: (bot) => busyBots.has(bot.id),
    withdrawQueuedBatchInterimWakes: async (_bot, _sessionId, batchId) => {
      withdrawnBatches.push(batchId)
    },
    hasActiveWorkersForSession: () => false,
    emitEvent: async () => undefined,
    notifyChanged: () => undefined,
    now: () => clock
  }

  return {
    dbPath,
    getStore: () => store,
    reopenStore: () => {
      store.dispose()
      store = PelagoOrgStore.open(dbPath)
      openStores.push(store)
    },
    supervisor: new PelagoDelegationSupervisor(deps),
    woken,
    withdrawnBatches,
    setBusy: (botId: string, busy: boolean) => {
      if (busy) {
        busyBots.add(botId)
      } else {
        busyBots.delete(botId)
      }
    },
    setNow: (ms: number) => {
      clock = ms
    }
  }
}

describe('batch_all interim review (随到随看)', () => {
  it('wakes idle issuer immediately on 1st arrival, states X of N & who is still working, and marks already-accepted items on Batch Complete', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const excelBot = makeBot('excel', 'ExcelBot', { role: 'member', managerBotId: 'chief' })
    const wordBot = makeBot('word', 'WordBot', { role: 'member', managerBotId: 'chief' })
    const h = await createBatchInterimHarness([chief, excelBot, wordBot])

    const dExcel = await h.supervisor.dispatch({
      issuerBot: chief,
      issuerSessionId: 'sess-chief',
      toBot: 'ExcelBot',
      title: 'Monthly Excel',
      body: 'Make spreadsheet',
      batchId: 'month-pack',
      expectedCount: 2,
      notifyPolicy: 'batch_all'
    })
    const dWord = await h.supervisor.dispatch({
      issuerBot: chief,
      issuerSessionId: 'sess-chief',
      toBot: 'WordBot',
      title: 'Monthly Word',
      body: 'Write 1-page summary',
      batchId: 'month-pack',
      expectedCount: 2,
      notifyPolicy: 'batch_all'
    })

    // Excel arrives at minute 3 while Word is still running.
    await h.supervisor.report({
      callerBot: excelBot,
      delegationId: dExcel.delegationId,
      summary: 'Excel ready with 31 daily rows'
    })

    expect(h.woken).toHaveLength(1)
    const interim = h.woken[0]!
    expect(interim.botId).toBe('chief')
    expect(interim.prompt).toContain('[Pelago Batch Interim Review \u00b7 Batch month-pack \u00b7 1/2')
    expect(interim.prompt).toContain('1 of 2 tasks in batch')
    expect(interim.prompt).toContain('WordBot')
    expect(interim.prompt).toContain('do NOT deliver a final answer to the owner yet')
    expect(interim.prompt).toContain('NO_REPLY')
    expect(interim.messageId).toMatch(HOST_ADMISSIBLE_OP_ID_RE)
    expect(isSuperiorDelegationPrompt(interim.prompt)).toBe(true)

    // Chief reviews & accepts Excel now.
    await h.supervisor.actOnDelegation({
      callerBot: chief,
      delegationId: dExcel.delegationId,
      action: 'accept',
      feedback: 'Numbers match.'
    })

    // Word arrives later -> Batch Complete marks Excel as already reviewed & accepted!
    await h.supervisor.report({
      callerBot: wordBot,
      delegationId: dWord.delegationId,
      summary: 'Word 1-page brief ready'
    })

    expect(h.woken).toHaveLength(2)
    expect(h.withdrawnBatches).toContain('month-pack')
    const complete = h.woken[1]!
    expect(complete.prompt).toContain('[Pelago Batch Complete \u00b7 Batch month-pack \u00b7 2/2 settled]')
    expect(complete.prompt).toContain('Already reviewed and accepted')
    expect(complete.prompt).toContain('Word 1-page brief ready')
    // Top-level Chief's Batch Complete IS owner-facing news (NOT marked Internal).
    expect(isSuperiorDelegationPrompt(complete.prompt)).toBe(false)
  })

  it('defers & coalesces multiple arrivals while superior is busy, never reminds same revision twice, re-notifies on rework, and recovers across restart', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const b1 = makeBot('b1', 'Bot1', { role: 'member', managerBotId: 'chief' })
    const b2 = makeBot('b2', 'Bot2', { role: 'member', managerBotId: 'chief' })
    const b3 = makeBot('b3', 'Bot3', { role: 'member', managerBotId: 'chief' })
    const b4 = makeBot('b4', 'Bot4', { role: 'member', managerBotId: 'chief' })
    const h = await createBatchInterimHarness([chief, b1, b2, b3, b4])

    const d1 = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Bot1',
      title: 'Part 1',
      body: 'Do 1',
      batchId: 'b-coalesce',
      expectedCount: 4,
      notifyPolicy: 'batch_all'
    })
    const d2 = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Bot2',
      title: 'Part 2',
      body: 'Do 2',
      batchId: 'b-coalesce',
      expectedCount: 4,
      notifyPolicy: 'batch_all'
    })
    const d3 = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Bot3',
      title: 'Part 3',
      body: 'Do 3',
      batchId: 'b-coalesce',
      expectedCount: 4,
      notifyPolicy: 'batch_all'
    })
    const d4 = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Bot4',
      title: 'Part 4',
      body: 'Do 4',
      batchId: 'b-coalesce',
      expectedCount: 4,
      notifyPolicy: 'batch_all'
    })

    // d1 wakes Chief immediately.
    await h.supervisor.report({ callerBot: b1, delegationId: d1.delegationId, summary: 'P1 done' })
    expect(h.woken).toHaveLength(1)

    // Chief is now busy reviewing d1; d2 and d3 arrive -> deferred, ZERO extra wakes!
    h.setBusy('chief', true)
    await h.supervisor.report({ callerBot: b2, delegationId: d2.delegationId, summary: 'P2 done' })
    await h.supervisor.report({ callerBot: b3, delegationId: d3.delegationId, summary: 'P3 done' })
    expect(h.woken).toHaveLength(1)

    // Simulate app restart while deferred interim items wait in SQLite.
    h.reopenStore()

    // Chief finishes turn -> ONE merged wake carries BOTH d2 and d3!
    h.setBusy('chief', false)
    const flushed = await h.supervisor.flushPendingBatchInterimReviews({ botId: 'chief' })
    expect(flushed).toBe(1)
    expect(h.woken).toHaveLength(2)
    expect(h.woken[1]!.prompt).toContain('2 newly ready for review')
    expect(h.woken[1]!.prompt).toContain('3 of 4 tasks in batch')
    expect(h.woken[1]!.prompt).toContain('P2 done')
    expect(h.woken[1]!.prompt).toContain('P3 done')
    expect(h.woken[1]!.prompt).toContain('Bot4')
    expect(h.woken[1]!.prompt).not.toContain('P1 done')

    // Sweeping / flushing again does NOT remind d2 or d3 twice.
    expect(await h.supervisor.flushPendingBatchInterimReviews({ botId: 'chief' })).toBe(0)
    await h.supervisor.sweepStalledDelegations()
    expect(h.woken).toHaveLength(2)

    // Rejecting d2 and resubmitting revision 1 DOES wake interim review again (while d4 still works).
    await h.supervisor.actOnDelegation({
      callerBot: chief,
      delegationId: d2.delegationId,
      action: 'reject',
      feedback: 'Fix totals'
    })
    await h.supervisor.report({ callerBot: b2, delegationId: d2.delegationId, summary: 'P2 fixed v1' })
    const chiefWakesAfterRework = h.woken.filter((w) => w.botId === 'chief')
    expect(chiefWakesAfterRework).toHaveLength(3)
    expect(chiefWakesAfterRework[2]!.prompt).toContain('P2 fixed v1')

    // Finally d4 finishes -> Batch Complete fires; flushing afterward emits nothing.
    await h.supervisor.report({ callerBot: b4, delegationId: d4.delegationId, summary: 'P4 done' })
    const chiefWakesFinal = h.woken.filter((w) => w.botId === 'chief')
    expect(chiefWakesFinal).toHaveLength(4)
    expect(chiefWakesFinal[3]!.prompt).toContain('[Pelago Batch Complete \u00b7 Batch b-coalesce \u00b7 4/4 settled]')
    expect(await h.supervisor.flushPendingBatchInterimReviews()).toBe(0)
  })

  it('keeps fail_fast_cancel and each policies unchanged', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const b1 = makeBot('b1', 'Bot1', { role: 'member', managerBotId: 'chief' })
    const b2 = makeBot('b2', 'Bot2', { role: 'member', managerBotId: 'chief' })
    const h = await createBatchInterimHarness([chief, b1, b2])

    const f1 = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Bot1',
      title: 'FF 1',
      body: 'Go',
      batchId: 'b-ff',
      notifyPolicy: 'fail_fast_cancel'
    })
    await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Bot2',
      title: 'FF 2',
      body: 'Go',
      batchId: 'b-ff',
      notifyPolicy: 'fail_fast_cancel'
    })
    await h.supervisor.report({ callerBot: b1, delegationId: f1.delegationId, summary: 'FF1 ok' })
    // fail_fast_cancel does NOT wake for interim review!
    expect(h.woken).toHaveLength(0)

    // `each` still sends standard Delegation REPORTED.
    const e1 = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Bot1',
      title: 'Standalone',
      body: 'Go',
      notifyPolicy: 'each'
    })
    await h.supervisor.report({ callerBot: b1, delegationId: e1.delegationId, summary: 'Solo ok' })
    expect(h.woken).toHaveLength(1)
    expect(h.woken[0]!.prompt).toContain('[Pelago Delegation REPORTED \u00b7')
    expect(h.woken[0]!.prompt).not.toContain('Internal')
  })

  it('suppresses owner news for interim review and mid-level internal wakes, keeps top-level Batch Complete as owner news, and preserves mid-level parent completion guard', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const lead = makeBot('lead', 'Lead', { role: 'lead', managerBotId: 'chief' })
    const w1 = makeBot('w1', 'Worker1', { role: 'member', managerBotId: 'lead' })
    const w2 = makeBot('w2', 'Worker2', { role: 'member', managerBotId: 'lead' })
    const h = await createBatchInterimHarness([chief, lead, w1, w2])

    // Chief delegates parent task P to Lead.
    const parent = await h.supervisor.dispatch({
      issuerBot: chief,
      issuerSessionId: 'sess-chief',
      toBot: 'Lead',
      title: 'Full Q4 Pack',
      body: 'Coordinate both deliverables.'
    })

    // Lead dispatches C1 (expectedCount=2) first.
    const c1 = await h.supervisor.dispatch({
      issuerBot: lead,
      issuerSessionId: parent.assigneeSessionId,
      toBot: 'Worker1',
      title: 'Excel part',
      body: 'Do Excel',
      batchId: 'lead-b1',
      expectedCount: 2,
      notifyPolicy: 'batch_all'
    })
    await h.supervisor.report({ callerBot: w1, delegationId: c1.delegationId, summary: 'Excel v1' })

    // Lead gets interim review (NOT owner news).
    expect(h.woken).toHaveLength(1)
    const leadInterim = h.woken[0]!.prompt
    expect(isSuperiorDelegationPrompt(leadInterim)).toBe(true)
    expect(isCoordinatorOnlyChatNews(DONE_EDGE, 'done', () => undefined, leadInterim)).toBe(true)
    expect(isCoordinatorOnlyChatNews(AWAITING_USER_EDGE, 'done', () => undefined, leadInterim)).toBe(false)
    const asNotice = (text: string) => ({
      blocks: [{ type: 'text' as const, text }],
      memorySource: DELEGATION_UPDATE_SOURCE
    })

    // pelagoWorkReportLine returns null so latestStructuredAgentSessionPrompt preserves the bracket header!
    expect(pelagoWorkReportLine(asNotice(leadInterim))).toBeNull()
    const leadInterimNotice = pelagoWorkNotice(asNotice(leadInterim))
    expect(leadInterimNotice?.mark.kind).toBe('result')
    expect(leadInterimNotice?.senders.map((s) => s.name)).toEqual(['Worker1'])
    expect(pelagoPromptWords(leadInterim)).not.toContain('[Pelago Batch Interim Review')

    // Lead accepts C1 and finishes its interim review turn BEFORE C2 is even dispatched ->
    // parent P MUST remain in_progress (must NOT auto-capture prematurely)!
    await h.supervisor.actOnDelegation({
      callerBot: lead,
      delegationId: c1.delegationId,
      action: 'accept'
    })
    const prematureTurn = await h.supervisor.onSubordinateTurnFinished({
      botId: lead.id,
      sessionId: parent.assigneeSessionId!,
      outcome: 'success',
      assistantText: 'Accepted Excel part, waiting for Word part.'
    })
    expect(prematureTurn?.status).toBe('in_progress')
    expect(h.woken.filter((w) => w.botId === 'chief')).toHaveLength(0)

    // Lead dispatches C2; C2 reports -> Lead receives Batch Complete tagged `· Internal` (NOT owner news!).
    const c2 = await h.supervisor.dispatch({
      issuerBot: lead,
      issuerSessionId: parent.assigneeSessionId,
      toBot: 'Worker2',
      title: 'Word part',
      body: 'Do Word',
      batchId: 'lead-b1',
      expectedCount: 2,
      notifyPolicy: 'batch_all'
    })
    await h.supervisor.report({ callerBot: w2, delegationId: c2.delegationId, summary: 'Word v1' })

    const leadComplete = h.woken.at(-1)!
    expect(leadComplete.botId).toBe('lead')
    expect(leadComplete.prompt).toContain('Batch Complete')
    expect(leadComplete.prompt).toContain('\u00b7 Internal')
    expect(isSuperiorDelegationPrompt(leadComplete.prompt)).toBe(true)
    expect(isCoordinatorOnlyChatNews(DONE_EDGE, 'done', () => undefined, leadComplete.prompt)).toBe(true)
    expect(pelagoWorkReportLine(asNotice(leadComplete.prompt))).toBeNull()

    // Lead accepts C2 and reports parent P upward -> Chief receives top-level REPORTED (IS owner news!).
    await h.supervisor.actOnDelegation({
      callerBot: lead,
      delegationId: c2.delegationId,
      action: 'accept'
    })
    await h.supervisor.report({
      callerBot: lead,
      callerSessionId: parent.assigneeSessionId!,
      delegationId: parent.delegationId,
      summary: 'Both Excel and Word verified and packaged.'
    })
    const chiefWake = h.woken.at(-1)!
    expect(chiefWake.botId).toBe('chief')
    expect(chiefWake.prompt).toContain('[Pelago Delegation REPORTED \u00b7')
    expect(chiefWake.prompt).not.toContain('Internal')
    expect(isSuperiorDelegationPrompt(chiefWake.prompt)).toBe(false)
    expect(isCoordinatorOnlyChatNews(DONE_EDGE, 'done', () => undefined, chiefWake.prompt)).toBe(false)

    // Anti-spoofing fence: `· Internal` in the body of a normal prompt must NOT suppress owner news.
    const spoofed = '[Pelago Delegation REPORTED \u00b7 D-1 \u00b7 Worker1]\nBody says \u00b7 Internal but header does not.'
    expect(isSuperiorDelegationPrompt(spoofed)).toBe(false)

    // Verify wake message ID helper builds host-admissible IDs.
    const id = buildBatchInterimWakeMessageId(
      { batchId: 'lead-b1', issuerBotId: 'lead', parentDelegationId: parent.delegationId },
      [c1],
      123_456
    )
    expect(id).toMatch(HOST_ADMISSIBLE_OP_ID_RE)

    // Verify Review Reminder, Review Escalation, Auto-Captured Report, and Escalation respect hasSuperior cleanly
    // while pelagoWorkNotice still extracts the employee name accurately and wake withdrawal still matches.
    for (const kind of ['reported', 'auto_captured', 'review_reminder', 'review_escalated'] as const) {
      const internalPrompt = buildPelagoSuperiorWakePrompt(c1, 'Worker1', kind, 'Summary', {
        hasSuperior: true
      })
      const topPrompt = buildPelagoSuperiorWakePrompt(c1, 'Worker1', kind, 'Summary', {
        hasSuperior: false
      })
      expect(isSuperiorDelegationPrompt(internalPrompt), kind).toBe(true)
      expect(isCoordinatorOnlyChatNews(DONE_EDGE, 'done', () => undefined, internalPrompt), kind).toBe(true)
      expect(pelagoWorkReportLine(asNotice(internalPrompt)), kind).toBeNull()
      expect(
        pelagoWorkNotice(asNotice(internalPrompt))?.senders.map((s) => s.name),
        kind
      ).toEqual(['Worker1'])
      expect(
        isQueuedWakeForDelegation(
          {
            messageId: '0000000000000-00000000000000000000000000000000',
            body: { blocks: [{ type: 'text', text: internalPrompt }] }
          } as Parameters<typeof isQueuedWakeForDelegation>[0],
          c1.delegationId
        ),
        kind
      ).toBe(true)

      expect(isSuperiorDelegationPrompt(topPrompt), kind).toBe(false)
      expect(isCoordinatorOnlyChatNews(DONE_EDGE, 'done', () => undefined, topPrompt), kind).toBe(false)
    }
    const internalEsc = buildPelagoEscalationPrompt('Worker1', 'blocker', 'Stuck', c1.delegationId, {
      hasSuperior: true
    })
    expect(isSuperiorDelegationPrompt(internalEsc)).toBe(true)
    expect(pelagoWorkNotice(asNotice(internalEsc))?.senders.map((s) => s.name)).toEqual(['Worker1'])
    const topEsc = buildPelagoEscalationPrompt('Worker1', 'blocker', 'Stuck', c1.delegationId, {
      hasSuperior: false
    })
    expect(isSuperiorDelegationPrompt(topEsc)).toBe(false)
  })

  it('reroutes interim review cleanly when the issuing manager is paused', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const lead = makeBot('lead', 'Lead', { role: 'lead', managerBotId: 'chief' })
    const w1 = makeBot('w1', 'Worker1', { role: 'member', managerBotId: 'lead' })
    const w2 = makeBot('w2', 'Worker2', { role: 'member', managerBotId: 'lead' })
    const h = await createBatchInterimHarness([chief, lead, w1, w2])

    const c1 = await h.supervisor.dispatch({
      issuerBot: lead,
      issuerSessionId: 'sess-lead',
      toBot: 'Worker1',
      title: 'Part A',
      body: 'Do A',
      batchId: 'paused-lead-batch',
      expectedCount: 2,
      notifyPolicy: 'batch_all'
    })
    await h.supervisor.dispatch({
      issuerBot: lead,
      issuerSessionId: 'sess-lead',
      toBot: 'Worker2',
      title: 'Part B',
      body: 'Do B',
      batchId: 'paused-lead-batch',
      expectedCount: 2,
      notifyPolicy: 'batch_all'
    })

    // Pause Lead before Worker1 finishes -> fallback superior (Chief) receives interim review cleanly without dead sessionId.
    lead.paused = true
    await h.supervisor.report({ callerBot: w1, delegationId: c1.delegationId, summary: 'Part A ready' })
    expect(h.woken).toHaveLength(1)
    expect(h.woken[0]?.botId).toBe('chief')
    expect(h.woken[0]?.sessionId).toBeNull()
    expect(h.woken[0]?.prompt).toContain('[Pelago Batch Interim Review')
    expect(h.woken[0]?.prompt).toContain('Part A ready')
  })

  it('includes shared-source-data dispatch rules across pelago-direct, antigravity, and codex for managers only', async () => {
    const member = makeBot('m1', 'Mei', { role: 'member', managerBotId: 'c1' }, 'codex')
    for (const agent of ['pelago-direct', 'antigravity', 'codex'] as const) {
      const chiefPreamble = buildBotPreamble({
        name: 'Lin',
        agent,
        soul: 'Coordinate team.',
        memory: null,
        cloudCompat: false,
        orgTier: 'chief'
      })
      const memberPreamble = buildBotPreamble({
        name: 'Mei',
        agent,
        soul: 'Do work.',
        memory: null,
        cloudCompat: false,
        orgTier: 'member'
      })
      expect(chiefPreamble, agent).toContain('2+ tasks need the same data')
      expect(memberPreamble, agent).not.toContain('2+ tasks need the same data')
      if (agent === 'pelago-direct') {
        expect(chiefPreamble).toContain('shared_files')
      } else {
        expect(chiefPreamble).toContain('bot dispatch --files')
        expect(chiefPreamble).not.toContain('delegation_dispatch')
      }

      const chief = makeBot('c1', 'Lin', { role: 'chief' }, agent)
      const orgSection = await buildPelagoOrgRosterSection({
        selfBotId: chief.id,
        sessionAgent: agent,
        allBots: [chief, member],
        departments: [],
        policy: 'balanced',
        fs: { readText: async () => null },
        botsRoot: '/bots'
      })
      expect(orgSection, agent).toContain('2+ tasks need the same data')
      expect(orgSection, agent).toContain(agent === 'pelago-direct' ? 'shared_files' : '--files')
    }
  })
})
