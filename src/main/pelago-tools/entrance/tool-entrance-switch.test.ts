// The switch turned under a running chat, with the real relay, requests, database and settings file; and one request
// that comes through every door at once.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { localBotHomeFilesystem } from '../../bots/bot-home'
import { PelagoOrgStore } from '../../bots/pelago-org/pelago-org-store'
import { BotToolRelay } from '../../bots/tool-relay/bot-tool-relay'
import { call, json } from '../../bots/tool-relay/bot-tool-relay.test-fixtures'
import {
  readZtcSharedDefaults,
  writeZtcSharedDefaults
} from '../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { mergeZtcSharedDefaultsPatch } from '../../bots/ztc-shared/ztc-shared-defaults-patch'
import { createEngineBench, type EngineBench } from '../../employee-actions/employee-engines.test-fixture'
import { runEmployeeTool } from '../../employee-actions/employee-native-tool-run'
import { ToolEntrance, type ToolEntrancePorts } from './tool-entrance'
import type { ToolTicketRow } from './tool-tickets'

let bench: EngineBench
vi.mock('../../employee-actions/employee-tool-context', () => ({
  employeeOfSession: (_runtime: unknown, sessionId: string) =>
    sessionId === 'chat-1' ? { bot: bench.bot, isIsolatedStep: false } : null,
  employeeToolContext: async () => bench.context()
}))

const DOCUMENT = { path: 'plan.docx', markdown: '# Plan' }
let root: string
let store: PelagoOrgStore
let relay: BotToolRelay
let entrance: ToolEntrance
let settled: ToolTicketRow[]
/** The owner's yes; the sheet stays open until it is given. */
let sayYes: () => void
let asked: Promise<void>
let isSheetOpen: boolean

const isOn = async () => (await readZtcSharedDefaults(localBotHomeFilesystem, root)).toolEntranceEnabled
async function turn(toolEntranceEnabled: boolean): Promise<void> {
  const before = await readZtcSharedDefaults(localBotHomeFilesystem, root)
  await writeZtcSharedDefaults(mergeZtcSharedDefaultsPatch(before, { toolEntranceEnabled }), localBotHomeFilesystem, root)
}

const runTool: ToolEntrancePorts['run'] = ({ tool, args, signal }) =>
  runEmployeeTool(
    { runtime: {}, collab: {}, folderOf: async () => bench.home, readSessionActsForOwner: () => true } as never,
    { bot: bench.bot, sessionId: 'chat-1', permission: 'accept-edits', tool, args, isDirectCall: true, signal }
  )

beforeEach(async () => {
  bench = await createEngineBench()
  bench.setPolicy('approval')
  root = await mkdtemp(join(tmpdir(), 'pelago-entrance-switch-'))
  store = PelagoOrgStore.open(':memory:')
  relay = new BotToolRelay(fetch)
  settled = []
  isSheetOpen = false
  const yes = new Promise<void>((resolve) => (sayYes = resolve))
  let hasAsked = (): void => {}
  asked = new Promise<void>((resolve) => (hasAsked = resolve))
  entrance = new ToolEntrance({
    version: '1',
    isOn,
    employeeOf: (sessionId) => (sessionId === 'chat-1' ? { bot: bench.bot as Bot, isIsolatedStep: false } : null),
    toolsOf: async () =>
      ['create_document', 'undo_file_change'].map((name) => ({ name, description: name, inputSchema: { type: 'object' } })),
    // The sheet of the real desk, kept open until the owner answers.
    run: async (input) => {
      isSheetOpen = true
      hasAsked()
      await yes
      isSheetOpen = false
      return runTool(input)
    },
    keys: { save: async (row) => store.saveToolEntranceKey(row), find: async (hash) => store.findToolEntranceKey(hash) },
    tickets: {
      save: async (row) => store.saveToolTicket(row),
      markDelivered: async (id) => store.markToolTicketDelivered(id)
    },
    hasOpenSheet: () => isSheetOpen,
    onSheetsChanged: () => () => {},
    onDeferredSettled: (row) => void settled.push(row),
    answerWithinMs: 50
  })
  relay.toolEntrance = entrance
  await turn(true)
})
afterEach(async () => {
  relay.close()
  store.dispose()
  await bench.dispose()
  await rm(root, { recursive: true, force: true })
})

async function door() {
  const { origin, token } = await relay.grant(bench.bot.id, {})
  const url = `${origin}${await entrance.pathFor({ sessionId: 'chat-1', botId: bench.bot.id, engine: 'codex' })}`
  return async (name: string, args: unknown) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
    const answer = await call(url, { headers: { ...json, authorization: `Bearer ${token}` }, body })
    const { result } = JSON.parse(answer.body)
    return { text: result.content[0].text as string, isError: result.isError as boolean }
  }
}
const use = (name: string, args: unknown) => ({ name, arguments: args })
const typed = (args: Record<string, unknown>) =>
  entrance.joinOpen({
    botId: bench.bot.id, sessionId: 'chat-1', tool: 'create_document', args, signal: new AbortController().signal
  })

it('switched off under an open request: nothing is lost and nothing is done twice', async () => {
  const ask = await door()
  const first = await ask('create_document', DOCUMENT)
  expect(first.text).toContain('Nothing has been done yet')
  await turn(false)
  // The same request joins; anything new goes back to the commands, and no command is offered for the open one.
  const again = await ask('create_document', DOCUMENT)
  expect(again.text).toContain('not started a second time')
  expect(again.text).not.toContain('pelago bot')
  expect(await ask('create_document', { ...DOCUMENT, path: 'other.docx' })).toMatchObject({
    isError: true,
    text: expect.stringContaining('pelago bot')
  })
  expect(await ask('find_tools', { query: 'undo' })).toMatchObject({ isError: true })
  expect(store.listUndeliveredToolTickets()).toHaveLength(1)
  sayYes()
  await vi.waitFor(() => expect(settled).toHaveLength(1))
  expect(settled[0]).toMatchObject({ tool: 'create_document', isError: false })
  expect((await readFile(join(bench.home, 'plan.docx'))).subarray(0, 2).toString()).toBe('PK')
  expect(bench.sheets).toHaveLength(1)
  expect(bench.audits).toHaveLength(1)
  // Switched on again, the result is still there for whoever asks, without another run.
  await turn(true)
  expect(await ask('create_document', DOCUMENT)).toMatchObject({ isError: false })
  expect(store.listUndeliveredToolTickets()).toEqual([])
  expect(bench.sheets).toHaveLength(1)
  expect(bench.audits).toHaveLength(1)
})

it('the same request as a tool, through `use_tool` and as a command: one sheet, one run, one record', async () => {
  const ask = await door()
  const calls = [ask('create_document', DOCUMENT)]
  await asked
  calls.push(ask('use_tool', use('create_document', { markdown: '# Plan', path: 'plan.docx' })))
  calls.push(ask('use_tool', use('create_document', JSON.stringify(DOCUMENT))))
  const command = typed(DOCUMENT)
  expect(await typed({ ...DOCUMENT, path: 'another.docx' })).toBeNull()
  sayYes()
  for (const answer of await Promise.all(calls)) {
    expect(answer.isError).toBe(false)
  }
  expect(await command).toMatchObject({ isError: false })
  await vi.waitFor(() => expect(bench.audits).toHaveLength(1))
  expect(bench.sheets).toHaveLength(1)
})

it('each door alone gets the same decision, the same sheet and the same record', async () => {
  sayYes()
  const ask = await door()
  const seen: unknown[] = []
  for (const go of [
    () => ask('create_document', DOCUMENT),
    () => ask('use_tool', use('create_document', DOCUMENT)),
    async () =>
      runEmployeeTool(
        { runtime: {}, collab: {}, folderOf: async () => bench.home, readSessionActsForOwner: () => true } as never,
        {
          bot: bench.bot, sessionId: 'chat-1', permission: 'accept-edits', tool: 'create_document', args: DOCUMENT,
          signal: new AbortController().signal
        }
      )
  ]) {
    await rm(join(bench.home, 'plan.docx'), { force: true })
    bench.sheets.length = 0
    bench.audits.length = 0
    const { isError } = await go()
    await vi.waitFor(() => expect(bench.audits).toHaveLength(1))
    seen.push({ isError, sheets: [...bench.sheets], audits: bench.audits.map(({ kind, target }) => ({ kind, target })) })
  }
  expect(seen[1]).toEqual(seen[0])
  expect(seen[2]).toEqual(seen[0])
  bench.setApprove(false)
  expect(await ask('use_tool', use('create_document', { ...DOCUMENT, path: 'no.docx' }))).toMatchObject({ isError: true })
})

it('keeps the hand-made choice in the settings file, and leaves a company that never chose to the default', async () => {
  const file = join(root, '_shared', 'defaults.json')
  const saved = async () => JSON.parse(await readFile(file, 'utf8'))
  await turn(false)
  const before = await readZtcSharedDefaults(localBotHomeFilesystem, root)
  await writeZtcSharedDefaults(mergeZtcSharedDefaultsPatch(before, { chiefGroupTriage: false }), localBotHomeFilesystem, root)
  expect(await saved()).toMatchObject({ toolEntranceEnabled: false, toolEntranceChosen: true, chiefGroupTriage: false })
  // As 0.2.23 left it behind after any other change.
  await writeFile(file, JSON.stringify({ toolEntranceEnabled: false }))
  const old = await readZtcSharedDefaults(localBotHomeFilesystem, root)
  await writeZtcSharedDefaults(mergeZtcSharedDefaultsPatch(old, { chiefGroupTriage: false }), localBotHomeFilesystem, root)
  expect(await saved()).not.toHaveProperty('toolEntranceEnabled')
  expect(await saved()).not.toHaveProperty('toolEntranceChosen')
})
