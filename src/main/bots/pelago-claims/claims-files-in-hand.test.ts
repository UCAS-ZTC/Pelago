// The whole way of a file with the real parts: task store, supervisor, chat record and the file on disk. Whoever made it
// hears once what does not fit, before the manager does; the manager reads the same and need not count.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claimsMarkOfResult } from '../../../shared/ztc-bots/pelago-claims-mark'
import { buildXlsxFromSheets } from '../../pelago-office-files/pelago-xlsx-writer'
import { createWholeJobHarness } from '../pelago-org/pelago-teamwork-whole-job.test-fixture'
import { openChatRecords, type ChatRecords } from './claims-chat-record.test-fixture'
import { readWorkRecord } from './claims-check'
import { NOTE_BELOW, TOO_LONG, WITH_COUNT } from './claims-notices.test-fixture'

const ENGINES = ['pelago-direct', 'antigravity', 'codex'] as const

let records: ChatRecords
let job: Awaited<ReturnType<typeof createWholeJobHarness>>

async function start(agent: (typeof ENGINES)[number], asked: { title: string; body: string; acceptanceCriteria?: string | null }) {
  let written: string[] = []
  job = await createWholeJobHarness({
    agent,
    initialNow: Date.now(),
    deps: { readWorkRecord, hasSession: () => true, collectSessionWrittenFiles: async () => written }
  })
  const { delegationId, assigneeSessionId } = await job.getSupervisor().dispatch({
    issuerBot: job.bots.find(({ id }) => id === 'lead')!,
    toBot: '\u5458\u5de5\u7532',
    title: asked.title,
    body: asked.body,
    acceptanceCriteria: asked.acceptanceCriteria ?? undefined
  })
  const folder = join(job.botsRoot, '_shared', 'deliverables')
  mkdirSync(folder, { recursive: true })
  const task = () => job.getStore().getDelegation(delegationId)!
  await records.write(assigneeSessionId!, [{ calls: 'write_file', input: {} }, { calls: 'delegation_report', state: 'running' }], job.now())
  return {
    task,
    mark: () => claimsMarkOfResult(task().resultJson),
    told: () => job.woken.filter(({ botId }) => botId === 'lead').map(({ prompt }) => prompt),
    writes: (name: string, content: string | Uint8Array): string => {
      writeFileSync(join(folder, name), content)
      written = [join(folder, name)]
      return join(folder, name)
    },
    handsIn: (path: string, summary = '\u5df2\u5199\u597d\u3002') =>
      job.getSupervisor().report({
        callerBot: job.bots.find(({ id }) => id === 'emp1')!,
        callerSessionId: assigneeSessionId!,
        delegationId,
        summary,
        deliverablePaths: [path]
      }),
    ends: (assistantText: string) =>
      job.getSupervisor().onSubordinateTurnFinished({ botId: 'emp1', sessionId: assigneeSessionId!, outcome: 'success', assistantText })
  }
}

beforeEach(async () => {
  records = await openChatRecords()
})
afterEach(async () => {
  await job.dispose()
  await records.close()
})

describe.each(ENGINES)('a file that holds a note of its maker, on %s', (agent) => {
  it('is told to its maker once, and goes on clean when it was put right', async () => {
    const work = await start(agent, WITH_COUNT.order)
    const path = work.writes(WITH_COUNT.name, WITH_COUNT.text)
    await expect(work.handsIn(path)).rejects.toThrow(/Not handed in yet[\s\S]*holds a note about the work[\s\S]*belongs in the report[\s\S]*only once/)
    expect(work.task().status).toBe('in_progress')
    expect(work.told()).toHaveLength(0)
    work.writes(WITH_COUNT.name, WITH_COUNT.text.split('\n---')[0]!)
    await expect(work.handsIn(path)).resolves.toMatchObject({ status: 'submitted' })
    expect(work.mark()).toBeNull()
    const [told] = work.told()
    expect(told).toContain('89 characters with punctuation, without spaces and without the title')
    expect(told).toContain('with the title 93')
    expect(told).toContain('nobody needs to count again')
    expect(told).not.toContain('please look at this before you accept')
  })

  it('goes on as it is when its maker leaves it so, and the manager reads the same fact', async () => {
    const work = await start(agent, TOO_LONG.order)
    const path = work.writes(TOO_LONG.name, TOO_LONG.text)
    await expect(work.handsIn(path)).rejects.toThrow('has 125 characters')
    await expect(work.handsIn(path)).resolves.toMatchObject({ status: 'submitted' })
    expect(work.mark()).toMatchObject({ unfit: [{ what: 'length', has: 125, wants: 100 }] })
    expect(work.told()[0]).toContain(`${TOO_LONG.name} has 125 characters`)
  })

  it('is measured too when the host takes the last words of the turn for the report', async () => {
    const work = await start(agent, NOTE_BELOW.order)
    work.writes(NOTE_BELOW.name, NOTE_BELOW.text)
    await work.ends('\u901a\u77e5\u5199\u597d\u4e86\u3002')
    expect(work.task().status).toBe('in_progress')
    expect(job.woken.at(-1)).toMatchObject({ botId: 'emp1' })
    expect(job.woken.at(-1)!.prompt).toContain('holds a note about the work')
    await work.ends('\u901a\u77e5\u5199\u597d\u4e86\u3002')
    expect(work.task()).toMatchObject({ status: 'submitted', autoCaptured: true })
    expect(work.told()[0]).toContain('91 characters with punctuation')
  })
})

describe('the facts for the manager', () => {
  it('a length that is kept is no open question any more', async () => {
    const work = await start('pelago-direct', { title: '\u901a\u77e5', body: '\u5199\u4e00\u5219\u901a\u77e5', acceptanceCriteria: '\u6b63\u6587\u4e0d\u8d85\u8fc7 100 \u5b57\uff08\u542b\u6807\u70b9\uff09\uff1b\u8bed\u6c14\u4eb2\u5207' })
    await work.handsIn(work.writes('\u901a\u77e5.md', '\u901a\u77e5\n\n\u660e\u5929\u4e0a\u5348\u4e5d\u70b9\u5f00\u4f1a\uff0c\u5730\u70b9\u5f85\u5b9a\u3002'))
    const [told] = work.told()
    const unchecked = told!.slice(told!.indexOf('Not checked by anybody yet'))
    expect(unchecked).toContain('\u8bed\u6c14\u4eb2\u5207')
    expect(unchecked).not.toContain('100 \u5b57')
    expect(told).toContain('left open (1): \u5f85\u5b9a')
  })

  it('a table shows typed-in numbers and gaps; the columns only where formulas were asked for', async () => {
    const rows = [
      ['\u7269\u54c1', '\u6570\u91cf', '\u5355\u4ef7', '\u91d1\u989d'],
      ['\u767d\u677f', 4, 50, '=B2*C2'],
      ['\u7b14\u8bb0\u672c', 40, 6, 240],
      ['\u7b14', 40, null, '=B4*C4'],
      ['\u6c34', 44, 2, '=B5*C5'],
      ['\u6905\u5b50', 44, '\u5f85\u5b9a', null],
      ['\u5408\u8ba1', null, null, 608]
    ]
    const bytes = buildXlsxFromSheets([{ name: '\u6e05\u5355', rows }] as never).bytes
    const work = await start('codex', { title: '\u7269\u54c1\u6e05\u5355', body: '\u6570\u91cf\u548c\u91d1\u989d\u7528\u516c\u5f0f\u3002' })
    await work.handsIn(work.writes('\u6e05\u5355.xlsx', bytes))
    const [told] = work.told()
    expect(told).toContain('numbers typed in, no formulas: B2:B6 (\u6570\u91cf)')
    expect(told).toContain('typed number where a formula would be expected: D3, D7')
    expect(told).toContain('empty between filled cells: C4')
    expect(told).toContain('left open: C6 \u5f85\u5b9a')
    expect(work.mark()).toBeNull()
  })
})
