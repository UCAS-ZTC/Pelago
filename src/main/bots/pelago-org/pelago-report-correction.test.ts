// An employee corrects a report it already handed in. Seen in the real app on 2027-01-01: a script overwrote a
// colleague's file, the employee undid it and saved its own as another file, and the corrected report was refused, so
// the owner's card still named the wrong file. Real SQLite store, real files, real supervisor.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BotAgent } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  correctedReports,
  delegationReportCorrection,
  delegationReportVersion,
  firstHandedInAt,
  MAX_REPORT_CORRECTIONS,
  reportCorrectionTime
} from '../../../shared/ztc-bots/pelago-delegation-correction'
import { pelagoWorkNotice } from '../../../shared/ztc-bots/pelago-work-notice'
import { parseDelegationColleagueReplies } from '../../../shared/ztc-bots/pelago-colleague-reply-parse'
import { mapDelegationToUnified } from '../../automations/unified-runs/unified-run-mappers-org-events'
import type { ZtcCardUpsertInput } from '../ztc-cards/ztc-cards-store'
import { DelegationReportCorrectedError } from './pelago-delegation-accept-seen'
import { syncOwnerDelegationBriefingCard } from './pelago-delegation-briefing-card'
import { parseDelegationDeliverables } from './pelago-delegation-deliverables'
import { parseDeliverableChecksLedger } from './pelago-deliverable-checks-ledger'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { createWholeJobHarness } from './pelago-teamwork-whole-job.test-fixture'

type Harness = Awaited<ReturnType<typeof createWholeJobHarness>>
let h: Harness

beforeEach(async () => {
  h = await createWholeJobHarness()
})
afterEach(() => h.dispose())

const botOf = (id: string) => h.bots.find((bot) => bot.id === id)!
const stored = (task: Pick<PelagoDelegationRecord, 'delegationId'>) =>
  h.getStore().getDelegation(task.delegationId)!
const filesOf = (task: Pick<PelagoDelegationRecord, 'resultJson'>) =>
  parseDelegationDeliverables(task.resultJson).deliverablePaths
const ownerList = () =>
  h.getStore().readOwnerWaiting({ now: h.now(), stuckLimit: 30, resultLimit: 30 })

async function fileAt(name: string, text: string): Promise<string> {
  const folder = join(h.botsRoot, '_shared', 'deliverables')
  await mkdir(folder, { recursive: true })
  const path = join(folder, name)
  await writeFile(path, text, 'utf8')
  return path
}

const give = (to: string, by: string | null = null, extra: Record<string, unknown> = {}) =>
  h.getSupervisor().dispatch({
    issuerBot: by ? botOf(by) : null,
    issuerSessionId: by ? `home-${by}` : null,
    toBot: botOf(to).name,
    title: '店内公告',
    body: '在共享交付文件夹里放一份 RT公告-丙.txt，内容只有一句：桂花拿铁一月十日上新。',
    ...extra
  })

const handIn = (
  task: PelagoDelegationRecord,
  summary: string,
  more: { files?: string[]; checks?: string[]; note?: string; withId?: boolean } = {}
) =>
  h.getSupervisor().report({
    callerBot: botOf(task.assigneeBotId),
    callerSessionId: stored(task).assigneeSessionId!,
    ...(more.withId === false ? {} : { delegationId: task.delegationId }),
    summary,
    deliverablePaths: more.files,
    checks: more.checks,
    correctionNote: more.note
  })

const accept = (task: PelagoDelegationRecord, by: string | null, reportVersion?: number) =>
  h.getSupervisor().actOnDelegation({
    callerBot: by ? botOf(by) : null,
    delegationId: task.delegationId,
    action: 'accept',
    reportVersion
  })

async function homeCard(task: PelagoDelegationRecord): Promise<ZtcCardUpsertInput> {
  let card: ZtcCardUpsertInput | undefined
  await syncOwnerDelegationBriefingCard(
    {
      store: inProcessPelagoOrg(() => h.getStore()),
      bots: h.bots,
      uiLanguage: 'zh',
      upsertCard: async (input) => {
        card = input
      }
    },
    stored(task)
  )
  return card!
}

describe('a report handed in again before it was accepted', () => {
  it('takes the place of the first one, which stays in the history, and Home names the right file', async () => {
    const wrong = await fileAt('RT公告-丙.txt', '桂花拿铁一月十日上新。\n')
    const task = await give('emp1')
    await handIn(task, '已生成 RT公告-丙.txt，并回读核验无误。', {
      files: [wrong],
      checks: ['重新读取 RT公告-丙.txt，内容一致。']
    })
    const before = { list: ownerList(), tallies: h.getStore().readTaskTallies(), task: stored(task) }

    h.advanceMs(95_000)
    await writeFile(wrong, '本店公告\n', 'utf8')
    const right = await fileAt('RT公告-丙-2.txt', '桂花拿铁一月十日上新。\n')
    const answer = await handIn(task, '更正交付：原文件已恢复原状，另存为 RT公告-丙-2.txt。', {
      files: [right],
      note: '原来的\n丙已恢复，改用 丙-2'
    })
    expect(answer.reportReceipt).toMatchObject({ outcome: 'corrected' })

    const now = stored(task)
    expect(now.status).toBe('submitted')
    expect(filesOf(now)).toEqual([right])
    expect(delegationReportCorrection(now)).toEqual({
      version: 2,
      correctedAt: h.now(),
      changeNote: '原来的 丙已恢复，改用 丙-2',
      replacedHostNote: false
    })
    const [earlier] = correctedReports(now)
    expect(earlier).toMatchObject({
      summary: '已生成 RT公告-丙.txt，并回读核验无误。',
      settledAt: before.task.settledAt,
      resultJson: before.task.resultJson
    })

    // The checks ran again on the new file; the old pass does not count for it.
    const ledger = parseDeliverableChecksLedger(now.resultJson)!
    expect(ledger.fileFacts.map((fact) => [fact.name, fact.readable])).toEqual([['RT公告-丙-2.txt', true]])
    expect(ledger.fileFacts[0]?.sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(ledger.reportChecks).toEqual([])

    // Home: the same counts, no second notice, no rule or phone message started again.
    expect(ownerList()).toMatchObject({
      resultCount: before.list.resultCount,
      stuckCount: before.list.stuckCount
    })
    expect(h.getStore().readTaskTallies()).toEqual(before.tallies)
    expect(firstHandedInAt(now)).toBe(before.task.settledAt)
    expect(h.events.filter((event) => event.type === 'delegation.reported')).toHaveLength(1)
    expect(h.woken).toHaveLength(0)

    const card = await homeCard(task)
    const words = JSON.stringify(card.blocks)
    expect(words).toContain(`**已更正 · ${reportCorrectionTime(h.now())}** — 原来的 丙已恢复，改用 丙-2`)
    expect(words).toContain('RT公告-丙-2.txt')
    expect(words).not.toContain('RT公告-丙.txt')
    expect(card.actions?.find((action) => action.decision === 'accept')?.payload).toEqual({
      reportVersion: 2,
      correctedAt: h.now()
    })
    expect(
      mapDelegationToUnified({
        delegation: now,
        botNameById: new Map(),
        now: h.now(),
        scrub: (text) => text
      })
    ).toMatchObject({
      outcome: 'needs_owner',
      isCorrectedReport: true,
      deliverables: [{ name: 'RT公告-丙-2.txt' }]
    })
  })

  it('checks a file of the same name again when its content changed', async () => {
    const path = await fileAt('菜单.txt', '拿铁 20 元')
    const task = await give('emp1')
    await handIn(task, '菜单好了。', { files: [path], checks: ['价格核对过。'] })
    const old = parseDeliverableChecksLedger(stored(task).resultJson)!
    await writeFile(path, '拿铁 22 元', 'utf8')
    // The same words, yet another file: that is a correction.
    await handIn(task, '菜单好了。', { files: [path], checks: ['价格核对过。'] })
    const now = parseDeliverableChecksLedger(stored(task).resultJson)!
    expect(now.fileFacts[0]?.sha256).not.toBe(old.fileFacts[0]?.sha256)
    expect(Object.values(now.reportChecks[0]!.fileHashes)).toEqual([now.fileFacts[0]?.sha256])
    expect(now.reportChecks).toHaveLength(1)
  })

  it('finds the task of the chat without its id, and keeps both long reports readable', async () => {
    const task = await give('emp1')
    const long = (word: string) => `${word}\n\n${'一行内容。'.repeat(700)}`
    await handIn(task, long('第一版'))
    await handIn(task, long('第二版'), { withId: false })
    const now = stored(task)
    const paths = [correctedReports(now)[0]!.resultJson, now.resultJson].map(
      (json) => parseDelegationDeliverables(json).fullReportPath!
    )
    expect(await readFile(paths[0]!, 'utf8')).toContain('第一版')
    expect(await readFile(paths[1]!, 'utf8')).toContain('第二版')
  })

  it('tells the employee when a correction lost the files of the report before', async () => {
    const path = await fileAt('a.txt', 'a')
    const task = await give('emp1')
    await handIn(task, '好了。', { files: [path] })
    const { reportReceipt } = await handIn(task, '好了，标题改过。')
    expect(reportReceipt?.message).toContain('the earlier one named 1')
  })

  it('changes nothing for the same report, and stops after five', async () => {
    const path = await fileAt('a.txt', 'a')
    const task = await give('emp1')
    await handIn(task, '做好了。', { files: [path], checks: ['读过一遍。'] })
    const first = stored(task)
    h.advanceMs(1_000)
    const again = await handIn(task, '  做好了。\n', { files: [path], checks: ['读过一遍。'], note: '没变' })
    expect(again.reportReceipt).toMatchObject({ outcome: 'unchanged' })
    expect(stored(task)).toEqual(first)

    for (let n = 1; n <= MAX_REPORT_CORRECTIONS; n += 1) {
      await handIn(task, `做好了，第 ${n} 次更正。`, { files: [path] })
    }
    const full = stored(task)
    await expect(handIn(task, '还有一处。', { files: [path] })).rejects.toThrow(
      /already corrected 5 times.*Tell the owner/s
    )
    expect(stored(task)).toEqual(full)
    expect(correctedReports(full).map((entry) => entry.summary)).toEqual([
      '做好了。',
      ...[1, 2, 3, 4].map((n) => `做好了，第 ${n} 次更正。`)
    ])
  })

  it('is open to nobody but the employee who handed it in', async () => {
    const task = await give('emp1')
    await handIn(task, '做好了。')
    const report = (callerBot: ReturnType<typeof botOf> | null) =>
      h.getSupervisor().report({ callerBot, delegationId: task.delegationId, summary: '别的' })
    await expect(report(botOf('emp2'))).rejects.toThrow('assigned to another bot')
    await expect(report(null)).rejects.toThrow('Only the employee')
    expect(stored(task).summary).toBe('做好了。')
  })

  it('is refused once accepted, with what to do instead, and after "send back" the normal way applies', async () => {
    const done = await give('emp1')
    await handIn(done, '做好了。')
    await accept(done, null)
    const accepted = stored(done)
    for (const withId of [true, false]) {
      await expect(handIn(done, '更正。', { withId })).rejects.toThrow(
        /cannot accept a new report\. Nothing was saved\. Tell the owner .*follow-up task/s
      )
    }
    expect(stored(done)).toEqual(accepted)

    const back = await give('emp1')
    await handIn(back, '第一版。')
    await handIn(back, '第一版，更正。')
    await h.getSupervisor().actOnDelegation({
      callerBot: null,
      delegationId: back.delegationId,
      action: 'reject',
      feedback: '标题太长'
    })
    await handIn(back, '第二版。')
    const now = stored(back)
    expect(now.revisionHistory?.map((entry) => entry.summary)).toEqual(['第一版。', '第一版，更正。'])
    expect(delegationReportCorrection(now)).toBeNull()
    // A window that still shows the report from before it was sent back accepts nothing.
    await expect(accept(back, null, 2)).rejects.toBeInstanceOf(DelegationReportCorrectedError)
    await accept(back, null)
    expect(stored(back).status).toBe('accepted')
  })
})

describe('accepting what was seen', () => {
  it('shows the corrected report instead of accepting it, and the next yes accepts', async () => {
    const task = await give('emp1')
    await handIn(task, '文件是 A。')
    await handIn(task, '更正：文件是 B。')
    const refusal = await accept(task, null).catch((error: unknown) => error)
    expect(refusal).toBeInstanceOf(DelegationReportCorrectedError)
    expect((refusal as DelegationReportCorrectedError).data.delegation.summary).toBe('更正：文件是 B。')
    expect(stored(task).status).toBe('submitted')
    await expect(accept(task, null, 1)).rejects.toThrow('newer report')
    await accept(task, null, 2)
    expect(stored(task)).toMatchObject({ status: 'accepted', summary: '更正：文件是 B。' })
  })

  it('never accepts a correction that came in while the yes was on its way, checked in the store', async () => {
    const task = await give('emp1')
    await handIn(task, '第一版。')
    // Another process writes between the reading of the report and the acceptance of it.
    const real = inProcessPelagoOrg(() => h.getStore())
    const store = {
      ...real,
      updateDelegation: async (...args: Parameters<typeof real.updateDelegation>) => {
        await real.replaceSubmittedReport(
          { delegationId: task.delegationId, summary: '更正版。', resultJson: null, changeNote: null },
          h.now()
        )
        return real.updateDelegation(...args)
      }
    }
    const { actOnPelagoDelegation } = await import('./pelago-delegation-actions')
    await expect(
      actOnPelagoDelegation(
        {
          store: () => store,
          listBots: () => h.bots,
          readPolicy: async () => ({ policy: 'balanced' as const, defaultTimeoutMinutes: 30 }),
          emitEvent: async () => undefined,
          notifyChanged: () => undefined
        } as never,
        h.now(),
        { callerBot: null, delegationId: task.delegationId, action: 'accept' }
      )
    ).rejects.toBeInstanceOf(DelegationReportCorrectedError)
    expect(stored(task)).toMatchObject({ status: 'submitted', summary: '更正版。' })
  })

  it('keeps both of two corrections at the same moment, and lets one of correction and acceptance win whole', async () => {
    const both = await give('emp1')
    await handIn(both, '第一版。')
    await Promise.all([handIn(both, '更正甲。'), handIn(both, '更正乙。')])
    const now = stored(both)
    expect([...now.revisionHistory!.map((entry) => entry.summary), now.summary].toSorted()).toEqual(
      ['第一版。', '更正甲。', '更正乙。'].toSorted()
    )
    expect(delegationReportVersion(now)).toBe(3)

    for (const acceptFirst of [true, false]) {
      const task = await give('emp1')
      await handIn(task, '第一版。')
      const yes = accept.bind(null, task, null, undefined)
      const correct = handIn.bind(null, task, '更正版。', {})
      const [first, second] = await Promise.allSettled(
        acceptFirst ? [yes(), correct()] : [correct(), yes()]
      )
      const accepted = (acceptFirst ? first : second)?.status === 'fulfilled'
      expect([first?.status, second?.status].toSorted()).toEqual(['fulfilled', 'rejected'])
      expect(stored(task)).toMatchObject(
        accepted
          ? { status: 'accepted', summary: '第一版。' }
          : { status: 'submitted', summary: '更正版。' }
      )
    }
  })
})

describe('whoever already used the first report', () => {
  for (const agent of ['pelago-direct', 'codex', 'antigravity'] as BotAgent[]) {
    it(`is told once, and accepts the version it was told (${agent})`, async () => {
      await h.dispose()
      h = await createWholeJobHarness({ agent })
      const task = await give('emp1', 'lead')
      await handIn(task, '共 21 点。')
      await handIn(task, '更正：共 22 点。', { note: '闭店时间算错' })
      expect(h.woken).toHaveLength(2)
      const { prompt, messageId } = h.woken[1]!
      expect(messageId).not.toBe(h.woken[0]!.messageId)
      expect(prompt).toContain('[Pelago Corrected Report')
      expect(prompt).toContain('What changed: 闭店时间算错')
      const how = agent === 'pelago-direct' ? 'report_version: 2' : '--report-version 2'
      expect(prompt).toContain(how)
      expect(prompt).not.toContain('auto-captured')
      // In the chat it stands as the employee's words, in place of the earlier quote.
      const body = { blocks: [{ type: 'text' as const, text: prompt }], memorySource: 'Delegation update' }
      expect(pelagoWorkNotice(body)?.mark.kind).toBe('result')
      expect(parseDelegationColleagueReplies(prompt)[0]).toMatchObject({
        replacesEarlier: true,
        body: '更正：共 22 点。'
      })

      const refusal = await accept(task, 'lead').catch((error: unknown) => String(error))
      expect(refusal).toContain('更正：共 22 点。')
      expect(refusal).toContain(how)
      await accept(task, 'lead', 2)
      expect(stored(task).status).toBe('accepted')
      expect(h.woken).toHaveLength(2)
      await expect(handIn(task, '再更正。')).rejects.toThrow('Tell 业务主管, who gave you this task,')
    })
  }

  it('leaves a handed-in parent as the owner saw it, until its employee corrects that one too', async () => {
    const parent = await give('lead')
    const wrong = await fileAt('旧.txt', '旧')
    const child = await give('emp1', 'lead', { parentDelegationId: parent.delegationId })
    await handIn(child, '见 旧.txt。', { files: [wrong] })
    await handIn(parent, '汇总好了。')
    const seen = stored(parent)
    expect(filesOf(seen)).toEqual([wrong])

    const right = await fileAt('新.txt', '新')
    await handIn(child, '更正：见 新.txt。', { files: [right] })
    expect(stored(parent)).toEqual(seen)
    expect(h.woken.filter((wake) => wake.botId === 'lead')).toHaveLength(2)

    await handIn(parent, '汇总好了。')
    expect(filesOf(stored(parent))).toEqual([right])
    expect(delegationReportCorrection(stored(parent))?.version).toBe(2)
  })

  it('brings the new version into a batch that still waits, and tells of it once when the batch was reported', async () => {
    const batch = { batchId: 'b1', notifyPolicy: 'batch_all', expectedCount: 2 }
    h.setBusy('lead', true)
    const one = await give('emp1', 'lead', batch)
    const two = await give('emp2', 'lead', batch)
    await handIn(one, '一号第一版。')
    await handIn(one, '一号更正版。')
    expect(h.woken).toHaveLength(0)
    h.setBusy('lead', false)
    h.advanceMs(1_000)
    await handIn(two, '二号。')
    expect(h.woken).toHaveLength(1)
    expect(h.woken[0]!.prompt).toContain('一号更正版。')
    expect(h.woken[0]!.prompt).not.toContain('一号第一版。')

    h.advanceMs(1_000)
    await handIn(two, '二号更正版。')
    expect(h.woken).toHaveLength(2)
    expect(h.woken[1]!.prompt).toContain('[Pelago Corrected Report')
    expect(h.events.filter((event) => event.type === 'delegation.batch.completed')).toHaveLength(1)

    const result = await h.getSupervisor().acceptBatch({ callerBot: botOf('lead'), batchId: 'b1' })
    expect(result.accepted.map((entry) => entry.delegationId)).toEqual([one.delegationId])
    expect(result.skipped).toMatchObject([
      { delegationId: two.delegationId, reasonCode: 'report_corrected', reason: expect.stringContaining('二号更正版。') }
    ])
    await accept(two, 'lead', 2)
    expect(stored(two).status).toBe('accepted')
  })

  it('tells a manager who already looked at a batch item of its correction before the batch is complete', async () => {
    const batch = { batchId: 'b2', notifyPolicy: 'batch_all', expectedCount: 2 }
    const one = await give('emp1', 'lead', batch)
    await give('emp2', 'lead', batch)
    await handIn(one, '第一版。')
    expect(h.woken).toHaveLength(1)
    h.advanceMs(1_000)
    await handIn(one, '更正版。', { note: '少了一行' })
    expect(h.woken).toHaveLength(2)
    expect(h.woken[1]!.prompt).toContain('Note: Corrected report replacing the earlier one. What changed: 少了一行')
    expect(h.woken[1]!.prompt).toContain('report_version: 2')
    expect(h.woken[1]!.prompt).not.toContain('auto-captured summary')
    expect(parseDelegationColleagueReplies(h.woken[1]!.prompt)[0]).toMatchObject({ replacesEarlier: true })
  })

  it('does not take a task out of the owner\'s list, nor remind or pass it up a second time', async () => {
    const task = await give('emp1', 'lead')
    await handIn(task, '第一版。')
    h.advanceMs(11 * 60_000)
    await h.getSupervisor().sweepStalledDelegations()
    h.advanceMs(31 * 60_000)
    await h.getSupervisor().sweepStalledDelegations()
    const watch = stored(task).reviewWatch
    expect(watch).toBeTruthy()
    h.advanceMs(31 * 60_000)
    expect(ownerList().resultCount).toBe(1)
    await handIn(task, '更正版。')
    expect(ownerList().resultCount).toBe(1)
    expect(stored(task).reviewWatch).toEqual(watch)
  })
})
