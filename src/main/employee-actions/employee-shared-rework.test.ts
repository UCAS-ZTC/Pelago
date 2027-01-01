// A task that was sent back lets the employee replace its own work in the shared folder, not a colleague's file that one
// of its reports named. Real files, records, store and supervisor, on every engine.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { PelagoDelegationSupervisor } from '../bots/pelago-org/pelago-delegation-supervisor'
import { inProcessPelagoOrg } from '../bots/pelago-org/pelago-org-ops'
import { resolveAuthorFromDelegations } from '../bots/pelago-org/pelago-shared-file-author-lookup'
import {
  COMPANY_ENGINES,
  type CompanyBench,
  createCompanyBench
} from './employee-company.test-fixture'

let bench: CompanyBench
let S: string
let supervisor: PelagoDelegationSupervisor
const read = (name: string) => readFile(join(S, name), 'utf8')
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: reporting and sending back read these fields only.
const ALICE = { id: 'alice', name: 'Alice', agent: 'pelago-direct', paused: false, chatSessionId: 'chat-alice' } as Bot

const write = (name: string, content: string, who: 'alice' | 'bob' = 'alice') =>
  bench.tool('Pelago Direct', 'write_file', { path: join(S, name), content }, who)
const report = (id: string, files: string[], summary = `Done: ${files.join(', ')}`) =>
  supervisor.report({
    callerBot: ALICE,
    callerSessionId: 'chat-alice',
    delegationId: id,
    summary,
    deliverablePaths: files.map((name) => join(S, name))
  })
const sendBack = (id: string) =>
  supervisor.actOnDelegation({ callerBot: null, delegationId: id, action: 'reject', feedback: 'Shorter, please.' })
const replace = (engine: (typeof COMPANY_ENGINES)[number], name: string) => {
  bench.nextTurn()
  return bench.run(engine, `cp mine.txt "${S}/${name}"`)
}

beforeEach(async () => {
  bench = await createCompanyBench()
  S = bench.shared
  await writeFile(join(bench.homes.alice, 'mine.txt'), 'alice')
  supervisor = new PelagoDelegationSupervisor({
    store: () => inProcessPelagoOrg(() => bench.store),
    listBots: () => [ALICE],
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 10 }),
    startSubordinateSession: async () => 'chat-alice',
    sendToBotSession: async () => 'chat-alice',
    hasActiveWorkersForSession: () => false,
    emitEvent: async () => undefined,
    notifyChanged: () => undefined
  })
})
afterEach(() => bench.dispose())

describe.each(COMPANY_ENGINES)('after a task was sent back, on %s', (engine) => {
  it('keeps a colleague\u2019s file that only the corrected report named', async () => {
    await write('notice.txt', 'bob', 'bob')
    const id = bench.handOut('Put one notice into the shared folder.')
    await report(id, ['notice.txt'])
    await write('notice-2.txt', 'alice, first')
    await report(id, ['notice-2.txt'])
    await sendBack(id)
    expect(bench.store.getDelegation(id)?.status).toBe('in_progress')

    const { ran, text } = await replace(engine, 'notice.txt')
    expect(ran).toBe(false)
    expect(text).toContain('written by Bob')
    expect(text).toContain('notice-3.txt')
    expect(await read('notice.txt')).toBe('bob')

    expect((await replace(engine, 'notice-2.txt')).ran).toBe(true)
    expect(await read('notice-2.txt')).toBe('alice')
    expect(bench.sheets).toEqual([])
  })

  it('keeps a colleague\u2019s file that the report merely named', async () => {
    await write('notice.txt', 'bob', 'bob')
    const id = bench.handOut('Put one notice into the shared folder.')
    await report(id, ['notice.txt'])
    await sendBack(id)
    const { ran, text } = await replace(engine, 'notice.txt')
    expect(ran).toBe(false)
    expect(text).toContain('written by Bob')
    expect(text).toContain('notice-2.txt')
    expect(await read('notice.txt')).toBe('bob')
  })

  it('still lets the employee replace what somebody made for this task below it, and a file without a record', async () => {
    const id = bench.handOut('Put two notices into the shared folder.')
    const below = bench.store.createDelegation({
      parentDelegationId: id,
      issuerBotId: 'alice',
      assigneeBotId: 'bob',
      assigneeSessionId: 'chat-bob',
      title: 'Part',
      body: 'One of them.'
    })
    bench.store.updateDelegation(below.delegationId, { status: 'in_progress' })
    await write('part.txt', 'bob', 'bob')
    await writeFile(join(S, 'found.txt'), 'nobody knows')
    await report(id, ['part.txt', 'found.txt'])
    await sendBack(id)
    for (const name of ['part.txt', 'found.txt']) {
      expect((await replace(engine, name)).ran, name).toBe(true)
      expect(await read(name)).toBe('alice')
    }
    expect(bench.sheets).toEqual([])
  })

  it('still lets a colleague who took the task over replace what is there, also after it was sent back', async () => {
    const failed = bench.store.createDelegation({
      assigneeBotId: 'bob',
      assigneeSessionId: 'chat-bob',
      title: 'Notice',
      body: 'Make notice.txt.'
    })
    bench.store.updateDelegation(failed.delegationId, { status: 'in_progress' })
    await write('notice.txt', 'bob', 'bob')
    bench.store.updateDelegation(failed.delegationId, { status: 'failed' })
    const id = bench.handOut(`Take over ${failed.delegationId} and finish notice.txt.`)
    await report(id, ['notice.txt'])
    await sendBack(id)
    expect((await replace(engine, 'notice.txt')).ran).toBe(true)
    expect(await read('notice.txt')).toBe('alice')
  })
})

it('names nobody as the author of a file that only a corrected report named, but keeps one that was sent back', async () => {
  const id = bench.handOut('Put one notice into the shared folder.')
  const authorOf = (name: string) =>
    resolveAuthorFromDelegations(bench.runtime, bench.store.listDelegations(), join(S, name))?.botId ?? null
  for (const name of ['wrong.txt', 'right.txt']) {
    await writeFile(join(S, name), name)
  }
  await report(id, ['wrong.txt'])
  expect(authorOf('wrong.txt')).toBe('alice')
  await report(id, ['right.txt'])
  expect([authorOf('wrong.txt'), authorOf('right.txt')]).toEqual([null, 'alice'])
  await sendBack(id)
  expect([authorOf('wrong.txt'), authorOf('right.txt')]).toEqual([null, 'alice'])
})
