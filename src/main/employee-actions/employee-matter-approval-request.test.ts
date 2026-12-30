// Cross-engine parity tests for D1 `approval_request` across Pelago Direct, Antigravity, and Codex.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotAgent } from '../../shared/bot-types'
import { botRulesBlock } from '../bots/bot-preamble'
import { selectDirectCollabToolsForSession } from '../pelago-direct/pelago-direct-collab-tool-defs'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { isEmployeeToolCommand } from '../pelago-direct/pelago-direct-engine-commands'
import { buildDirectTurnSystemPrompts } from '../pelago-direct/pelago-direct-turn-prompts'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'
import { runEmployeeTool } from './employee-native-tool-run'

const ENGINES: readonly BotAgent[] = ['pelago-direct', 'antigravity', 'codex']
let bench: EngineBench
let over: Partial<DirectToolDispatchContext>
const requestMatterApproval = vi.fn(
  async (_caller: unknown, input: { kind: string; what: string; why: string }) => ({
    text: `Approved ${input.kind}:${input.what}`
  })
)

const context = (): DirectToolDispatchContext => {
  const ctx = bench.context()
  return {
    ...ctx,
    ...over,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: tests inspect only this collab hook.
    pelagoDirectCollab: { ...ctx.pelagoDirectCollab, requestMatterApproval } as never
  }
}

vi.mock('./employee-tool-context', () => ({
  employeeOfSession: () => ({ bot: bench.bot, isIsolatedStep: false }),
  employeeToolContext: async () => context()
}))

beforeEach(async () => {
  bench = await createEngineBench()
  over = {}
  requestMatterApproval.mockClear()
})
afterEach(() => bench.dispose())

async function invoke(
  agent: BotAgent,
  args: { kind: string; what: string; why: string }
): Promise<{ text: string; isError: boolean }> {
  if (agent === 'pelago-direct') {
    const outcome = await dispatchDirectToolCall(
      { callId: 'c1', name: 'approval_request', argsJson: JSON.stringify(args) },
      context()
    )
    if (outcome.kind === 'interrupted' || outcome.part.kind !== 'tool_result') {
      throw new Error('no result')
    }
    return { text: outcome.part.text, isError: outcome.part.isError === true }
  }
  return runEmployeeTool(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: mocked context ignores runtime.
    { runtime: {}, collab: {}, readSessionActsForOwner: () => true, folderOf: async () => bench.home } as never,
    {
      bot: bench.bot,
      sessionId: 'chat-1',
      permission: 'full-access',
      tool: 'approval_request',
      args,
      signal: new AbortController().signal
    }
  )
}

describe.each(ENGINES)('approval_request on %s', (agent) => {
  it.each(['balanced', 'autonomous', 'approval'] as const)(
    'reaches the same host request handler in %s mode with identical args',
    async (policy) => {
      bench.setPolicy(policy)
      const args = { kind: 'use-tool', what: 'web', why: 'Check official tariff table' }
      expect(await invoke(agent, args)).toEqual({ text: 'Approved use-tool:web', isError: false })
      expect(requestMatterApproval).toHaveBeenCalledTimes(1)
      expect(requestMatterApproval.mock.calls[0]![1]).toMatchObject(args)
      expect(bench.sheets).toEqual([])
    }
  )

  it.each<[string, Partial<DirectToolDispatchContext>]>([
    ['non-owner external trigger turn', { actsForOwner: false }],
    ['look-around mode', { readOnlyMode: 'look-around' }],
    ['reply-only mode', { readOnlyMode: 'reply-only' }],
    ['plan mode', { interactionMode: 'plan' }],
    ['ask mode', { interactionMode: 'ask' }]
  ])('is refused in %s', async (_label, state) => {
    over = state
    const out = await invoke(agent, { kind: 'skip-step', what: 'grounding', why: 'rush' })
    expect(out.isError).toBe(true)
    expect(requestMatterApproval).not.toHaveBeenCalled()
  })

  it('documents the right invocation in engine preamble rules', () => {
    const rules = botRulesBlock(agent, false, 'member')
    if (agent === 'pelago-direct') {
      expect(rules).toContain('approval_request')
      expect(rules).not.toContain('bot approval request')
    } else {
      expect(rules).toContain('bot approval request --kind skip-step|use-tool')
    }
  })
})

it('is available to every employee and workspace-bound pipeline personas', () => {
  const memberTools = selectDirectCollabToolsForSession({
    bot: { ...bench.bot, org: { role: 'member' } } as never,
    isBotHomeSession: true,
    actsForOwner: true,
    hasCollabServices: true,
    readOnlyMode: null,
    interactionMode: 'default'
  })
  expect(memberTools.map((t) => t.name)).toEqual(
    expect.arrayContaining(['approval_request', 'model_runs', 'model_stop'])
  )

  const personaTools = selectDirectCollabToolsForSession({
    bot: { ...bench.bot, org: { role: 'member' } } as never,
    isBotHomeSession: false,
    hasBoundPersona: true,
    actsForOwner: true,
    hasCollabServices: true,
    readOnlyMode: null,
    interactionMode: 'default'
  })
  expect(personaTools.map((t) => t.name)).toEqual(
    expect.arrayContaining(['approval_request', 'model_runs', 'model_stop'])
  )

  const prompts = buildDirectTurnSystemPrompts({
    hasExposedMcp: false,
    liveStandingInstructions: null
  }).join('\n')
  expect(prompts).toContain('approval_request')
  expect(prompts).toContain('model_runs')
  expect(prompts).toContain('model_stop')
})

it('allows only clean pelago bot approval request CLI invocations', () => {
  expect(
    isEmployeeToolCommand('pelago bot approval request --kind skip-step --what grounding --why "draft"')
  ).toBe(true)
  expect(
    isEmployeeToolCommand('pelago bot approval request --kind use-tool --what web --why "lookup"; rm -rf /')
  ).toBe(false)
})
