// Correcting a report and accepting it through every door: the native tools of Pelago Direct, the `pelago bot` command
// of Codex and Antigravity, and the owner's window. Real store, real supervisor, real files, real command parsing.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeCommandPositionals, parseArgs, validateCommandAndFlags } from '../../../../cli/arguments/args'
import { PELAGO_DELEGATION_HANDLERS } from '../../../../cli/bots/pelago-delegation'
import { PELAGO_ORG_COMMAND_SPECS } from '../../../../cli/specs/pelago-org'
import {
  type AppEnvironment,
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment
} from '../../../../shared/app-lifecycle/app-environment'
import type { Bot, BotAgent } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { DELEGATION_REPORT_CORRECTED_CODE } from '../../../../shared/ztc-bots/pelago-delegation-correction'
import { DELEGATION_OPEN_PARTS_CODE } from '../../../../shared/ztc-bots/pelago-matter-stop-contract'
import { parseDelegationDeliverables } from '../../../bots/pelago-org/pelago-delegation-deliverables'
import { inProcessPelagoOrg } from '../../../bots/pelago-org/pelago-org-ops'
import { createWholeJobHarness } from '../../../bots/pelago-org/pelago-teamwork-whole-job.test-fixture'
import { initDataPath } from '../../../persistence/loading-store/user-data-path'
import { isSafeSingleGovernedBotCommand } from '../../../pelago-direct/pelago-direct-bot-report-command'
import {
  actOnCollabDelegation,
  reportCollabDelegation
} from '../../../pelago-direct/pelago-direct-collab-delegation-ops'
import { executeDirectCollabTool } from '../../../pelago-direct/pelago-direct-collab-executor'
import type { RpcContext, RpcRequest } from '../core'
import { mapDispatcherError } from '../responses/dispatcher-error-response'
import { PELAGO_DELEGATION_METHODS } from './pelago-delegation-methods'

vi.mock('../../../bots/bot-turn-for', () => ({ botTurnFor: async () => 'owner' }))
const tokens = vi.hoisted(() => new Map<string, Bot>())
vi.mock('../../../bots/bot-of-caller', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  botOfToken: (_runtime: unknown, token: string | undefined) => {
    const bot = token ? tokens.get(token) : undefined
    return bot ? { kind: 'bot' as const, bot } : { kind: 'owner' as const }
  }
}))

type Harness = Awaited<ReturnType<typeof createWholeJobHarness>>
let h: Harness
/** Which employee works in which chat. */
const sessions = new Map<string, string>()
let before: AppEnvironment | null

async function open(agent: BotAgent): Promise<void> {
  h = await createWholeJobHarness({ agent })
  before = hasAppEnvironment() ? getAppEnvironment() : null
  setAppEnvironment({
    isPackaged: () => false,
    getPath: (name) => (name === 'userData' ? join(h.root, '.orca') : h.root),
    getAppPath: () => h.root,
    getVersion: () => '0.0.0-test',
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  initDataPath()
  tokens.clear()
  sessions.clear()
  for (const bot of h.bots) {
    tokens.set(`tok-${bot.id}`, bot)
  }
}
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(async () => {
  vi.restoreAllMocks()
  await h.dispose()
  if (before) {
    setAppEnvironment(before)
  }
})

const botOf = (id: string) => h.bots.find((bot) => bot.id === id)!
const stored = (id: string) => h.getStore().getDelegation(id)!

function runtimeOf() {
  return {
    bots: { list: () => h.bots, enabled: () => true },
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
    pelagoOrg: {
      supervisor: h.getSupervisor(),
      store: () => inProcessPelagoOrg(() => h.getStore()),
      armStallWatchdog: () => {},
      listDepartments: async () => h.departments
    },
    pelagoPipelines: {
      getBoundBotIdForSession: (id: string) =>
        [...sessions].find(([, sessionId]) => sessionId === id)?.[0] ?? null
    }
  } as never
}

/** The request as it crosses the wire: parsed by its schema, its error turned into the answer the caller reads. */
async function call(method: string, params: Record<string, unknown>, from: 'window' | string) {
  const found = PELAGO_DELEGATION_METHODS.find((entry) => entry.name === method)!
  const context = {
    runtime: runtimeOf(),
    caller: { kind: from === 'window' ? 'desktop' : 'local-cli' },
    callerScope: { kind: 'owner' }
  } as unknown as RpcContext
  const sent = from === 'window' ? params : { ...params, botToken: `tok-${from}`, callerSessionId: sessions.get(from) }
  try {
    const handler = found.handler as (params: unknown, context: RpcContext) => Promise<unknown>
    return { ok: true as const, result: await handler(found.params.parse(sent), context) }
  } catch (error) {
    return mapDispatcherError(
      { id: '1', method, params: sent } as unknown as RpcRequest,
      { runtimeId: 'test' } as never,
      error
    )
  }
}

/** What the employee reads, and whether it went through. */
async function asEmployee(
  bot: Bot,
  tool: 'delegation_report' | 'delegation_action',
  args: Record<string, unknown>,
  argv: string[]
): Promise<{ ok: boolean; text: string }> {
  if (bot.agent === 'pelago-direct') {
    const sessionId = sessions.get(bot.id)!
    const out = await executeDirectCollabTool(tool, args, {
      sessionId,
      initialBotId: bot.id,
      secrets: [],
      services: {
        reportDelegation: (_caller: unknown, input: Parameters<typeof reportCollabDelegation>[3]) =>
          reportCollabDelegation(runtimeOf(), bot, sessionId, input),
        actOnDelegation: (_caller: unknown, input: Parameters<typeof actOnCollabDelegation>[2]) =>
          actOnCollabDelegation(runtimeOf(), bot, input)
      } as never
    })
    return { ok: !out.isError, text: out.text }
  }
  const command = `pelago ${argv.map((part) => (/^[\w-]+$/.test(part) ? part : `"${part}"`)).join(' ')}`
  // None of these commands raises a sheet.
  expect(isSafeSingleGovernedBotCommand(command), command).toBe(true)
  const parsed = normalizeCommandPositionals(PELAGO_ORG_COMMAND_SPECS, parseArgs(argv))
  validateCommandAndFlags(PELAGO_ORG_COMMAND_SPECS, parsed)
  let text = ''
  vi.mocked(console.log).mockImplementation((line: unknown) => {
    text += String(line)
  })
  try {
    await PELAGO_DELEGATION_HANDLERS[tool === 'delegation_report' ? 'bot report' : 'bot delegation accept']!({
      flags: parsed.flags,
      client: {
        call: async (method: string, params: Record<string, unknown>) => {
          const answer = await call(method, params, bot.id)
          if (!answer.ok) {
            throw new Error(answer.error.message)
          }
          return answer
        }
      } as never,
      cwd: h.root,
      json: false,
      rawArgs: []
    })
    return { ok: true, text }
  } catch (error) {
    return { ok: false, text: String(error) }
  }
}

describe.each(['pelago-direct', 'codex', 'antigravity'] as BotAgent[])('on %s', (agent) => {
  it('an employee corrects its report, and a manager accepts the corrected one only after seeing it', async () => {
    await open(agent)
    const emp = botOf('emp1')
    const task = await h.getSupervisor().dispatch({
      issuerBot: botOf('lead'),
      issuerSessionId: 'home-lead',
      toBot: emp.name,
      title: 'Notice',
      body: 'Write one notice.'
    })
    const id = task.delegationId
    sessions.set('emp1', task.assigneeSessionId!)
    sessions.set('lead', 'home-lead')
    const home = h.botHome(emp)
    await mkdir(home, { recursive: true })
    const [wrong, right] = [join(home, 'notice.txt'), join(home, 'notice-2.txt')]
    await writeFile(wrong, 'one', 'utf8')
    await writeFile(right, 'two', 'utf8')
    const report = (summary: string, file: string, note?: string) =>
      asEmployee(
        emp,
        'delegation_report',
        { delegation_id: id, summary, deliverable_paths: [file], ...(note ? { correction_note: note } : {}) },
        ['bot', 'report', '--delegation', id, '--summary', summary, '--deliverables', file, ...(note ? ['--correction', note] : [])]
      )
    const accept = (version?: number) =>
      asEmployee(
        botOf('lead'),
        'delegation_action',
        { delegation_id: id, action: 'accept', ...(version ? { report_version: version } : {}) },
        ['bot', 'delegation', 'accept', '--id', id, ...(version ? ['--report-version', String(version)] : [])]
      )

    const first = await report('Done', wrong)
    expect(first.ok, first.text).toBe(true)
    expect((await report('Done', wrong)).text).toContain('Nothing was changed')
    const corrected = await report('Corrected, see the second file', right, 'wrong file named')
    expect(corrected).toMatchObject({ ok: true, text: expect.stringContaining('took the place of the earlier one') })
    expect(parseDelegationDeliverables(stored(id).resultJson).deliverablePaths.map((path) => path.endsWith('notice-2.txt'))).toEqual([true])
    expect(stored(id).revisionHistory?.[0]?.changeNote).toBe('wrong file named')

    const refused = await accept()
    expect(refused.ok).toBe(false)
    expect(refused.text).toContain('Corrected, see the second file')
    expect(stored(id).status).toBe('submitted')
    expect(await accept(2)).toMatchObject({ ok: true })
    expect(stored(id).status).toBe('accepted')
    const late = await report('Once more', right)
    expect(late.ok).toBe(false)
    expect(late.text).toContain('follow-up task')
  })

  it('a manager who accepts is told of parts that are still open, and says what becomes of them', async () => {
    await open(agent)
    const [lead, emp] = [botOf('lead'), botOf('emp1')]
    sessions.set('chief', 'home-chief')
    const handOut = async (issuer: Bot, chat: string, to: Bot, title: string) =>
      h.getSupervisor().dispatch({ issuerBot: issuer, issuerSessionId: chat, toBot: to.name, title, body: title })
    const whole = async (title: string) => {
      const top = await handOut(botOf('chief'), 'home-chief', lead, title)
      const part = await handOut(lead, top.assigneeSessionId!, emp, `${title} part`)
      await h.getSupervisor().report({ callerBot: lead, callerSessionId: top.assigneeSessionId!, delegationId: top.delegationId, summary: 'Ready' })
      return { top, part }
    }
    const accept = (id: string, choice?: string) =>
      asEmployee(
        botOf('chief'),
        'delegation_action',
        { delegation_id: id, action: 'accept', ...(choice ? { open_parts: choice } : {}) },
        ['bot', 'delegation', 'accept', '--id', id, ...(choice ? ['--open-parts', choice] : [])]
      )
    for (const [choice, left] of [['keep', 'in_progress'], ['stop', 'canceled']] as const) {
      const { top, part } = await whole(`Shop ${choice}`)
      const refused = await accept(top.delegationId)
      expect(refused.ok).toBe(false)
      expect(refused.text).toContain(`"Shop ${choice} part" (${emp.name}`)
      expect(refused.text).toContain(agent === 'pelago-direct' ? 'open_parts: "stop"' : '--open-parts stop')
      expect([stored(top.delegationId).status, stored(part.delegationId).status]).toEqual(['submitted', 'in_progress'])
      const accepted = await accept(top.delegationId, choice)
      expect(accepted.ok, accepted.text).toBe(true)
      expect([stored(top.delegationId).status, stored(part.delegationId).status]).toEqual(['accepted', left])
      expect(accepted.text.includes(`Shop ${choice} part`)).toBe(choice === 'stop')
    }
  })
})

it('shows the owner what a stop would reach, and answers a stop with what it reached', async () => {
  await open('antigravity')
  const [lead, emp] = [botOf('lead'), botOf('emp1')]
  const top = await h.getSupervisor().dispatch({ issuerBot: null, toBot: lead.name, title: 'Shop', body: 'B' })
  const part = await h.getSupervisor().dispatch({
    issuerBot: lead, issuerSessionId: top.assigneeSessionId, toBot: emp.name, title: 'Poster', body: 'B'
  })
  const { delegationId } = top
  const preview = await call('bots.delegation.stopPreview', { delegationId }, 'window')
  expect(preview).toMatchObject({ ok: true, result: { preview: { below: [{ kind: 'task', title: 'Poster', who: emp.name }] } } })
  sessions.set('emp1', part.assigneeSessionId!)
  expect(await call('bots.delegation.stopPreview', { delegationId }, 'emp1')).toMatchObject({ ok: false })
  const refused = await call('bots.delegation.action', { delegationId: part.delegationId, action: 'cancel', openParts: 'stop' }, 'window').catch(
    (error: unknown) => error
  )
  expect(refused).not.toMatchObject({ ok: true })
  const stopped = await call('bots.delegation.action', { delegationId, action: 'cancel' }, 'window')
  expect(stopped).toMatchObject({ ok: true, result: { stop: { stopped: [{ title: 'Poster' }], stillRunning: [] } } })
  expect([delegationId, part.delegationId].map((id) => stored(id).status)).toEqual(['canceled', 'canceled'])
})

it("answers the owner's click on a result with open parts with these parts, so that the window can ask", async () => {
  await open('antigravity')
  const [lead, emp] = [botOf('lead'), botOf('emp1')]
  const top = await h.getSupervisor().dispatch({ issuerBot: null, toBot: lead.name, title: 'Shop', body: 'B' })
  const part = await h.getSupervisor().dispatch({
    issuerBot: lead, issuerSessionId: top.assigneeSessionId, toBot: emp.name, title: 'Poster', body: 'B'
  })
  const { delegationId } = top
  await h.getSupervisor().report({ callerBot: lead, callerSessionId: top.assigneeSessionId!, delegationId, summary: 'Done' })
  const click = (openParts?: 'stop' | 'keep') =>
    call('bots.delegation.action', { delegationId, action: 'accept', ...(openParts ? { openParts } : {}) }, 'window')
  expect(await click()).toMatchObject({
    ok: false,
    error: { code: DELEGATION_OPEN_PARTS_CODE, data: { delegationId, parts: [{ id: part.delegationId, title: 'Poster', who: emp.name }] } }
  })
  expect(stored(delegationId).status).toBe('submitted')
  expect(await click('keep')).toMatchObject({ ok: true })
  expect([delegationId, part.delegationId].map((id) => stored(id).status)).toEqual(['accepted', part.status])
})

it("answers the owner's click on an older report with the new one", async () => {
  await open('antigravity')
  const task = await h.getSupervisor().dispatch({ issuerBot: null, toBot: botOf('emp1').name, title: 'T', body: 'B' })
  const report = (summary: string) =>
    h.getSupervisor().report({ callerBot: botOf('emp1'), callerSessionId: task.assigneeSessionId!, summary })
  await report('First')
  await report('Second')
  const click = (reportVersion?: number) =>
    call('bots.delegation.action', { delegationId: task.delegationId, action: 'accept', ...(reportVersion ? { reportVersion } : {}) }, 'window')
  const refused = await click()
  expect(refused).toMatchObject({ ok: false, error: { code: DELEGATION_REPORT_CORRECTED_CODE } })
  const data = (refused as { error: { data: { delegation: PelagoDelegationRecord } } }).error.data
  expect(data.delegation).toMatchObject({ delegationId: task.delegationId, summary: 'Second', status: 'submitted' })
  expect(data.delegation.revisionHistory).toHaveLength(1)
  expect(await click(2)).toMatchObject({ ok: true })
  expect(stored(task.delegationId).status).toBe('accepted')
})
