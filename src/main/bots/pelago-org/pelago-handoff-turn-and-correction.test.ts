// Tests for Requirement 4 (turn-hook & watchdog peer wait), Requirement 5 (auto-captured correction),
// and Requirement 6 (Direct/CLI rule wording & CLI receipt view parity).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { COMMAND_SPECS } from '../../../cli/specs'
import {
  formatHandoffDelegationFullLine,
  handoffDelegationSendFields
} from '../../../cli/orchestration/messages/handoff-delegation-view'
import { botRulesSections } from '../bot-preamble'
import { buildPelagoOrgRosterSection } from '../ztc-shared/pelago-org-preamble'
import { PELAGO_DIRECT_TEAMMATE_TOOLS } from '../../pelago-direct/pelago-direct-collab-tool-defs-teammate'
import type * as RecipientRouting from '../../runtime/rpc/methods/orchestration/messaging/recipient-routing'
import {
  buildDelegationWakeMessageId,
  isQueuedWakeForDelegation
} from './pelago-delegation-wake-guard'
import { createOrgHandoffFixture } from './pelago-handoff-delegation.test-fixture'

vi.mock(
  '../bot-session-tabs',
  async () =>
    (await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'))
      .botSessionTabsMock
)
vi.mock(
  '../bot-chat-session',
  async () =>
    (await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'))
      .botChatSessionMock
)
vi.mock(
  '../bot-chat-mail-hold',
  async () =>
    (await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'))
      .botChatMailHoldMock
)
vi.mock(
  '../bot-chat-status-line',
  async () =>
    (await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'))
      .botChatStatusLineMock
)
vi.mock(
  '../../runtime/rpc/methods/orchestration/messaging/recipient-routing',
  async (original) =>
    (
      await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture')
    ).recipientRoutingMock(await original<typeof RecipientRouting>())
)

const cleanups: (() => void)[] = []

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.()
  }
  vi.restoreAllMocks()
})

describe('Requirement 4: turn-hook waits on promoted child and peer mail, watchdog handles timeout', () => {
  it('holds parent in_progress on promoted child and unanswered peer handoff/question, and stalls on watchdog timeout', async () => {
    const f = createOrgHandoffFixture(cleanups)
    const parent = await f.supervisor.dispatch({
      issuerBot: f.chief,
      issuerSessionId: f.chief.chatSessionId,
      toBot: f.opsLead.id,
      title: 'Full report',
      body: 'Gather inputs and report back.'
    })
    const leadSession = parent.assigneeSessionId!

    const child = await f.viaDirect(f.opsLead, leadSession, {
      toBot: 'OpsSub',
      kind: 'handoff',
      subject: 'Part 1',
      body: 'Collect Ops numbers.'
    })
    const turnA = await f.supervisor.onSubordinateTurnFinished({
      botId: f.opsLead.id,
      sessionId: leadSession,
      outcome: 'success',
      assistantText: 'Handed off to OpsSub, checking soon.'
    })
    expect(turnA?.status).toBe('in_progress')
    expect(f.woken).toHaveLength(0)

    const childRecord = f.store.getDelegation(String(child.delegationId))!
    await f.supervisor.report({
      callerBot: f.opsSub,
      callerSessionId: childRecord.assigneeSessionId!,
      delegationId: childRecord.delegationId,
      summary: 'Ops numbers done.'
    })
    await f.supervisor.actOnDelegation({
      callerBot: f.opsLead,
      delegationId: childRecord.delegationId,
      action: 'accept'
    })
    f.woken.length = 0

    const peerRes = await f.viaDirect(f.opsLead, leadSession, {
      toBot: 'FinLead',
      kind: 'handoff',
      subject: 'Finance check',
      body: 'Please verify revenue.'
    })
    expect(peerRes.promotedToDelegation).toBeUndefined()
    const turnB = await f.supervisor.onSubordinateTurnFinished({
      botId: f.opsLead.id,
      sessionId: leadSession,
      outcome: 'success',
      assistantText: 'Asked FinLead, waiting for reply.'
    })
    expect(turnB?.status).toBe('in_progress')
    expect(f.woken).toHaveLength(0)

    f.setNow(100_000 + parent.timeoutMs + 60_000)
    const stalled = await f.supervisor.sweepStalledDelegations()
    expect(stalled.map((d) => d.delegationId)).toContain(parent.delegationId)
    expect(f.store.getDelegation(parent.delegationId)?.status).toBe('stalled')
    expect(f.woken.some((w) => w.botId === f.chief.id && w.prompt.includes('STALLED'))).toBe(true)

    const parent2 = await f.supervisor.dispatch({
      issuerBot: f.chief,
      issuerSessionId: f.chief.chatSessionId,
      toBot: f.opsLead.id,
      title: 'Quick check',
      body: 'Confirm with FinLead.'
    })
    const leadSession2 = parent2.assigneeSessionId!
    const qSent = await f.viaDirect(f.opsLead, leadSession2, {
      toBot: 'FinLead',
      kind: 'question',
      subject: 'Revenue ok?',
      body: 'Did Q4 close?'
    })
    const qMsgId = (qSent.receipt as { message?: { id?: string } })?.message?.id ?? ''
    expect(qMsgId).toBeTruthy()
    const whileWaiting = await f.supervisor.onSubordinateTurnFinished({
      botId: f.opsLead.id,
      sessionId: leadSession2,
      outcome: 'success',
      assistantText: 'Asked FinLead, waiting.'
    })
    expect(whileWaiting?.status).toBe('in_progress')
    f.db.recordBotAnswer(qMsgId)
    const afterAnswer = await f.supervisor.onSubordinateTurnFinished({
      botId: f.opsLead.id,
      sessionId: leadSession2,
      outcome: 'success',
      assistantText: 'FinLead confirmed Q4 closed.'
    })
    expect(afterAnswer?.status).toBe('submitted')
  })
})

describe('Requirement 5: formal report replaces unreviewed auto-captured summary', () => {
  it('replaces auto-captured report (with or without delegationId), wakes superior as corrected report, and handles batch correction', async () => {
    const f = createOrgHandoffFixture(cleanups)
    const del = await f.supervisor.dispatch({
      issuerBot: f.chief,
      issuerSessionId: f.chief.chatSessionId,
      toBot: f.opsLead.id,
      title: 'Price review',
      body: 'Review Q4 prices.'
    })
    const leadSession = del.assigneeSessionId!
    const captured = await f.supervisor.onSubordinateTurnFinished({
      botId: f.opsLead.id,
      sessionId: leadSession,
      outcome: 'success',
      assistantText: 'Handed off, checking.'
    })
    expect(captured).toMatchObject({ status: 'submitted', autoCaptured: true })
    expect(f.woken).toHaveLength(1)
    expect(f.woken[0]?.prompt).toContain('Auto-Captured Report')

    const corrected = await f.supervisor.report({
      callerBot: f.opsLead,
      callerSessionId: leadSession,
      summary: 'Final verified price sheet attached.'
    })
    expect(corrected).toMatchObject({
      delegationId: del.delegationId,
      status: 'submitted',
      autoCaptured: false,
      summary: 'Final verified price sheet attached.'
    })
    expect(f.woken).toHaveLength(2)
    expect(f.woken[1]?.botId).toBe(f.chief.id)
    expect(f.woken[1]?.prompt).toContain('Corrected Report')
    expect(f.woken[1]?.prompt).toMatch(/corrected formal report replacing/i)
    expect(f.woken[1]?.prompt).toContain('Final verified price sheet attached.')
    expect(f.woken[1]?.messageId).not.toBe(f.woken[0]?.messageId)
    expect(
      isQueuedWakeForDelegation(
        {
          messageId: buildDelegationWakeMessageId(corrected, 'corrected_report', 100_000),
          body: { blocks: [{ type: 'text', text: f.woken[1]!.prompt }] }
        } as never,
        del.delegationId
      )
    ).toBe(true)

    await expect(
      f.supervisor.report({
        callerBot: f.opsLead,
        callerSessionId: leadSession,
        delegationId: del.delegationId,
        summary: 'Another overwrite.'
      })
    ).rejects.toThrow('cannot accept a new report')

    const b1 = await f.supervisor.dispatch({
      issuerBot: f.chief,
      issuerSessionId: f.chief.chatSessionId,
      toBot: f.opsLead.id,
      title: 'Batch item',
      body: 'Do batch item.',
      batchId: 'batch-corr',
      notifyPolicy: 'batch_all'
    })
    await f.supervisor.onSubordinateTurnFinished({
      botId: f.opsLead.id,
      sessionId: b1.assigneeSessionId!,
      outcome: 'success',
      assistantText: 'Interim batch note.'
    })
    const wokenBeforeBatchCorrection = f.woken.length
    await f.supervisor.report({
      callerBot: f.opsLead,
      callerSessionId: b1.assigneeSessionId!,
      summary: 'Final batch deliverable.'
    })
    expect(f.woken.length).toBe(wokenBeforeBatchCorrection + 1)
    expect(f.woken.at(-1)?.prompt).toContain('Corrected Report')
    expect(f.woken.at(-1)?.prompt).toContain('Final batch deliverable.')

    const del2 = await f.supervisor.dispatch({
      issuerBot: f.chief,
      issuerSessionId: f.chief.chatSessionId,
      toBot: f.opsLead.id,
      title: 'Already accepted',
      body: 'Quick check.'
    })
    await f.supervisor.onSubordinateTurnFinished({
      botId: f.opsLead.id,
      sessionId: del2.assigneeSessionId!,
      outcome: 'success',
      assistantText: 'Interim note.'
    })
    await f.supervisor.actOnDelegation({
      callerBot: f.chief,
      delegationId: del2.delegationId,
      action: 'accept'
    })
    await expect(
      f.supervisor.report({
        callerBot: f.opsLead,
        callerSessionId: del2.assigneeSessionId!,
        delegationId: del2.delegationId,
        summary: 'Too late.'
      })
    ).rejects.toThrow('cannot accept a new report')
  })
})

describe('Requirement 6 & CLI formatting parity', () => {
  it('documents subordinate dispatch vs colleague messaging concisely across Direct, CLI, tool defs, and specs', async () => {
    const f = createOrgHandoffFixture(cleanups)
    const directRoster = await buildPelagoOrgRosterSection({
      selfBotId: f.opsLead.id,
      sessionAgent: 'pelago-direct',
      allBots: f.bots,
      departments: f.departments,
      policy: 'balanced',
      fs: { readText: async () => null },
      botsRoot: '/tmp/bots'
    })
    const cliRoster = await buildPelagoOrgRosterSection({
      selfBotId: f.opsLead.id,
      sessionAgent: 'codex',
      allBots: f.bots,
      departments: f.departments,
      policy: 'balanced',
      fs: { readText: async () => null },
      botsRoot: '/tmp/bots'
    })
    expect(directRoster).toContain('delegation_dispatch')
    expect(directRoster).toContain('teammate_send')
    expect(cliRoster).toContain('bot dispatch')
    expect(cliRoster).toContain('orchestration send')

    expect(botRulesSections('pelago-direct', false, 'lead').rules).toContain('delegation_dispatch')
    expect(botRulesSections('pelago-direct', false, 'lead').rules).toContain('teammate_send')
    expect(botRulesSections('codex', false, 'lead').rules).toContain('bot dispatch')
    expect(botRulesSections('codex', false, 'lead').rules).toContain('orchestration send')
    expect(botRulesSections('pelago-direct', false, 'member').rules).not.toContain(
      'delegation_dispatch'
    )

    const teammateTool = PELAGO_DIRECT_TEAMMATE_TOOLS.find((t) => t.name === 'teammate_send')
    expect(teammateTool?.description).toContain('delegation_dispatch')
    const sendSpec = COMMAND_SPECS.find((s) => s.path.join(' ') === 'orchestration send')
    expect(sendSpec?.notes?.join('\n')).toContain('pelago bot dispatch')

    expect(
      handoffDelegationSendFields({
        handoffAction: 'dispatched',
        delegationId: 'D-abc',
        status: 'in_progress'
      })
    ).toEqual({ handoffAction: 'dispatched', delegationId: 'D-abc', status: 'in_progress' })
    expect(
      formatHandoffDelegationFullLine({
        handoffAction: 'rework_requested',
        delegationId: 'D-abc'
      })
    ).toBe('Returned D-abc for rework')
    expect(
      formatHandoffDelegationFullLine({
        handoffAction: 'ambiguous_rework',
        candidates: [
          { delegationId: 'D-1', title: 'A' },
          { delegationId: 'D-2', title: 'B' }
        ]
      })
    ).toBe('Multiple submitted tasks match (2); nothing was sent')
  })
})
