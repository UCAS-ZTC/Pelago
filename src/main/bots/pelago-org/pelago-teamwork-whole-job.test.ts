// Whole-job end-to-end fault-finding tests (Scenarios 1–3) using real SQLite, supervisor, and files.
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildDocxFromMarkdown } from '../../pelago-office-files/pelago-docx-writer'
import { buildXlsxFromSheets } from '../../pelago-office-files/pelago-xlsx-writer'
import { SUBMITTED_REVIEW_REMIND_MS } from './pelago-delegation-review-watchdog'
import { parseDeliverableChecksLedger } from './pelago-deliverable-checks-ledger'
import {
  createWholeJobHarness,
  HOST_OP_ID_RE
} from './pelago-teamwork-whole-job.test-fixture'

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.()
  }
})

describe('Scenario 1: normal 4-tier whole job with shared files, interim review, check rollup, and single owner news', () => {
  it('reviews each deliverable once, skips re-checking accepted items on Batch Complete, rolls checks to Chief, and creates only 1 owner-news wake', async () => {
    const h = await createWholeJobHarness()
    cleanups.push(() => h.dispose())
    const [chief, lead, emp1, emp2] = h.bots as [
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0]
    ]

    // Chief prepares a shared source brief and dispatches parent task to Lead.
    const sharedDraft = join(h.botHome(chief), 'q4-source-facts.csv')
    await writeFile(sharedDraft, 'region,revenue\nNorth,1200\nSouth,1800\n', 'utf8')

    const dMgr = await h.getSupervisor().dispatch({
      issuerBot: chief,
      issuerSessionId: chief.chatSessionId,
      toBot: lead.id,
      title: 'Q4 经营双交付',
      body: '基于底稿完成 Word 简报和 Excel 明细，汇总后汇报。',
      acceptanceCriteria: '表格无公式错误; 文档页数合理; 结论贴合老板年度策略',
      sharedFiles: [sharedDraft]
    })
    expect(dMgr.sharedFiles).toHaveLength(1)

    // Lead re-shares the staged file into a 2-part batch_all for Emp1 and Emp2.
    const leadSharedPath = dMgr.sharedFiles![0]!.path
    const d1 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: dMgr.assigneeSessionId,
      toBot: emp1.id,
      title: '制作收入明细表',
      body: '按底稿生成 Q4 明细表。',
      acceptanceCriteria: '表格无公式错误',
      batchId: 'q4-pack',
      expectedCount: 2,
      notifyPolicy: 'batch_all',
      sharedFiles: [leadSharedPath]
    })
    const d2 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: dMgr.assigneeSessionId,
      toBot: emp2.id,
      title: '撰写一页简报',
      body: '按底稿撰写一页经营简报。',
      acceptanceCriteria: '文档页数合理',
      batchId: 'q4-pack',
      expectedCount: 2,
      notifyPolicy: 'batch_all',
      sharedFiles: [leadSharedPath]
    })

    // Lead ends its dispatch turn -> parent must remain in_progress (no premature report).
    const leadDispatchTurnEnd = await h.getSupervisor().onSubordinateTurnFinished({
      botId: lead.id,
      sessionId: dMgr.assigneeSessionId!,
      outcome: 'success',
      assistantText: '已派给员工甲和员工乙。'
    })
    expect(leadDispatchTurnEnd?.status).toBe('in_progress')

    // Emp1 produces real .xlsx and reports first -> immediate Batch Interim Review to Lead.
    const xlsxPath = join(h.botHome(emp1), 'q4-revenue.xlsx')
    await writeFile(
      xlsxPath,
      buildXlsxFromSheets([
        {
          name: 'Revenue',
          rows: [
            ['Region', 'Amount'],
            ['North', 1200],
            ['South', 1800],
            ['Total', '=SUM(B2:B3)']
          ]
        }
      ]).bytes
    )
    h.advanceMs(5_000)
    await h.getSupervisor().report({
      callerBot: emp1,
      callerSessionId: d1.assigneeSessionId!,
      delegationId: d1.delegationId,
      summary: 'Q4 收入明细表已生成，合计 3000。',
      deliverablePaths: [xlsxPath],
      checks: ['核对 North+South 合计=3000，无公式错误']
    })

    expect(h.woken).toHaveLength(1)
    const wake1 = h.woken[0]!
    expect(wake1.botId).toBe(lead.id)
    expect(wake1.countsAsOwnerNews).toBe(false)
    expect(wake1.prompt).toContain('[Pelago Batch Interim Review')
    expect(wake1.prompt).toContain('q4-revenue.xlsx')
    expect(wake1.prompt).toContain('核对 North+South 合计=3000')
    // Mid-level manager interim prompt must talk about reporting upward, not delivering to owner.
    expect(wake1.prompt).not.toContain('deliver a final answer to the owner')
    expect(wake1.prompt).toMatch(/report.*upward|Batch Complete/i)

    // Lead immediately accepts Emp1's deliverable with a note.
    h.advanceMs(2_000)
    await h.getSupervisor().actOnDelegation({
      callerBot: lead,
      delegationId: d1.delegationId,
      action: 'accept',
      note: '已复核收入表数值与底稿一致'
    })

    // Emp2 produces real .docx and reports second -> Batch Complete wakes Lead.
    const docxPath = join(h.botHome(emp2), 'q4-brief.docx')
    await writeFile(
      docxPath,
      buildDocxFromMarkdown('# Q4 经营简报\n\nNorth 1200，South 1800，总收入 3000。').bytes
    )
    h.advanceMs(5_000)
    await h.getSupervisor().report({
      callerBot: emp2,
      callerSessionId: d2.assigneeSessionId!,
      delegationId: d2.delegationId,
      summary: '一页经营简报已完成。',
      deliverablePaths: [docxPath],
      checks: ['已检查排版为一页且数字与底稿一致']
    })

    expect(h.woken).toHaveLength(2)
    const wake2 = h.woken[1]!
    expect(wake2.botId).toBe(lead.id)
    expect(wake2.countsAsOwnerNews).toBe(false)
    expect(wake2.messageId).toMatch(HOST_OP_ID_RE)
    expect(wake2.prompt).toContain('[Pelago Batch Complete · Internal')
    // Already-accepted d1 must NOT print a contradictory "Not checked by anybody yet" review block!
    const d1Section = wake2.prompt.slice(
      wake2.prompt.indexOf(d1.delegationId),
      wake2.prompt.indexOf(d2.delegationId)
    )
    expect(d1Section).toContain('Already reviewed and accepted')
    expect(d1Section).not.toContain('Not checked by anybody yet')
    expect(d1Section).not.toContain('Q4 收入明细表已生成')
    // Unreviewed d2 IS shown with its check record and requested for review once.
    const d2Section = wake2.prompt.slice(wake2.prompt.indexOf(d2.delegationId))
    expect(d2Section).toContain('一页经营简报已完成')
    expect(d2Section).toContain('q4-brief.docx')
    expect(d2Section).toContain(`Review the reported deliverable above (${d2.delegationId})`)
    // Mid-level Lead footer tells it to report upward, NOT publish a Home executive briefing card!
    expect(d2Section).toContain('delegation_report')
    expect(d2Section).not.toContain('dashboard_card_upsert')

    // Lead accepts d2 and reports parent task up to Chief.
    h.advanceMs(2_000)
    await h.getSupervisor().actOnDelegation({
      callerBot: lead,
      delegationId: d2.delegationId,
      action: 'accept',
      note: '已复核简报页数与核心数字'
    })
    h.advanceMs(2_000)
    await h.getSupervisor().report({
      callerBot: lead,
      callerSessionId: dMgr.assigneeSessionId!,
      delegationId: dMgr.delegationId,
      summary: 'Q4 双交付已完成并通过业务部复核。',
      deliverablePaths: [xlsxPath, docxPath]
    })

    // Chief wakes with rolled-up check records AND unchecked criteria ("结论贴合老板年度策略").
    expect(h.woken).toHaveLength(3)
    const wake3 = h.woken[2]!
    expect(wake3.botId).toBe(chief.id)
    expect(wake3.countsAsOwnerNews).toBe(true)
    expect(wake3.prompt).toContain('[Pelago Delegation REPORTED')
    expect(wake3.prompt).not.toContain('Internal')
    expect(wake3.prompt).toContain('q4-revenue.xlsx')
    expect(wake3.prompt).toContain('q4-brief.docx')
    expect(wake3.prompt).toContain('Accepted by 业务主管')
    expect(wake3.prompt).toContain('已复核收入表数值与底稿一致')
    expect(wake3.prompt).toContain('已复核简报页数与核心数字')
    expect(wake3.prompt).toContain('Still to be judged by you')
    expect(wake3.prompt).not.toContain('Not checked by anybody yet:')
    expect(wake3.prompt).toContain('结论贴合老板年度策略')

    // Chief accepts parent task.
    await h.getSupervisor().actOnDelegation({
      callerBot: chief,
      delegationId: dMgr.delegationId,
      action: 'accept',
      note: '符合年度策略，可交付老板'
    })

    // Count invariants: 3 dispatch starts (lead, emp1, emp2), 3 wakes (interim, batch complete, chief report),
    // and ONLY 1 wake counts as owner news (Chief's final report wake)!
    expect(h.started).toHaveLength(3)
    expect(h.started.every((s) => s.countsAsOwnerNews === false)).toBe(true)
    expect(h.woken).toHaveLength(3)
    expect(h.woken.filter((w) => w.countsAsOwnerNews)).toHaveLength(1)
  })
})

describe('Scenario 2: rework twice, hash invalidates old checks, and maxRevisions escalates upward', () => {
  it('invalidates old checks when reworked file hash changes and escalates to Chief (never self-waking Lead) on maxRevisions', async () => {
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
      title: '核对预算稿',
      body: '让员工甲产出预算文档。'
    })
    const d1 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: dMgr.assigneeSessionId,
      toBot: emp1.id,
      title: '预算表初稿',
      body: '写 budget.txt。',
      acceptanceCriteria: '金额准确; 格式清晰',
      maxRevisions: 2
    })

    const budgetPath = join(h.botHome(emp1), 'budget.txt')
    await writeFile(budgetPath, 'Budget v1: total=100\n', 'utf8')
    await h.getSupervisor().report({
      callerBot: emp1,
      callerSessionId: d1.assigneeSessionId!,
      delegationId: d1.delegationId,
      summary: 'v1 稿件',
      deliverablePaths: [budgetPath],
      checks: ['v1 金额准确已检查']
    })
    const v1Hash = parseDeliverableChecksLedger(
      h.getStore().getDelegation(d1.delegationId)?.resultJson
    )?.fileFacts[0]?.sha256
    expect(v1Hash).toBeTruthy()

    // Reject #1 (rev 1/2): emp1 edits file (hash changes) and submits WITHOUT re-checking.
    h.advanceMs(2_000)
    await h.getSupervisor().actOnDelegation({
      callerBot: lead,
      delegationId: d1.delegationId,
      action: 'reject',
      feedback: '金额有误，请重算'
    })
    await writeFile(budgetPath, 'Budget v2: total=250\n', 'utf8')
    h.advanceMs(2_000)
    await h.getSupervisor().report({
      callerBot: emp1,
      callerSessionId: d1.assigneeSessionId!,
      delegationId: d1.delegationId,
      summary: 'v2 稿件',
      deliverablePaths: [budgetPath]
    })
    const v2Hash = parseDeliverableChecksLedger(
      h.getStore().getDelegation(d1.delegationId)?.resultJson
    )?.fileFacts[0]?.sha256
    expect(v2Hash).toBeTruthy()
    expect(v2Hash).not.toBe(v1Hash)
    const wakeV2 = h.woken.at(-1)!
    expect(wakeV2.prompt).not.toContain('v1 金额准确已检查')
    expect(wakeV2.prompt).toContain('金额准确')

    // Reject #2 (rev 2/2): emp1 edits file again to v3.
    h.advanceMs(2_000)
    await h.getSupervisor().actOnDelegation({
      callerBot: lead,
      delegationId: d1.delegationId,
      action: 'reject',
      feedback: '格式仍不对'
    })
    await writeFile(budgetPath, 'Budget v3: total=250 (still wrong)\n', 'utf8')
    h.advanceMs(2_000)
    await h.getSupervisor().report({
      callerBot: emp1,
      callerSessionId: d1.assigneeSessionId!,
      delegationId: d1.delegationId,
      summary: 'v3 稿件',
      deliverablePaths: [budgetPath]
    })

    // Reject #3 exceeds maxRevisions (2) -> must escalate UPWARD to Chief, NOT self-wake Lead!
    const wakesBeforeMax = h.woken.length
    h.advanceMs(2_000)
    const escalated = await h.getSupervisor().actOnDelegation({
      callerBot: lead,
      delegationId: d1.delegationId,
      action: 'reject',
      feedback: '三次仍不达标'
    })
    expect(escalated.status).toBe('escalated')
    const newWakes = h.woken.slice(wakesBeforeMax)
    expect(newWakes).toHaveLength(1)
    expect(newWakes[0]?.botId).toBe(chief.id)
    expect(newWakes[0]?.prompt).toMatch(/exceeded maximum rework revisions/i)
    expect(newWakes[0]?.prompt).toContain('三次仍不达标')
    expect(h.withdrawnDelegations).toContain(d1.delegationId)
  })

  it('does not leak pre-rework accepted child checks across parent revision epoch via sameIssuerAccepted', async () => {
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
      title: '年度方案',
      body: '交付 plan.txt。'
    })
    const planPath = join(h.botHome(emp1), 'plan.txt')
    await writeFile(planPath, 'plan v1\n', 'utf8')

    // Rev 0: emp1 delivers v1 with checks, Lead accepts v1, Lead reports to Chief.
    const c1 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: dMgr.assigneeSessionId,
      toBot: emp1.id,
      title: '初版方案',
      body: '写 plan.txt'
    })
    await h.getSupervisor().report({
      callerBot: emp1,
      delegationId: c1.delegationId,
      summary: 'v1',
      deliverablePaths: [planPath],
      checks: ['v1 旧检查项']
    })
    h.advanceMs(1_000)
    await h.getSupervisor().actOnDelegation({
      callerBot: lead,
      delegationId: c1.delegationId,
      action: 'accept',
      note: 'v1 接受'
    })
    h.advanceMs(1_000)
    await h.getSupervisor().report({
      callerBot: lead,
      callerSessionId: dMgr.assigneeSessionId!,
      delegationId: dMgr.delegationId,
      summary: '提交 v1',
      deliverablePaths: [planPath]
    })

    // Chief rejects parent -> Lead starts fresh child c2 on v2 (without checks) and accepts v2.
    h.advanceMs(5_000)
    await h.getSupervisor().actOnDelegation({
      callerBot: chief,
      delegationId: dMgr.delegationId,
      action: 'reject',
      feedback: '改用 v2 内容'
    })
    await writeFile(planPath, 'plan v2 updated\n', 'utf8')
    h.advanceMs(2_000)
    const c2 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: dMgr.assigneeSessionId,
      toBot: emp1.id,
      title: '二版方案',
      body: '更新 plan.txt'
    })
    await h.getSupervisor().report({
      callerBot: emp1,
      delegationId: c2.delegationId,
      summary: 'v2',
      deliverablePaths: [planPath]
    })
    h.advanceMs(1_000)
    await h.getSupervisor().actOnDelegation({
      callerBot: lead,
      delegationId: c2.delegationId,
      action: 'accept',
      note: 'v2 已复核通过'
    })
    h.advanceMs(1_000)
    await h.getSupervisor().report({
      callerBot: lead,
      callerSessionId: dMgr.assigneeSessionId!,
      delegationId: dMgr.delegationId,
      summary: '提交 v2',
      deliverablePaths: [planPath]
    })

    // Chief wake for rev 1 must NOT carry old v1 checks or falsely scream "FILE CHANGED AFTER ACCEPTANCE/CHECK"!
    const chiefWake = h.woken.at(-1)!
    expect(chiefWake.botId).toBe(chief.id)
    expect(chiefWake.prompt).toContain('v2 已复核通过')
    expect(chiefWake.prompt).not.toContain('v1 旧检查项')
    expect(chiefWake.prompt).not.toContain('WARNING: FILE CHANGED AFTER ACCEPTANCE/CHECK')
  })
})

describe('Scenario 3: same-ms submissions, busy-issuer interim race, and issuer turn failure/stop', () => {
  it('emits exactly ONE Batch Complete (zero Interim, zero spurious Late Batch Recovery) when both siblings submit at the same ms', async () => {
    const h = await createWholeJobHarness()
    cleanups.push(() => h.dispose())
    const [, lead, emp1, emp2] = h.bots as [
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0]
    ]

    const d1 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: lead.chatSessionId,
      toBot: emp1.id,
      title: 'Part 1',
      body: 'Do 1',
      batchId: 'same-ms-batch',
      expectedCount: 2,
      notifyPolicy: 'batch_all'
    })
    const d2 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: lead.chatSessionId,
      toBot: emp2.id,
      title: 'Part 2',
      body: 'Do 2',
      batchId: 'same-ms-batch',
      expectedCount: 2,
      notifyPolicy: 'batch_all'
    })

    await Promise.all([
      h.getSupervisor().report({ callerBot: emp1, delegationId: d1.delegationId, summary: 'R1' }),
      h.getSupervisor().report({ callerBot: emp2, delegationId: d2.delegationId, summary: 'R2' })
    ])

    expect(h.woken).toHaveLength(1)
    expect(h.woken[0]?.prompt).toContain('[Pelago Batch Complete')
    expect(h.woken[0]?.prompt).toContain('R1')
    expect(h.woken[0]?.prompt).toContain('R2')
    expect(h.woken.some((w) => w.prompt.includes('Late Batch Recovery'))).toBe(false)
    expect(h.woken.some((w) => w.prompt.includes('Batch Interim Review'))).toBe(false)
  })

  it('defers Batch Complete while issuer is busy reviewing #1 so accept sees #1 accepted and reject does not prematurely close batch', async () => {
    const h = await createWholeJobHarness()
    cleanups.push(() => h.dispose())
    const [, lead, emp1, emp2] = h.bots as [
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0]
    ]

    // Case A: #2 arrives while Lead is reviewing #1, then Lead accepts #1.
    const a1 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: lead.chatSessionId,
      toBot: emp1.id,
      title: 'A1',
      body: 'Do A1',
      batchId: 'busy-accept',
      expectedCount: 2,
      notifyPolicy: 'batch_all'
    })
    const a2 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: lead.chatSessionId,
      toBot: emp2.id,
      title: 'A2',
      body: 'Do A2',
      batchId: 'busy-accept',
      expectedCount: 2,
      notifyPolicy: 'batch_all'
    })

    await h.getSupervisor().report({ callerBot: emp1, delegationId: a1.delegationId, summary: 'A1 ready' })
    expect(h.woken).toHaveLength(1)
    expect(h.woken[0]?.prompt).toContain('Batch Interim Review')

    // Lead is now busy reviewing A1 when A2 arrives -> Batch Complete must be deferred!
    h.setBusy(lead.id, true)
    await h.getSupervisor().report({ callerBot: emp2, delegationId: a2.delegationId, summary: 'A2 ready' })
    expect(h.woken).toHaveLength(1)
    expect(h.getStore().getDelegation(a2.delegationId)?.batchNotifiedAt).toBeNull()

    // Lead accepts A1, finishes its turn -> flush sends Batch Complete with A1 ALREADY marked accepted!
    await h.getSupervisor().actOnDelegation({
      callerBot: lead,
      delegationId: a1.delegationId,
      action: 'accept'
    })
    h.setBusy(lead.id, false)
    await h.getSupervisor().flushPendingBatchInterimReviews({ botId: lead.id })
    expect(h.woken).toHaveLength(2)
    expect(h.woken[1]?.prompt).toContain('[Pelago Batch Complete')
    expect(h.woken[1]?.prompt).toContain('Already reviewed and accepted')
    expect(h.woken[1]?.prompt).toContain(`Review the reported deliverable above (${a2.delegationId})`)

    // Case B: #2 arrives while Lead is reviewing #1, then Lead REJECTS #1 -> must NOT fire premature Batch Complete!
    const b1 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: lead.chatSessionId,
      toBot: emp1.id,
      title: 'B1',
      body: 'Do B1',
      batchId: 'busy-reject',
      expectedCount: 2,
      notifyPolicy: 'batch_all'
    })
    const b2 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: lead.chatSessionId,
      toBot: emp2.id,
      title: 'B2',
      body: 'Do B2',
      batchId: 'busy-reject',
      expectedCount: 2,
      notifyPolicy: 'batch_all'
    })

    await h.getSupervisor().report({ callerBot: emp1, delegationId: b1.delegationId, summary: 'B1 rough' })
    h.setBusy(lead.id, true)
    await h.getSupervisor().report({ callerBot: emp2, delegationId: b2.delegationId, summary: 'B2 ready' })
    // Lead rejects B1 during its review turn.
    await h.getSupervisor().actOnDelegation({
      callerBot: lead,
      delegationId: b1.delegationId,
      action: 'reject',
      feedback: '重做 B1'
    })
    h.setBusy(lead.id, false)
    const beforeFlush = h.woken.length
    await h.getSupervisor().flushPendingBatchInterimReviews({ botId: lead.id })
    // Should wake Lead for interim review of B2 (NOT Batch Complete, because B1 is being reworked!).
    expect(h.woken.length).toBe(beforeFlush + 1)
    expect(h.woken.at(-1)?.prompt).toContain('[Pelago Batch Interim Review')
    expect(h.woken.at(-1)?.prompt).toContain('B2 ready')
    expect(h.getStore().getDelegation(b2.delegationId)?.batchNotifiedAt).toBeNull()

    // Once B1 rev 1 submits, Batch Complete fires cleanly!
    await h.getSupervisor().report({ callerBot: emp1, delegationId: b1.delegationId, summary: 'B1 fixed' })
    expect(h.woken.at(-1)?.prompt).toContain('[Pelago Batch Complete')
    expect(h.woken.at(-1)?.prompt).toContain('B1 fixed')
  })

  it('does not lose an unreviewed interim deliverable when issuer turn fails or stops before settling it', async () => {
    const h = await createWholeJobHarness()
    cleanups.push(() => h.dispose())
    const [, lead, emp1, emp2] = h.bots as [
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0],
      (typeof h.bots)[0]
    ]

    const d1 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: lead.chatSessionId,
      toBot: emp1.id,
      title: 'Keep me 1',
      body: 'Do 1',
      batchId: 'issuer-crash',
      expectedCount: 2,
      notifyPolicy: 'batch_all',
      timeoutMinutes: 60
    })
    const d2 = await h.getSupervisor().dispatch({
      issuerBot: lead,
      issuerSessionId: lead.chatSessionId,
      toBot: emp2.id,
      title: 'Keep me 2',
      body: 'Do 2',
      batchId: 'issuer-crash',
      expectedCount: 2,
      notifyPolicy: 'batch_all',
      timeoutMinutes: 60
    })

    await h.getSupervisor().report({ callerBot: emp1, delegationId: d1.delegationId, summary: 'D1 finished' })
    expect(h.woken).toHaveLength(1)

    // Issuer turn crashes/stops without accepting or rejecting D1!
    // After 10 min idle while D2 still runs, review watchdog must remind Lead about D1 (not ignore it).
    h.advanceMs(SUBMITTED_REVIEW_REMIND_MS + 5_000)
    await h.getSupervisor().sweepStalledDelegations()
    expect(h.woken.some((w) => w.botId === lead.id && w.prompt.includes('[Pelago Review Reminder'))).toBe(true)
    expect(h.getStore().getDelegation(d1.delegationId)?.status).toBe('submitted')

    // When D2 eventually submits, Batch Complete STILL includes both D1 and D2 as awaiting review!
    await h.getSupervisor().report({ callerBot: emp2, delegationId: d2.delegationId, summary: 'D2 finished' })
    const complete = h.woken.at(-1)!
    expect(complete.prompt).toContain('[Pelago Batch Complete')
    expect(complete.prompt).toContain('D1 finished')
    expect(complete.prompt).toContain('D2 finished')
    expect(complete.prompt).toContain('Review the 2 reported deliverables')
  })
})
