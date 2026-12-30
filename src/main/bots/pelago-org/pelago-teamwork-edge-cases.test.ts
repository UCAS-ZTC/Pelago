// Whole-job edge-case, file, prompt-audit, and UI notice-matrix tests (Scenarios 7–12).
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { BotAgent } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { DELEGATION_DISPATCH_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import { pelagoWorkHeadingWord } from '../../../shared/ztc-bots/pelago-work-notice-words'
import { botRulesSections } from '../bot-preamble'
import { buildPelagoOrgRosterSection } from '../ztc-shared/pelago-org-preamble'
import { buildPelagoBatchInterimReviewPrompt } from './pelago-delegation-batch-interim-prompt'
import {
  buildPelagoBatchCompletePrompt,
  buildPelagoDirectivePrompt,
  buildPelagoEscalationPrompt,
  buildPelagoReworkPrompt,
  buildPelagoSuperiorWakePrompt,
  type PelagoSuperiorWakeKind
} from './pelago-delegation-prompts'
import { SUBMITTED_REVIEW_REMIND_MS } from './pelago-delegation-review-watchdog'
import { PELAGO_DELEGATION_SHARED_FILES_CLEANUP_MS } from './pelago-delegation-shared-files-cleanup'
import { parseDeliverableChecksLedger } from './pelago-deliverable-checks-ledger'
import {
  createWholeJobHarness,
  inspectWakeUiState,
  makeTeamBot
} from './pelago-teamwork-whole-job.test-fixture'

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.()
  }
})

describe('Scenario 7: fail_fast_cancel preserves accepted sibling and cleans all settled shared files after 7 days', () => {
  it('cancels active sibling, preserves already-accepted sibling, and sweeps accepted + failed + canceled shared files after 7 days', async () => {
    const chief = makeTeamBot('chief', '幕僚长', { role: 'chief', managerBotId: null })
    const lead = makeTeamBot('lead', '主管', { role: 'lead', managerBotId: 'chief' })
    const e1 = makeTeamBot('e1', '员工1', { role: 'member', managerBotId: 'lead' })
    const e2 = makeTeamBot('e2', '员工2', { role: 'member', managerBotId: 'lead' })
    const e3 = makeTeamBot('e3', '员工3', { role: 'member', managerBotId: 'lead' })
    const h = await createWholeJobHarness({ bots: [chief, lead, e1, e2, e3] })
    cleanups.push(() => h.dispose())

    const sharedSrc = join(h.botHome(lead), 'common-data.csv')
    await writeFile(sharedSrc, 'id,val\n1,42\n', 'utf8')

    const d1 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: lead.chatSessionId,
      toBot: e1.id,
      title: '已通过的一份',
      body: '做完1',
      batchId: 'ff-three',
      expectedCount: 3,
      notifyPolicy: 'fail_fast_cancel',
      sharedFiles: [sharedSrc]
    })
    const d2 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: lead.chatSessionId,
      toBot: e2.id,
      title: '将失败的一份',
      body: '做完2',
      batchId: 'ff-three',
      expectedCount: 3,
      notifyPolicy: 'fail_fast_cancel',
      sharedFiles: [sharedSrc]
    })
    const d3 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: lead.chatSessionId,
      toBot: e3.id,
      title: '将被取消的一份',
      body: '做完3',
      batchId: 'ff-three',
      expectedCount: 3,
      notifyPolicy: 'fail_fast_cancel',
      sharedFiles: [sharedSrc]
    })

    // d1 completes and is accepted before d2 crashes.
    const out1 = join(h.botHome(e1), 'part1.txt')
    await writeFile(out1, 'Part 1 result', 'utf8')
    await h.getSupervisor().report({
      callerBot: e1,
      delegationId: d1.delegationId,
      summary: '第1份完成',
      deliverablePaths: [out1]
    })
    await h.getSupervisor().actOnDelegation({
      callerBot: lead,
      delegationId: d1.delegationId,
      action: 'accept',
      note: '第1份通过'
    })

    // d2 fails -> d3 canceled + interrupted, d1 preserved as accepted!
    await h.getSupervisor().onSubordinateTurnFinished({
      botId: e2.id,
      sessionId: d2.assigneeSessionId!,
      outcome: 'error',
      assistantText: '上游接口 500 错误'
    })
    expect(h.getStore().getDelegation(d1.delegationId)?.status).toBe('accepted')
    expect(h.getStore().getDelegation(d2.delegationId)?.status).toBe('failed')
    expect(h.getStore().getDelegation(d3.delegationId)?.status).toBe('canceled')
    expect(h.canceledSessions).toContain(d3.assigneeSessionId)

    const abortedWake = h.woken.at(-1)!
    expect(abortedWake.prompt).toContain('[Pelago Batch Fail-Fast Aborted')
    expect(abortedWake.prompt).toContain('Already reviewed and accepted')
    expect(abortedWake.prompt).toContain('上游接口 500 错误')

    // Employee-created note inside received/<d2>/ must survive 7-day cleanup.
    const e2OwnNote = join(h.botHome(e2), 'received', d2.delegationId, 'e2-scratch.txt')
    await writeFile(e2OwnNote, 'keep my notes', 'utf8')

    // Before 7 days: all 3 staged shared files still exist.
    h.advanceMs(PELAGO_DELEGATION_SHARED_FILES_CLEANUP_MS - 1_000)
    expect(await h.getSupervisor().sweepExpiredSharedFiles()).toBe(0)

    // After 7 days: accepted (d1), failed (d2), AND canceled (d3) staged copies are ALL cleaned!
    h.advanceMs(2_000)
    expect(await h.getSupervisor().sweepExpiredSharedFiles()).toBe(3)
    await expect(lstat(d1.sharedFiles![0]!.path)).rejects.toThrow()
    await expect(lstat(d2.sharedFiles![0]!.path)).rejects.toThrow()
    await expect(lstat(d3.sharedFiles![0]!.path)).rejects.toThrow()
    expect(await readFile(e2OwnNote, 'utf8')).toBe('keep my notes')

    // Late rework on d2 after shared files were cleaned must NOT list deleted paths!
    await h.getSupervisor().actOnDelegation({
      callerBot: lead,
      delegationId: d2.delegationId,
      action: 'reject',
      feedback: '改天重跑'
    })
    expect(h.woken.at(-1)?.prompt).not.toContain(d2.sharedFiles![0]!.path)
  })
})

describe('Scenario 8: expected_count > dispatched count reminds issuer on turn end and never hangs forever', () => {
  it('reminds Lead once when turn ends with missing batch dispatches, does not spam, and watchdog unlocks abandoned incomplete batch', async () => {
    const h = await createWholeJobHarness()
    cleanups.push(() => h.dispose())
    const [chief, lead, emp1] = h.bots as [
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0]
    ]

    const dMgr = await h.getSupervisor().dispatch({
      issuerBot: chief,
      issuerSessionId: chief.chatSessionId,
      toBot: lead.id,
      title: '两份汇总',
      body: '派两份子任务。',
      timeoutMinutes: 60
    })
    // Lead declares expectedCount: 2, dispatches ONLY 1, then finishes its turn!
    const d1 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: dMgr.assigneeSessionId,
      toBot: emp1.id,
      title: '第1份',
      body: '执行1',
      batchId: 'forgot-last',
      expectedCount: 2,
      notifyPolicy: 'batch_all',
      timeoutMinutes: 10
    })

    const turn1 = await h.getSupervisor().onSubordinateTurnFinished({
      botId: lead.id,
      sessionId: dMgr.assigneeSessionId!,
      outcome: 'success',
      assistantText: '先派了第一份。'
    })
    expect(turn1?.status).toBe('in_progress')

    // Issuer must be woken ONCE telling them 1 of 2 dispatched (1 missing), NOT owner news!
    expect(h.woken).toHaveLength(1)
    const reminder = h.woken[0]!
    expect(reminder.botId).toBe(lead.id)
    expect(reminder.countsAsOwnerNews).toBe(false)
    expect(reminder.prompt).toContain('[Pelago Batch Incomplete')
    expect(reminder.prompt).toContain('forgot-last')
    expect(reminder.prompt).toContain('1')
    expect(reminder.prompt).toContain('2')
    const ui = inspectWakeUiState(reminder.prompt)
    expect(ui.kind).toBe('question')
    expect(ui.isSuperiorPrompt).toBe(true)

    // Ending another turn without dispatching does NOT spam an infinite loop!
    await h.getSupervisor().onSubordinateTurnFinished({
      botId: lead.id,
      sessionId: dMgr.assigneeSessionId!,
      outcome: 'success',
      assistantText: '暂时没补派。'
    })
    expect(h.woken).toHaveLength(1)

    // Emp1 finishes and Lead accepts d1 — still 1/2 dispatched.
    await h.getSupervisor().report({ callerBot: emp1, delegationId: d1.delegationId, summary: '第1份好了' })
    await h.getSupervisor().actOnDelegation({ callerBot: lead, delegationId: d1.delegationId, action: 'accept' })
    expect(h.getStore().hasSweepableDelegations(h.now())).toBe(true)

    // After restart + timeout elapsed with 0 active siblings, watchdog unlocks the batch so it NEVER hangs forever!
    h.reopen()
    h.advanceMs(15 * 60_000)
    await h.getSupervisor().sweepStalledDelegations()
    expect(h.getStore().getDelegation(d1.delegationId)?.batchNotifiedAt).not.toBeNull()
    const unlockWake = h.woken.at(-1)!
    expect(unlockWake.botId).toBe(lead.id)
    expect(unlockWake.prompt).toContain('[Pelago Batch Complete')
    expect(unlockWake.prompt).toMatch(/missing|never dispatched|not dispatched/i)

    // Top-level Chief forgetting 1 task in fail_fast_cancel is also reminded via onIssuerTurnFinished (NOT owner news).
    const c1 = await h.getSupervisor().dispatch({
      issuerBot: chief,
      issuerSessionId: chief.chatSessionId,
      toBot: emp1.id,
      title: 'Chief batch item 1',
      body: 'Do',
      batchId: 'chief-forgot',
      expectedCount: 2,
      notifyPolicy: 'fail_fast_cancel',
      timeoutMinutes: 10
    })
    const beforeChiefTurn = h.woken.length
    await h.getSupervisor().onIssuerTurnFinished({
      botId: chief.id,
      sessionId: chief.chatSessionId!,
      outcome: 'success'
    })
    expect(h.woken.length).toBe(beforeChiefTurn + 1)
    expect(h.woken.at(-1)?.botId).toBe(chief.id)
    expect(h.woken.at(-1)?.countsAsOwnerNews).toBe(false)
    expect(h.woken.at(-1)?.prompt).toContain('[Pelago Batch Incomplete')
    expect(h.woken.at(-1)?.prompt).toContain(c1.batchId!)
  })
})

describe('Scenario 9: auto-captured report in batch replaced formally vs rejected after acceptance', () => {
  it('keeps mid-batch formal replacement inside Batch Interim Review (no owner news leak) and rejects post-accept reports without side effects', async () => {
    const h = await createWholeJobHarness()
    cleanups.push(() => h.dispose())
    const [chief, , emp1, emp2] = h.bots as [
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0]
    ]

    // Chief dispatches 2-task batch_all.
    const d1 = await h.getSupervisor().dispatch({
      issuerBot: chief,
      issuerSessionId: chief.chatSessionId,
      toBot: emp1.id,
      title: '自动抓取后补交',
      body: '完成任务1',
      batchId: 'auto-in-batch',
      expectedCount: 2,
      notifyPolicy: 'batch_all'
    })
    await h.getSupervisor().dispatch({
      issuerBot: chief,
      issuerSessionId: chief.chatSessionId,
      toBot: emp2.id,
      title: '慢任务2',
      body: '完成任务2',
      batchId: 'auto-in-batch',
      expectedCount: 2,
      notifyPolicy: 'batch_all'
    })

    // Emp1 ends turn without formal report -> auto-captured -> Interim Review (NOT owner news).
    await h.getSupervisor().onSubordinateTurnFinished({
      botId: emp1.id,
      sessionId: d1.assigneeSessionId!,
      outcome: 'success',
      assistantText: '草稿还没整理完。'
    })
    expect(h.woken).toHaveLength(1)
    expect(h.woken[0]?.countsAsOwnerNews).toBe(false)

    // Emp1 then sends formal report while Emp2 is STILL running!
    // Must stay inside Batch Interim Review (NOT owner news!), warn batch incomplete, and carry formal summary.
    const file1 = join(h.botHome(emp1), 'final-v1.txt')
    await writeFile(file1, 'Final formal content', 'utf8')
    await h.getSupervisor().report({
      callerBot: emp1,
      callerSessionId: d1.assigneeSessionId!,
      delegationId: d1.delegationId,
      summary: '正式汇报替换自动抓取内容。',
      deliverablePaths: [file1],
      checks: ['已核对最终稿']
    })
    expect(h.woken).toHaveLength(2)
    const wake2 = h.woken[1]!
    expect(wake2.botId).toBe(chief.id)
    expect(wake2.countsAsOwnerNews).toBe(false)
    expect(wake2.prompt).toContain('[Pelago Batch Interim Review')
    expect(wake2.prompt).toContain('正式汇报替换自动抓取内容')
    expect(wake2.prompt).toContain('final-v1.txt')

    // Case B: Superior ALREADY accepted an auto-captured report with long text persisted on disk.
    const d3 = await h.getSupervisor().dispatch({
      issuerBot: chief,
      issuerSessionId: chief.chatSessionId,
      toBot: emp1.id,
      title: '已通过的自动抓取',
      body: '做完'
    })
    const longAuto = `ACCEPTED_AUTO_${'A'.repeat(3_000)}`
    await h.getSupervisor().onSubordinateTurnFinished({
      botId: emp1.id,
      sessionId: d3.assigneeSessionId!,
      outcome: 'success',
      assistantText: longAuto
    })
    const fullReportPath = JSON.parse(
      h.getStore().getDelegation(d3.delegationId)?.resultJson ?? '{}'
    ).fullReportPath as string
    expect(fullReportPath).toBeTruthy()
    const beforeAcceptDisk = await readFile(fullReportPath, 'utf8')

    await h.getSupervisor().actOnDelegation({
      callerBot: chief,
      delegationId: d3.delegationId,
      action: 'accept'
    })
    const prCallsBefore = h.trackedPrCalls.length

    // Late formal report MUST fail without overwriting fullReportPath on disk or mutating PR tracker!
    await expect(
      h.getSupervisor().report({
        callerBot: emp1,
        callerSessionId: d3.assigneeSessionId!,
        delegationId: d3.delegationId,
        summary: `LATE_OVERWRITE_${'B'.repeat(3_000)}`
      })
    ).rejects.toThrow(/cannot accept a new report/i)
    expect(await readFile(fullReportPath, 'utf8')).toBe(beforeAcceptDisk)
    expect(h.trackedPrCalls).toHaveLength(prCallsBefore)
  })
})

describe('Scenario 10: file mutations, duplicate names, long Chinese/spaced paths, 5 shared files, and post-dispatch edits', () => {
  it('handles modified/deleted/renamed deliverables, duplicate filenames, long Chinese/spaced paths, 5 shared files with collisions, and post-dispatch source edits', async () => {
    const h = await createWholeJobHarness()
    cleanups.push(() => h.dispose())
    const [chief, lead, emp1, emp2] = h.bots as [
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0]
    ]

    // 1. 5 shared files with duplicate basenames + Chinese + spaces + long filename!
    const chiefHome = h.botHome(chief)
    const dirs = ['目录 甲 01', '目录 乙 02', '目录 丙 03', '目录 丁 04', '目录 戊 05']
    const sharedInputs: string[] = []
    for (let i = 0; i < 5; i += 1) {
      const sub = join(chiefHome, dirs[i]!, '二级 资料 文件夹', '三级 归档 目录')
      await mkdir(sub, { recursive: true })
      const fname = i < 3 ? '月度 经营 底稿.txt' : `${'超长中文文件名测试'.repeat(6)} 汇总表.txt`
      const p = join(sub, fname)
      await writeFile(p, `snapshot-v1-file-${i}`, 'utf8')
      sharedInputs.push(p)
    }

    const dMgr = await h.getSupervisor().dispatch({
      issuerBot: chief,
      issuerSessionId: chief.chatSessionId,
      toBot: lead.id,
      title: '多文件边界测试',
      body: '读取 5 份底稿。',
      sharedFiles: sharedInputs
    })
    expect(dMgr.sharedFiles).toHaveLength(5)
    expect(new Set(dMgr.sharedFiles!.map((f) => f.name)).size).toBe(5)
    // Prompt MUST explicitly state shared files are a dispatch-time snapshot!
    const directivePrompt = h.started[0]!.prompt
    expect(directivePrompt).toMatch(/snapshot at dispatch time|later edits.*will not appear/i)

    // Issuer edits source file AFTER dispatch -> employee still has dispatch-time snapshot!
    await writeFile(sharedInputs[0]!, 'MODIFIED_AFTER_DISPATCH_BY_CHIEF', 'utf8')
    expect(await readFile(dMgr.sharedFiles![0]!.path, 'utf8')).toBe('snapshot-v1-file-0')

    // 2. Two deliverables with identical basename in different dirs, with Chinese + spaces + long nested path!
    const dirA = join(h.botHome(emp1), '部门 甲 交付', '2026年第四季度 最终版 汇报材料')
    const dirB = join(h.botHome(emp2), '部门 乙 交付', '2026年第四季度 最终版 汇报材料')
    await mkdir(dirA, { recursive: true })
    await mkdir(dirB, { recursive: true })
    const delivA = join(dirA, '季度 汇报.txt')
    const delivB = join(dirB, '季度 汇报.txt')
    await writeFile(delivA, 'Alpha deliverable v1', 'utf8')
    await writeFile(delivB, 'Beta deliverable v1', 'utf8')

    const c1 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: dMgr.assigneeSessionId,
      toBot: emp1.id,
      title: '甲交付',
      body: '产出 季度 汇报.txt'
    })
    const c2 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: dMgr.assigneeSessionId,
      toBot: emp2.id,
      title: '乙交付',
      body: '产出 季度 汇报.txt'
    })
    await h.getSupervisor().report({
      callerBot: emp1,
      delegationId: c1.delegationId,
      summary: '甲完成',
      deliverablePaths: [delivA],
      checks: ['核对甲文件']
    })
    await h.getSupervisor().report({
      callerBot: emp2,
      delegationId: c2.delegationId,
      summary: '乙完成',
      deliverablePaths: [delivB],
      checks: ['核对乙文件']
    })
    await h.getSupervisor().actOnDelegation({ callerBot: lead, delegationId: c1.delegationId, action: 'accept', note: '甲通过' })
    await h.getSupervisor().actOnDelegation({ callerBot: lead, delegationId: c2.delegationId, action: 'accept', note: '乙通过' })

    // Report parent with BOTH same-named deliverables -> Chief must see BOTH disambiguated!
    await h.getSupervisor().report({
      callerBot: lead,
      callerSessionId: dMgr.assigneeSessionId!,
      delegationId: dMgr.delegationId,
      summary: '双同名交付',
      deliverablePaths: [delivA, delivB]
    })
    const chiefWake = h.woken.at(-1)!
    expect(chiefWake.prompt).toContain('部门 甲 交付')
    expect(chiefWake.prompt).toContain('部门 乙 交付')
    const ledger = parseDeliverableChecksLedger(h.getStore().getDelegation(dMgr.delegationId)?.resultJson)
    expect(ledger?.fileFacts).toHaveLength(2)

    // 3. Deliverable modified / deleted / renamed AFTER report -> Review Reminder MUST catch live drift!
    await writeFile(delivA, 'Alpha deliverable TAMPERED AFTER REPORT', 'utf8')
    const renamedB = join(dirB, '季度 汇报-改名.txt')
    await rename(delivB, renamedB)

    h.advanceMs(SUBMITTED_REVIEW_REMIND_MS + 5_000)
    await h.getSupervisor().sweepStalledDelegations()
    const reminder = h.woken.at(-1)!
    expect(reminder.prompt).toContain('[Pelago Review Reminder')
    expect(reminder.prompt).toContain('WARNING: FILE CHANGED AFTER ACCEPTANCE/CHECK')
    expect(reminder.prompt).toContain('WARNING: FILE UNREADABLE NOW')

    // Also verify deleted file on fresh report is explicitly reported as file not found.
    await rm(renamedB)
    const cDel = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: dMgr.assigneeSessionId,
      toBot: emp1.id,
      title: '删除文件检查',
      body: '测试'
    })
    await h.getSupervisor().report({
      callerBot: emp1,
      delegationId: cDel.delegationId,
      summary: '完成',
      deliverablePaths: [delivA]
    })
    await rm(delivA)
    h.advanceMs(SUBMITTED_REVIEW_REMIND_MS + 5_000)
    await h.getSupervisor().sweepStalledDelegations()
    expect(h.woken.at(-1)?.prompt).toContain('WARNING: FILE UNREADABLE NOW')
  })
})

describe('Scenario 11 & 12: full wake prompt audit (3 engines) and UI notice / owner-news matrix', () => {
  const sampleDelegation = (over: Partial<PelagoDelegationRecord> = {}): PelagoDelegationRecord => ({
    delegationId: 'D-audit001',
    batchId: 'b-audit',
    expectedCount: 2,
    parentDelegationId: null,
    issuerBotId: 'lead',
    issuerSessionId: 'sess-lead',
    assigneeBotId: 'emp1',
    assigneeSessionId: 'sess-emp1',
    title: '月度经营简报',
    body: '请根据底稿整理一页简报。',
    acceptanceCriteria: '页数不超过一页; 结论清晰',
    notifyPolicy: 'batch_all',
    grantScopes: [],
    status: 'submitted',
    autoCaptured: false,
    depth: 1,
    revisionCount: 0,
    maxRevisions: 3,
    timeoutMs: 1_800_000,
    stallNotifiedAt: null,
    summary: '已完成月度经营简报。',
    resultJson: null,
    lastError: null,
    feedback: null,
    lastActivityAt: 1_000,
    createdAt: 1_000,
    updatedAt: 1_000,
    settledAt: 1_000,
    ...over
  })

  it('audits all wake prompt builders across all 3 engines for contradictions, duplication, and concise length', async () => {
    const chief = makeTeamBot('chief', '幕僚长', { role: 'chief', title: 'Chief', managerBotId: null })
    const lead = makeTeamBot('lead', '主管', { role: 'lead', title: 'Lead', managerBotId: 'chief' })
    const emp1 = makeTeamBot('emp1', '员工甲', { role: 'member', title: 'Analyst', managerBotId: 'lead' })
    const botsById = new Map([
      ['emp1', '员工甲'],
      ['emp2', '员工乙']
    ])

    // 1. Failed wake must NOT tell superior to `accept` a failed task (impossible!).
    for (const native of [true, false]) {
      const failedPrompt = buildPelagoSuperiorWakePrompt(
        sampleDelegation({ status: 'failed', lastError: 'HTTP 502' }),
        '员工甲',
        'failed',
        'HTTP 502',
        { useNativeCollabTools: native, hasSuperior: true }
      )
      expect(failedPrompt).not.toMatch(/action: "accept"|bot delegation accept/i)
      expect(failedPrompt).toMatch(/reject|cancel/i)
    }

    // 2. Interim review prompt does NOT duplicate "do not deliver to owner" and addresses mid-level managers properly.
    const chiefInterim = buildPelagoBatchInterimReviewPrompt({
      batchId: 'b-audit',
      pendingItems: [sampleDelegation()],
      allSiblings: [
        sampleDelegation(),
        sampleDelegation({ delegationId: 'D-audit002', assigneeBotId: 'emp2', status: 'in_progress' })
      ],
      expectedCount: 2,
      botsById,
      useNativeCollabTools: true,
      hasSuperior: false
    })
    expect(chiefInterim.match(/owner/gi)?.length ?? 0).toBeLessThanOrEqual(2)
    expect(chiefInterim).not.toContain('Do not deliver to the owner yet')
    expect(chiefInterim).toContain('note')

    const leadInterim = buildPelagoBatchInterimReviewPrompt({
      batchId: 'b-audit',
      pendingItems: [sampleDelegation()],
      allSiblings: [
        sampleDelegation(),
        sampleDelegation({ delegationId: 'D-audit002', assigneeBotId: 'emp2', status: 'in_progress' })
      ],
      expectedCount: 2,
      botsById,
      useNativeCollabTools: false,
      hasSuperior: true
    })
    expect(leadInterim).not.toContain('owner')
    expect(leadInterim).toContain('--note')

    // 3. Batch Complete for mid-level manager tells it to report upward, not upsert a Home briefing card.
    const leadComplete = buildPelagoBatchCompletePrompt(
      'b-audit',
      [
        sampleDelegation({ status: 'accepted' }),
        sampleDelegation({ delegationId: 'D-audit002', assigneeBotId: 'emp2', status: 'submitted' })
      ],
      botsById,
      { useNativeCollabTools: true, hasSuperior: true }
    )
    expect(leadComplete).toContain('delegation_report')
    expect(leadComplete).not.toContain('dashboard_card_upsert')

    // 4. All 3 engines (pelago-direct, antigravity, codex) stay consistent with no legacy Orca/Model Fabric terms.
    const engines: readonly BotAgent[] = ['pelago-direct', 'antigravity', 'codex']
    for (const agent of engines) {
      const rules = botRulesSections(agent, false, 'lead').rules
      expect(rules).not.toMatch(/Model Fabric|Magpie/i)
      const roster = await buildPelagoOrgRosterSection({
        selfBotId: lead.id,
        sessionAgent: agent,
        allBots: [chief, lead, emp1],
        departments: [],
        policy: 'balanced',
        fs: { readText: async () => null },
        botsRoot: '/tmp/bots'
      })
      expect(roster).toBeTruthy()
      expect(roster).toContain(agent === 'pelago-direct' ? 'delegation_dispatch' : 'bot dispatch')
      expect(roster).toContain(agent === 'pelago-direct' ? 'shared_files' : '--files')
    }
  })

  it('verifies UI display kind, sender name, heading word, owner-news flag, and clean sidebar preview for every wake variant', () => {
    const chief = makeTeamBot('chief', '幕僚长', { role: 'chief', title: 'Chief', managerBotId: null })
    const botsById = new Map([
      ['emp1', '员工甲'],
      ['emp2', '员工乙']
    ])
    const sayEn = (_k: string, fb: string) => fb

    const directiveOwner = inspectWakeUiState(
      buildPelagoDirectivePrompt(sampleDelegation({ routing: { taskKind: 'delegation_general', requestedTier: 'frontier', agent: 'codex', routingSource: 'main-agent' } }), null),
      DELEGATION_DISPATCH_SOURCE
    )
    expect(directiveOwner).toMatchObject({ kind: 'assigned', senders: [], countsAsOwnerNews: true })
    expect(directiveOwner.promptWords).toBe('月度经营简报')

    const directiveBot = inspectWakeUiState(
      buildPelagoDirectivePrompt(sampleDelegation(), chief),
      DELEGATION_DISPATCH_SOURCE
    )
    expect(directiveBot).toMatchObject({ kind: 'assigned', senders: ['幕僚长'], countsAsOwnerNews: false })

    const reworkBot = inspectWakeUiState(
      buildPelagoReworkPrompt('D-audit001', 1, 3, '请修改第二页', chief)
    )
    expect(reworkBot).toMatchObject({ kind: 'redo', senders: ['幕僚长'], countsAsOwnerNews: false })

    const wakeKinds: readonly [PelagoSuperiorWakeKind, string][] = [
      ['reported', 'result'],
      ['corrected_report', 'result'],
      ['auto_captured', 'result'],
      ['late_recovery', 'result'],
      ['failed', 'unfinished'],
      ['stalled', 'unfinished'],
      ['escalated', 'question'],
      ['review_reminder', 'question'],
      ['review_escalated', 'question']
    ]
    for (const [kind, expectedUiKind] of wakeKinds) {
      const top = inspectWakeUiState(
        buildPelagoSuperiorWakePrompt(sampleDelegation(), '员工甲', kind, '内容', { hasSuperior: false })
      )
      const mid = inspectWakeUiState(
        buildPelagoSuperiorWakePrompt(sampleDelegation(), '员工甲', kind, '内容', { hasSuperior: true })
      )
      expect(top.kind, `top ${kind}`).toBe(expectedUiKind)
      expect(top.senders, `top ${kind}`).toEqual(['员工甲'])
      expect(top.countsAsOwnerNews, `top ${kind}`).toBe(true)
      expect(pelagoWorkHeadingWord(`work-${top.kind!}`, sayEn)).toBeTruthy()

      expect(mid.kind, `mid ${kind}`).toBe(expectedUiKind)
      expect(mid.senders, `mid ${kind}`).toEqual(['员工甲'])
      expect(mid.countsAsOwnerNews, `mid ${kind}`).toBe(false)
      expect(mid.reportLine, `mid ${kind}`).toBeNull()
    }

    const batchInterim = inspectWakeUiState(
      buildPelagoBatchInterimReviewPrompt({
        batchId: 'b-audit',
        pendingItems: [sampleDelegation()],
        allSiblings: [
          sampleDelegation(),
          sampleDelegation({ delegationId: 'D-audit002', assigneeBotId: 'emp2', status: 'in_progress' })
        ],
        expectedCount: 2,
        botsById,
        hasSuperior: false
      })
    )
    expect(batchInterim).toMatchObject({ kind: 'result', senders: ['员工甲'], countsAsOwnerNews: false })
    expect(batchInterim.promptWords).not.toContain('do NOT deliver')
    expect(batchInterim.promptWords).not.toContain('D-audit001')

    const batchCompleteMid = inspectWakeUiState(
      buildPelagoBatchCompletePrompt(
        'b-audit',
        [
          sampleDelegation({ status: 'accepted' }),
          sampleDelegation({ delegationId: 'D-audit002', assigneeBotId: 'emp2', status: 'submitted' })
        ],
        botsById,
        { hasSuperior: true }
      )
    )
    expect(batchCompleteMid).toMatchObject({
      kind: 'result',
      senders: ['员工甲', '员工乙'],
      countsAsOwnerNews: false
    })
    expect(batchCompleteMid.promptWords).not.toContain('D-audit001')

    const batchAbortedTop = inspectWakeUiState(
      buildPelagoBatchCompletePrompt(
        'b-audit',
        [
          sampleDelegation({ status: 'failed', notifyPolicy: 'fail_fast_cancel', lastError: 'Boom' }),
          sampleDelegation({ delegationId: 'D-audit002', assigneeBotId: 'emp2', status: 'canceled', notifyPolicy: 'fail_fast_cancel' })
        ],
        botsById,
        { hasSuperior: false }
      )
    )
    expect(batchAbortedTop).toMatchObject({
      kind: 'unfinished',
      senders: ['员工甲', '员工乙'],
      countsAsOwnerNews: true
    })

    const escTop = inspectWakeUiState(buildPelagoEscalationPrompt('主管', 'blocker', '受阻', 'D-audit001', { hasSuperior: false }))
    const escMid = inspectWakeUiState(buildPelagoEscalationPrompt('员工甲', 'warn', '预警', 'D-audit001', { hasSuperior: true }))
    expect(escTop).toMatchObject({ kind: 'question', senders: ['主管'], countsAsOwnerNews: true })
    expect(escMid).toMatchObject({ kind: 'question', senders: ['员工甲'], countsAsOwnerNews: false })
  })
})
