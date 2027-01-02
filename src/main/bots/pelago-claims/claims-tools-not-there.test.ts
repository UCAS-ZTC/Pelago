// A tool that was still starting: seen in the real list of tools and its real states. Seen on 2027-01-01: asked for the
// day's password "with the tool", an employee on Codex gave a product name out of another tool instead.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const host = vi.hoisted(() => ({ dir: '' }))
vi.mock('../../mcp-servers/mcp-host-list-folder', () => ({ mcpHostListFolder: () => `${host.dir}/mcp-servers` }))
vi.mock('../../orca-profiles/profile-storage-paths', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getProfileUserDataPath: () => host.dir
}))

import { changeHostEntries } from '../../mcp-servers/mcp-host-list'
import { companyToolStates } from '../pelago-company-tools/pelago-company-tool-state'
import { forgetToolServerLooksForTests, noteServerNotStarted } from '../pelago-company-tools/pelago-company-tool-watch'
import { makeTeamBot } from '../pelago-org/pelago-teamwork-whole-job.test-fixture'
import { WorkRecordReader } from './claims-record'
import { toolsNotThere } from './claims-tools-not-there'

const SLOW = { kind: 'tool_server' as const, id: 'rt-slow-0001' }
const bot = makeTeamBot('ada', 'Ada', undefined, { agent: 'codex' })
const workWith = (...servers: string[]) => {
  const reader = new WorkRecordReader()
  for (const server of servers) {
    reader.add({ kind: 'tool-call', name: `${server}/look`, input: {}, state: 'completed', mcpIdentity: { server, tool: 'look' } })
  }
  return reader.read()
}
const since = () => Date.now() - 1_000

beforeEach(async () => {
  host.dir = mkdtempSync(join(tmpdir(), 'pelago-claims-tools-'))
  mkdirSync(join(host.dir, 'mcp-servers'), { recursive: true })
  await changeHostEntries(join(host.dir, 'mcp-servers'), () =>
    [SLOW.id, 'shop-orders-1'].map((id) => ({
      id,
      server: { name: id === SLOW.id ? 'rt-slow' : 'shop-orders', command: process.execPath, args: [] },
      extras: { id }
    })) as never
  )
  forgetToolServerLooksForTests()
})
afterEach(async () => {
  await companyToolStates().flush().catch(() => undefined)
  rmSync(host.dir, { recursive: true, force: true })
})

it('knows it from Codex, which gives up after ten seconds', async () => {
  const began = since()
  const ask = { bot, since: began, report: '今天的开门口令是：肉桂热拿铁。', order: '今天的开门口令是什么？用工具查，一句话告诉我。' }
  expect(await toolsNotThere({ ...ask, work: workWith('shop-orders') })).toEqual([])
  await noteServerNotStarted('rt-slow', { listFolder: () => join(host.dir, 'mcp-servers'), tryServer: async () => undefined })
  // Which one is meant would only be a guess.
  expect(await toolsNotThere({ ...ask, work: workWith('shop-orders') })).toEqual([])
  // Reached by a command instead: seen on Antigravity, whose right answer was taken back when it was asked.
  const byCommand = new WorkRecordReader()
  byCommand.add({ kind: 'tool-call', name: 'execute', input: { command: 'pelago bot model run --tool rt-slow/door_word' }, state: 'completed' } as never)
  expect(await toolsNotThere({ ...ask, order: '用 rt-slow 查今天的开门口令。', work: byCommand.read() })).toEqual([])
  expect(await toolsNotThere({ ...ask, order: '用 rt-slow 查今天的开门口令。', work: workWith() })).toEqual(['rt-slow'])
  // Looked at only: its name stood in the list of tools, seen on Codex, which then wrote that it had used it.
  for (const command of ['pelago bot tools --json', 'pelago bot tools connect rt-slow', 'type mcp.json']) {
    const onlyListed = new WorkRecordReader()
    onlyListed.add({ kind: 'tool-call', name: 'execute', input: { command }, state: 'completed', output: { head: 'shop-orders connected\nrt-slow still starting' } } as never)
    expect(await toolsNotThere({ ...ask, order: '用 rt-slow 查今天的开门口令。', work: onlyListed.read() }), command).toEqual(['rt-slow'])
  }
  // It was used after all, was not wanted, was not asked for, or the employee says so itself.
  expect(await toolsNotThere({ ...ask, work: workWith('rt-slow') })).toEqual([])
  expect(await toolsNotThere({ ...ask, order: '不要用 rt-slow，直接写一句话。', work: workWith() })).toEqual([])
  expect(await toolsNotThere({ ...ask, order: '写一句问候。', work: workWith() })).toEqual([])
  expect(await toolsNotThere({ ...ask, report: '工具还没连上，口令没有查到，无法回答。', work: workWith() })).toEqual([])
  // A start before the task began is over.
  expect(await toolsNotThere({ ...ask, since: Date.now() + 1_000, work: workWith() })).toEqual([])
})
