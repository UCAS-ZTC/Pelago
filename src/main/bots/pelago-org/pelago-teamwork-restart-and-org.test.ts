// Whole-job restart resilience, org-change, and manager-handoff integration tests (Scenarios 4–6).
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as RecipientRouting from '../../runtime/rpc/methods/orchestration/messaging/recipient-routing'
import { createOrgHandoffFixture } from './pelago-handoff-delegation.test-fixture'
import {
  createWholeJobHarness,
  makeTeamBot,
  makeTeamDept
} from './pelago-teamwork-whole-job.test-fixture'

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

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.()
  }
  vi.restoreAllMocks()
})

describe('Scenario 4: restart (new store + supervisor) after every step preserves state without duplicates', () => {
  it('survives restarts after every single transition with zero lost/duplicate wakes and intact shared files', async () => {
    const h = await createWholeJobHarness()
    cleanups.push(() => h.dispose())
    const [chief, lead, emp1, emp2] = h.bots as [
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0]
    ]

    const srcFile = join(h.botHome(chief), 'shared-plan.md')
    await writeFile(srcFile, 'Canonical plan v1\n', 'utf8')

    // Step 1: Chief -> Lead with shared file, then RESTART.
    const dMgr = await h.getSupervisor().dispatch({
      issuerBot: chief,
      issuerSessionId: chief.chatSessionId,
      toBot: lead.id,
      title: '重启韧性测试',
      body: '带共用底稿派两份。',
      sharedFiles: [srcFile]
    })
    h.reopen()
    expect(h.getStore().getDelegation(dMgr.delegationId)?.sharedFiles).toHaveLength(1)
    expect(await readFile(dMgr.sharedFiles![0]!.path, 'utf8')).toBe('Canonical plan v1\n')

    // Step 2: Lead dispatches batch of 2 re-sharing the file, then RESTART.
    const d1 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: dMgr.assigneeSessionId,
      toBot: emp1.id,
      title: '子任务1',
      body: '执行1',
      batchId: 'restart-b',
      expectedCount: 2,
      notifyPolicy: 'batch_all',
      sharedFiles: [dMgr.sharedFiles![0]!.path]
    })
    const d2 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: dMgr.assigneeSessionId,
      toBot: emp2.id,
      title: '子任务2',
      body: '执行2',
      batchId: 'restart-b',
      expectedCount: 2,
      notifyPolicy: 'batch_all',
      sharedFiles: [dMgr.sharedFiles![0]!.path]
    })
    h.reopen()
    await h.getStore().applyStartupGrace()
    expect(await readFile(d1.sharedFiles![0]!.path, 'utf8')).toBe('Canonical plan v1\n')
    expect(await readFile(d2.sharedFiles![0]!.path, 'utf8')).toBe('Canonical plan v1\n')
    expect(h.started).toHaveLength(3)

    // Step 3: Emp1 reports -> Interim review wakes Lead, then RESTART + sweep must NOT duplicate!
    await h.getSupervisor().report({ callerBot: emp1, delegationId: d1.delegationId, summary: 'S1' })
    expect(h.woken).toHaveLength(1)
    h.reopen()
    await h.getSupervisor().sweepStalledDelegations()
    expect(h.woken).toHaveLength(1)

    // Step 4: Lead accepts d1, then RESTART.
    await h.getSupervisor().actOnDelegation({
      callerBot: lead,
      delegationId: d1.delegationId,
      action: 'accept',
      note: '已查S1'
    })
    h.reopen()

    // Step 5: Lead is busy when Emp2 reports -> deferred Batch Complete survives RESTART!
    h.setBusy(lead.id, true)
    await h.getSupervisor().report({ callerBot: emp2, delegationId: d2.delegationId, summary: 'S2' })
    expect(h.woken).toHaveLength(1)
    expect(h.getStore().hasSweepableDelegations(h.now())).toBe(true)

    h.reopen()
    h.setBusy(lead.id, false)
    await h.getSupervisor().sweepStalledDelegations()
    expect(h.woken).toHaveLength(2)
    expect(h.woken[1]?.prompt).toContain('[Pelago Batch Complete')
    expect(h.woken[1]?.prompt).toContain('Already reviewed and accepted')
    expect(h.woken[1]?.prompt).toContain('S2')

    // Step 6: RESTART again + sweep -> zero duplicate Batch Complete!
    h.reopen()
    await h.getSupervisor().sweepStalledDelegations()
    expect(h.woken).toHaveLength(2)

    // Step 7: Batch Complete send failure rolls back batch_notified_at so restart recovers it!
    const f1 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: dMgr.assigneeSessionId,
      toBot: emp1.id,
      title: 'Retry-send 1',
      body: 'Do',
      batchId: 'send-fail-b',
      expectedCount: 1,
      notifyPolicy: 'batch_all'
    })
    h.failNextSendWith(new Error('transient chat transport error'))
    await expect(
      h.getSupervisor().report({ callerBot: emp1, delegationId: f1.delegationId, summary: 'F1' })
    ).rejects.toThrow(/transient/)
    expect(h.getStore().getDelegation(f1.delegationId)?.batchNotifiedAt).toBeNull()
    h.reopen()
    await h.getSupervisor().sweepStalledDelegations()
    expect(h.woken.at(-1)?.prompt).toContain('F1')
    expect(h.getStore().getDelegation(f1.delegationId)?.batchNotifiedAt).not.toBeNull()
  })
})

describe('Scenario 5: issuer/assignee paused or deleted, manager changed, department head changed', () => {
  it('handles paused/deleted issuer batch fallback without duplicate escalation and allows fallback superior to batch-accept', async () => {
    const h = await createWholeJobHarness()
    cleanups.push(() => h.dispose())
    const [chief, lead, emp1, emp2] = h.bots as [
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0]
    ]

    const d1 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: lead.chatSessionId,
      toBot: emp1.id,
      title: 'T1',
      body: 'Do 1',
      batchId: 'paused-issuer-b',
      expectedCount: 2,
      notifyPolicy: 'batch_all'
    })
    const d2 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: lead.chatSessionId,
      toBot: emp2.id,
      title: 'T2',
      body: 'Do 2',
      batchId: 'paused-issuer-b',
      expectedCount: 2,
      notifyPolicy: 'batch_all'
    })

    // Pause Lead mid-flight -> paused Lead cannot dispatch or act!
    lead.paused = true
    await expect(
      h.getSupervisor().dispatch({
        issuerBot: lead,
        toBot: emp1.id,
        title: 'Blocked',
        body: 'Paused'
      })
    ).rejects.toThrow(/paused/i)

    // Both employees report -> Batch Complete falls back to Chief.
    await h.getSupervisor().report({ callerBot: emp1, delegationId: d1.delegationId, summary: 'R1' })
    await h.getSupervisor().report({ callerBot: emp2, delegationId: d2.delegationId, summary: 'R2' })
    const chiefComplete = h.woken.at(-1)!
    expect(chiefComplete.botId).toBe(chief.id)
    expect(chiefComplete.sessionId).toBeNull()
    expect(chiefComplete.prompt).toContain('[Pelago Batch Complete')

    // Sweeping 1 minute later must NOT spam duplicate Review Escalations to Chief!
    const wakesAfterComplete = h.woken.length
    h.advanceMs(60_000)
    await h.getSupervisor().sweepStalledDelegations()
    expect(h.woken).toHaveLength(wakesAfterComplete)

    // Chief (fallback superior) MUST be able to batch-accept the paused Lead's batch!
    const accepted = await h.getSupervisor().acceptBatch({
      callerBot: chief,
      batchId: 'paused-issuer-b',
      note: '幕僚长代验收'
    })
    expect(accepted.acceptedCount).toBe(2)
    expect(accepted.skippedCount).toBe(0)
  })

  it('handles issuer deleted, issuer manager changed, assignee paused/deleted, and department head changed', async () => {
    const chiefA = makeTeamBot('chief-a', '幕僚长A', { role: 'chief', managerBotId: null })
    const chiefB = makeTeamBot('chief-b', '总监B', { role: 'lead', managerBotId: null })
    const leadOld = makeTeamBot('lead-old', '旧主管', {
      role: 'lead',
      departmentId: 'dept-ops',
      managerBotId: 'chief-a'
    })
    const leadNew = makeTeamBot('lead-new', '新主管', {
      role: 'lead',
      departmentId: 'dept-ops',
      managerBotId: 'chief-a'
    })
    const emp1 = makeTeamBot('emp1', '员工甲', {
      role: 'member',
      departmentId: 'dept-ops',
      managerBotId: null
    })
    const emp2 = makeTeamBot('emp2', '员工乙', {
      role: 'member',
      departmentId: 'dept-ops',
      managerBotId: null
    })
    const h = await createWholeJobHarness({
      bots: [chiefA, chiefB, leadOld, leadNew, emp1, emp2],
      departments: [makeTeamDept('dept-ops', '业务部', 'lead-old')]
    })
    cleanups.push(() => h.dispose())

    // 1. LeadOld dispatches two tasks to emp1; then department head switches to LeadNew!
    const dDept = await h.getSupervisor().dispatch({
      issuerBot: leadOld,
      issuerSessionId: leadOld.chatSessionId,
      toBot: emp1.id,
      title: '部门任务',
      body: '执行部门任务'
    })
    const dDelIssuer = await h.getSupervisor().dispatch({
      issuerBot: leadOld,
      issuerSessionId: leadOld.chatSessionId,
      toBot: emp1.id,
      title: '旧主管离职任务',
      body: '执行'
    })
    h.departments[0]!.headBotId = 'lead-new'
    await h.getSupervisor().report({ callerBot: emp1, delegationId: dDept.delegationId, summary: '完成' })
    // New department head (LeadNew) is authorized to accept emp1's task!
    const accByNewHead = await h.getSupervisor().actOnDelegation({
      callerBot: leadNew,
      delegationId: dDept.delegationId,
      action: 'accept'
    })
    expect(accByNewHead.status).toBe('accepted')

    // 2. LeadOld is DELETED -> emp1's report for dDelIssuer routes directly to LeadNew!
    const oldIdx = h.bots.findIndex((b) => b.id === 'lead-old')
    h.bots.splice(oldIdx, 1)
    await h.getSupervisor().onSubordinateUnavailable('lead-old', '旧主管 was deleted.')
    await h.getSupervisor().report({ callerBot: emp1, delegationId: dDelIssuer.delegationId, summary: '交接给新主管' })
    expect(h.woken.at(-1)?.botId).toBe('lead-new')
    expect(h.woken.at(-1)?.sessionId).toBeNull()

    // 3. LeadNew changes manager from chief-a to chief-b -> maxRevisions escalates to chief-b!
    leadNew.org = { ...leadNew.org, managerBotId: 'chief-b' }
    const dReorg = await h.getSupervisor().dispatch({
      issuerBot: leadNew,
      issuerSessionId: leadNew.chatSessionId,
      toBot: emp1.id,
      title: '换上级后升级测试',
      body: '执行',
      maxRevisions: 1
    })
    await h.getSupervisor().report({ callerBot: emp1, delegationId: dReorg.delegationId, summary: 'v0' })
    await h.getSupervisor().actOnDelegation({ callerBot: leadNew, delegationId: dReorg.delegationId, action: 'reject', feedback: '改1' })
    await h.getSupervisor().report({ callerBot: emp1, delegationId: dReorg.delegationId, summary: 'v1' })
    await h.getSupervisor().actOnDelegation({ callerBot: leadNew, delegationId: dReorg.delegationId, action: 'reject', feedback: '还是不行' })
    expect(h.woken.at(-1)?.botId).toBe('chief-b')

    // 4. Assignee emp2 paused/deleted mid-task -> escalates, wakes LeadNew, cancels session, refuses rework!
    const dEmp2 = await h.getSupervisor().dispatch({
      issuerBot: leadNew,
      issuerSessionId: leadNew.chatSessionId,
      toBot: emp2.id,
      title: '员工乙任务',
      body: '执行'
    })
    emp2.paused = true
    await h.getSupervisor().onSubordinateUnavailable(emp2.id, '员工乙 was paused.')
    expect(h.getStore().getDelegation(dEmp2.delegationId)?.status).toBe('escalated')
    expect(h.canceledSessions).toContain(dEmp2.assigneeSessionId)
    expect(h.woken.at(-1)?.botId).toBe('lead-new')
    await expect(
      h.getSupervisor().actOnDelegation({
        callerBot: leadNew,
        delegationId: dEmp2.delegationId,
        action: 'reject',
        feedback: '重做'
      })
    ).rejects.toThrow(/paused or unavailable/i)
  })
})

describe('Scenario 6: manager handoff via Direct & CLI, parent single-settle, busy/depth/existing-submitted', () => {
  it('promotes both Direct and CLI handoffs, holds parent, wakes on child report, settles parent once, and enforces busy/depth/submitted guards', async () => {
    const syncCleanups: (() => void)[] = []
    cleanups.push(() => {
      while (syncCleanups.length > 0) {
        syncCleanups.pop()?.()
      }
    })
    const f = createOrgHandoffFixture(syncCleanups)

    // Parent task assigned to OpsLead by Chief.
    const parent = await f.supervisor.dispatch({
      issuerBot: f.chief,
      issuerSessionId: f.chief.chatSessionId,
      toBot: f.opsLead.id,
      title: '转活集成任务',
      body: '把任务交给下属并在汇总后只汇报一次。'
    })
    const leadSession = parent.assigneeSessionId!

    // 1. Direct handoff -> promoted; Lead's turn end does NOT auto-report parent!
    const directRes = await f.viaDirect(f.opsLead, leadSession, {
      toBot: 'OpsSub',
      kind: 'handoff',
      subject: 'Direct 子任务',
      body: '请整理巡检结果。'
    })
    expect(directRes.promotedToDelegation).toBe(true)
    expect(directRes.handoffAction).toBe('dispatched')
    const child1Id = String(directRes.delegationId)

    // Subordinate is ALREADY busy on child1 when Lead sends a second CLI handoff -> it may be about child1, so the
    // Lead is asked; a task handed out as a separate one opens an isolated session.
    const cliRes = (await f.viaCliRpc(leadSession, {
      to: 'bot:OpsSub',
      type: 'handoff',
      subject: 'CLI 子任务',
      body: '并行处理另一份检查。'
    })) as Record<string, unknown>
    expect(cliRes).toMatchObject({ ok: false, handoffAction: 'under_way' })
    const { delegationId: child2Id } = await f.supervisor.dispatch({
      issuerBot: f.opsLead,
      issuerSessionId: leadSession,
      toBot: f.opsSub.id,
      parentDelegationId: parent.delegationId,
      title: 'CLI 子任务',
      body: '并行处理另一份检查。'
    })
    expect(child2Id).not.toBe(child1Id)
    const child1 = f.store.getDelegation(child1Id)!
    const child2 = f.store.getDelegation(child2Id)!
    expect(child2.assigneeSessionId).not.toBe(child1.assigneeSessionId)

    // Lead finishes its turn -> parent stays in_progress (NO auto-report).
    const holdParent = await f.supervisor.onSubordinateTurnFinished({
      botId: f.opsLead.id,
      sessionId: leadSession,
      outcome: 'success',
      assistantText: '已通过消息转活，等待下属完成。'
    })
    expect(holdParent?.status).toBe('in_progress')
    expect(f.woken.filter((w) => w.botId === f.chief.id)).toHaveLength(0)

    // Child 1 submits -> Lead is woken; another handoff to OpsSub now becomes REWORK (1 submitted match)!
    await f.supervisor.report({
      callerBot: f.opsSub,
      callerSessionId: child1.assigneeSessionId!,
      delegationId: child1Id,
      summary: '初版结果'
    })
    expect(f.woken.at(-1)?.botId).toBe(f.opsLead.id)
    expect(f.woken.at(-1)?.sessionId).toBe(leadSession)

    const reworkViaDirect = await f.viaDirect(f.opsLead, leadSession, {
      toBot: 'OpsSub',
      kind: 'handoff',
      subject: '请补充数据来源',
      body: '初版缺少出处，请补齐。'
    })
    expect(reworkViaDirect.handoffAction).toBe('rework_requested')
    expect(reworkViaDirect.delegationId).toBe(child1Id)
    expect(f.store.getDelegation(child1Id)?.revisionCount).toBe(1)

    // Both children submit -> now 2 submitted matches -> handoff refuses ambiguously without guessing!
    await f.supervisor.report({
      callerBot: f.opsSub,
      callerSessionId: child1.assigneeSessionId!,
      delegationId: child1Id,
      summary: '补齐来源后的结果'
    })
    await f.supervisor.report({
      callerBot: f.opsSub,
      callerSessionId: child2.assigneeSessionId!,
      delegationId: child2Id,
      summary: 'CLI 子任务完成'
    })
    const ambiguous = await f.viaDirect(f.opsLead, leadSession, {
      toBot: 'OpsSub',
      kind: 'handoff',
      subject: '改一下',
      body: '不清楚哪份'
    })
    expect(ambiguous.ok).toBe(false)
    expect(ambiguous.handoffAction).toBe('ambiguous_rework')

    // Lead accepts both children and reports parent -> parent settles EXACTLY ONCE!
    await f.supervisor.actOnDelegation({ callerBot: f.opsLead, delegationId: child1Id, action: 'accept' })
    await f.supervisor.actOnDelegation({ callerBot: f.opsLead, delegationId: child2Id, action: 'accept' })
    const chiefWakesBefore = f.woken.filter((w) => w.botId === f.chief.id).length
    await f.supervisor.report({
      callerBot: f.opsLead,
      callerSessionId: leadSession,
      delegationId: parent.delegationId,
      summary: '两份转活均已验收并汇总。'
    })
    // Turn end right after mid-turn report must NOT double-settle parent!
    await f.supervisor.onSubordinateTurnFinished({
      botId: f.opsLead.id,
      sessionId: leadSession,
      outcome: 'success',
      assistantText: '已汇报完毕。'
    })
    expect(f.woken.filter((w) => w.botId === f.chief.id)).toHaveLength(chiefWakesBefore + 1)
    await expect(
      f.supervisor.report({
        callerBot: f.opsLead,
        callerSessionId: leadSession,
        delegationId: parent.delegationId,
        summary: '两份转活均已验收并汇总。'
      })
    ).resolves.toMatchObject({ reportReceipt: { outcome: 'unchanged' } })

    // Depth limit exceeded (> PELAGO_MAX_DELEGATION_DEPTH = 4) -> rejected cleanly, no peer mail leak!
    const deepParent = f.store.createDelegation({
      issuerBotId: f.chief.id,
      assigneeBotId: f.opsLead.id,
      assigneeSessionId: '30000000-0000-4000-8000-000000000099',
      title: 'Depth 4 task',
      body: 'Already at max depth',
      depth: 4
    })
    f.store.updateDelegation(deepParent.delegationId, { status: 'in_progress' })
    await expect(
      f.viaDirect(f.opsLead, deepParent.assigneeSessionId!, {
        toBot: 'OpsSub',
        kind: 'handoff',
        subject: 'Depth 5 overflow',
        body: 'Must reject'
      })
    ).rejects.toThrow(/exceeds maximum/i)
  })
})
