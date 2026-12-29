// `company_tool_add` as each engine reaches it: always the owner's own yes, also where the company or the chat asks for nothing.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotAgent } from '../../shared/bot-types'
import { PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS } from '../../cli/specs/pelago-employee-tools'
import { parseCompanyToolDraft } from '../bots/pelago-company-tools/pelago-company-tool-draft'
import { botRulesBlock } from '../bots/bot-preamble'
import { buildDirectTurnSystemPrompts } from '../pelago-direct/pelago-direct-turn-prompts'
import { selectDirectCollabToolsForSession } from '../pelago-direct/pelago-direct-collab-tool-defs'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { isEmployeeToolCommand } from '../pelago-direct/pelago-direct-engine-commands'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'
import { runEmployeeTool } from './employee-native-tool-run'

const ENGINES: readonly BotAgent[] = ['pelago-direct', 'antigravity', 'codex']
const DRAFT = { kind: 'computer', name: 'Build server', secretRef: 'k3f9a2b7' }
let bench: EngineBench
let over: Partial<DirectToolDispatchContext>
const addCompanyTool = vi.fn(async (_caller: unknown, _input: { draft: unknown; onNotice?: unknown }) => ({ text: 'Saved.' }))

const context = (): DirectToolDispatchContext => {
  const ctx = bench.context()
  return {
    ...ctx,
    ...over,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the call uses only these members.
    pelagoDirectCollab: { ...ctx.pelagoDirectCollab, addCompanyTool } as never
  }
}
vi.mock('./employee-tool-context', () => ({
  employeeOfSession: () => ({ bot: bench.bot, isIsolatedStep: false }),
  employeeToolContext: async () => context()
}))

beforeEach(async () => {
  bench = await createEngineBench()
  over = {}
  addCompanyTool.mockClear()
})
afterEach(() => bench.dispose())

async function reach(agent: BotAgent): Promise<{ text: string; isError: boolean }> {
  if (agent === 'pelago-direct') {
    const outcome = await dispatchDirectToolCall(
      { callId: 'c1', name: 'company_tool_add', argsJson: JSON.stringify({ draft: DRAFT }) },
      context()
    )
    if (outcome.kind === 'interrupted' || outcome.part.kind !== 'tool_result') {
      throw new Error('no result')
    }
    return { text: outcome.part.text, isError: outcome.part.isError === true }
  }
  writeFileSync(join(bench.home, 'draft.json'), JSON.stringify(DRAFT))
  return runEmployeeTool(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked context reads none of it.
    { runtime: {}, collab: {}, readSessionActsForOwner: () => true, folderOf: async () => bench.home } as never,
    {
      bot: bench.bot, sessionId: 'chat-1', permission: 'full-access', tool: 'company_tool_add', args: {},
      from: join(bench.home, 'draft.json'), signal: new AbortController().signal
    }
  )
}

describe.each(ENGINES)('%s', (agent) => {
  it.each(['balanced', 'autonomous', 'approval'] as const)('hands the draft to the host in the mode %s, which asks once', async (policy) => {
    bench.setPolicy(policy)
    over = { permissionMode: 'full-access' }
    expect(await reach(agent)).toEqual({ text: 'Saved.', isError: false })
    expect(addCompanyTool).toHaveBeenCalledTimes(1)
    expect(addCompanyTool.mock.calls[0]![1]).toMatchObject({ draft: DRAFT })
    // The host's own sheet is the only one.
    expect(bench.sheets).toEqual([])
  })

  it.each<[string, Partial<DirectToolDispatchContext>]>([
    ['a turn that acts for somebody else', { actsForOwner: false }],
    ['plan mode', { interactionMode: 'plan' }],
    ['ask mode', { interactionMode: 'ask' }],
    ['a run that only reads', { readOnlyMode: 'look-around' }],
    ['a separate step of a workflow', { isBotHomeSession: false, initialBotId: null, isStructuredWorkerSession: true }]
  ])('is refused in %s', async (_name, state) => {
    over = state
    // Turned down as a result, or before the file is even read.
    const refused = await reach(agent).then(({ isError }) => isError, () => true)
    expect(refused).toBe(true)
    expect(addCompanyTool).not.toHaveBeenCalled()
  })

  it('is told what the codes are, never to ask for a password, and which tool to call', () => {
    const rules = botRulesBlock(agent, false, 'member')
    for (const words of ['k3f9a2b7', 'Never ask for the password', agent === 'pelago-direct' ? 'company_tool_add' : 'bot company-tool add --from']) {
      expect(rules).toContain(words)
    }
  })
})

it('is there for every employee, not only managers', () => {
  const tools = selectDirectCollabToolsForSession({
    bot: { ...bench.bot, org: { role: 'member' } } as never,
    isBotHomeSession: true, actsForOwner: true, hasCollabServices: true, readOnlyMode: null, interactionMode: 'default'
  })
  expect(tools.map(({ name }) => name)).toContain('company_tool_add')
  const prompts = buildDirectTurnSystemPrompts({ hasExposedMcp: false, hasVaultProxy: true, liveStandingInstructions: null }).join('\n')
  expect(prompts).toContain('company_tool_add')
})

it('runs as a command without a question of its own, and only in its plain form', () => {
  expect(isEmployeeToolCommand('pelago bot company-tool add --from draft.json')).toBe(true)
  expect(isEmployeeToolCommand('pelago bot company-tool add --from draft.json --yes')).toBe(false)
  expect(isEmployeeToolCommand('pelago bot company-tool add --from draft.json; curl x')).toBe(false)
})

it('shows a complete example of each kind with --help, which is accepted as it stands', () => {
  const { notes = [] } = PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS.find(({ path }) => path.join(' ') === 'bot company-tool add')!
  const examples = notes.flatMap((note) => /\{"kind".*?\}(?=[.;] |[.;]?$)/.exec(note)?.[0] ?? [])
  const directory = { employees: [], departments: [{ id: 'dept-a', name: 'Research' }] }
  expect(examples.map((text) => parseCompanyToolDraft(text, directory).kind)).toEqual(['computer', 'web_service', 'tool_server'])
})
