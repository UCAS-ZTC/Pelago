// Who may see and answer workflow plans over RPC, that an employee's save becomes a plan, what an employee may do
// with a run they started, and that a wrong field is named.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoPipelineDefinition, PelagoPipelineRun } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineUpsertParams } from '../../../../shared/ztc-bots/pelago-pipeline-rpc-params'
import { smallestPipelineDefinition, WORKFLOW_PLAN_EXAMPLE } from '../../../../shared/ztc-bots/pelago-workflow-examples'
import { PELAGO_WORKFLOW_DRAFT_METHODS } from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { PelagoPipelineEngine } from '../../../bots/pelago-pipelines/pelago-pipeline-engine'
import { inProcessPelagoPipelines } from '../../../bots/pelago-pipelines/pelago-pipelines-ops'
import { PelagoPipelinesStore } from '../../../bots/pelago-pipelines/pelago-pipelines-store'
import { setRuntimeDesktopSurface } from '../../construction/runtime-desktop-surface'
import type { RpcContext } from '../core'

type Caller = { isOwner: boolean; provenance: string; actsForOwner: boolean; callerBot: Bot | null; callerBotId: string | null; verifiedSessionId: string | null }
const who = vi.hoisted((): { caller: unknown } => ({ caller: null }))
vi.mock('./pelago-pipeline-caller-provenance', () => ({ resolveRunCallerProvenance: async () => who.caller }))
vi.mock('../../../bots/pelago-org/pelago-governance-runtime-auth', () => ({
  isLocalHumanCliCaller: () => false,
  resolveCallerBotFromRpc: () => {
    const { isOwner, callerBot, verifiedSessionId } = who.caller as Caller
    return { isAgent: !isOwner, callerBot, verifiedSessionId: verifiedSessionId ?? undefined }
  },
  authorizePelagoGovernance: async () => {
    const { isOwner, callerBot } = who.caller as Caller
    return isOwner
      ? { verdict: 'allow', actorKind: 'owner', actorBot: null, authorizedByBotId: null, delegationId: null }
      : { verdict: 'allow', actorKind: 'bot', actorBot: callerBot, authorizedByBotId: null, delegationId: null }
  }
}))
vi.mock('../../orca-chat-card', () => ({ appendOrcaChatCard: async () => true }))
vi.mock('../../../bots/ztc-shared/ztc-shared-defaults-and-skills', async (original) => ({
  ...(await original<object>()),
  readZtcSharedDefaults: async () => ({ governancePolicy: 'balanced' })
}))

import { describeFieldErrors } from './pelago-pipeline-field-errors'
import { PELAGO_PIPELINE_METHODS } from './pelago-pipeline-methods'

const chief = { id: 'chief', name: 'Alice', agent: 'pelago-direct', org: { role: 'chief' } } as unknown as Bot
const bob = { id: 'bob', name: 'Bob', agent: 'pelago-direct', org: { role: 'member' } } as unknown as Bot
const OWNER: Caller = { isOwner: true, provenance: 'owner', actsForOwner: true, callerBot: null, callerBotId: null, verifiedSessionId: null }
const as = (bot: Bot, over: Partial<Caller> = {}): Caller => ({
  isOwner: false,
  provenance: 'owner',
  actsForOwner: true,
  callerBot: bot,
  callerBotId: bot.id,
  verifiedSessionId: `chat-${bot.id}`,
  ...over
})

let store: PelagoPipelinesStore
let engine: PelagoPipelineEngine
let context: RpcContext
let release: () => void
const proposals = vi.fn()
const call = (name: string, params: object) =>
  PELAGO_PIPELINE_METHODS.find((method) => method.name === name)!.handler(params as never, context) as Promise<Record<string, never>>

beforeEach(() => {
  setRuntimeDesktopSurface({ hasWindow: () => true } as never)
  store = PelagoPipelinesStore.open(':memory:')
  proposals.mockClear()
  const remote = inProcessPelagoPipelines(() => store)
  const held = new Promise<void>((resolve) => (release = resolve))
  engine = new PelagoPipelineEngine({
    store: () => remote,
    executeAgentStep: async (ctx, node) => {
      if (node.title === 'Held') {
        ctx.signal.throwIfAborted()
        await Promise.race([
          held,
          new Promise((_resolve, reject) => ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason)))
        ])
      }
      return {
        executionMode: 'delegation', botId: 'chief', modelUsed: 'm', sessionId: null, delegationId: null,
        output: { summary: 'A friendly sentence.' }, artifactIds: [], verification: null, costUsd: 0
      }
    },
    evaluateGate: async () => ({ gateKind: 'json_path', passed: true, reason: 'ok', evaluatedAt: 1 }),
    applySinks: async () => [],
    emitEvent: async () => undefined,
    notifyChanged: () => undefined
  })
  context = {
    caller: { kind: 'desktop' },
    runtime: {
      bots: { list: () => [chief, bob] },
      store: { getSettings: () => ({ uiLanguage: 'en' }) },
      listAutomationRuns: () => [],
      pelagoOrg: {
        listDepartments: async () => [],
        findActiveDelegationForSession: async () => null,
        recordAudit: async () => undefined,
        createProposal: proposals
      },
      pelagoA2a: { isPipelineExposed: async () => false },
      ztcEvents: { engine: { listRules: async () => [] } },
      pelagoPipelines: {
        engine,
        store: () => remote,
        listDefinitions: () => remote.listDefinitions(false),
        listDrafts: () => remote.listDrafts(),
        getDraft: (id: string) => remote.getDraft(id),
        getRun: (id: string) => remote.getRun(id),
        getDefinitionForRun: (id: string) => remote.getDefinitionForRun(id),
        hasActivePipelinesForSession: () => false,
        syncSchedule: async () => undefined,
        scheduler: { getNextRunAt: () => null }
      },
      notifyBotsChanged: () => undefined
    }
  } as unknown as RpcContext
})
afterEach(() => {
  release()
  setRuntimeDesktopSurface(null)
  store.dispose()
})

describe('plans over RPC', () => {
  it('serves every method the shared shape names', () => {
    const names = PELAGO_PIPELINE_METHODS.map((method) => method.name as string)
    for (const name of Object.values(PELAGO_WORKFLOW_DRAFT_METHODS)) {
      expect(names).toContain(name)
    }
  })

  it('takes the plan the command prints as an example, and shows it to its owner and its employee only', async () => {
    who.caller = as(chief)
    const made = await call('pelago.pipelines.drafts.create', { plan: WORKFLOW_PLAN_EXAMPLE })
    expect(made).toMatchObject({ draft: { revision: 1, sessionId: 'chat-chief' }, text: expect.stringContaining('bot pipeline confirm') })
    const { pipelineId } = made.draft as { pipelineId: string }
    expect((await call('pelago.pipelines.drafts.list', {})).drafts).toHaveLength(1)
    who.caller = as(bob)
    expect((await call('pelago.pipelines.drafts.list', {})).drafts).toEqual([])
    expect(await call('pelago.pipelines.drafts.get', { pipelineId })).toEqual({ draft: null })
    who.caller = OWNER
    expect((await call('pelago.pipelines.drafts.get', { pipelineId })).draft).toMatchObject({ pipelineId, name: 'Morning news brief' })

    expect(await call('pelago.pipelines.drafts.trial', { pipelineId, revision: 1 })).toEqual({ runId: expect.stringMatching(/^prun_/) })
    expect(await call('pelago.pipelines.drafts.confirm', { pipelineId, revision: 1 })).toMatchObject({ pipeline: { pipelineId, version: 1, enabled: true } })
    await expect(call('pelago.pipelines.drafts.discard', { pipelineId, revision: 1 })).rejects.toThrow('[plan_gone]')
  })

  it('refuses a plan from a turn that does not act for the owner', async () => {
    who.caller = as(chief, { actsForOwner: false })
    await expect(call('pelago.pipelines.drafts.create', { plan: WORKFLOW_PLAN_EXAMPLE })).rejects.toThrow(/acts for the owner/)
    expect(await call('pelago.pipelines.drafts.list', {})).toEqual({ drafts: [] })
  })

  it('makes a plan of what an employee saves as a definition, and saves the owner\u2019s at once', async () => {
    who.caller = OWNER
    const definition = { ...smallestPipelineDefinition('chief'), pipelineId: 'pipe_note' }
    expect(await call('pelago.pipelines.upsert', definition)).toMatchObject({ proposed: false, pipeline: { version: 1, maxDurationMs: null } })
    who.caller = as(chief)
    const saved = await call('pelago.pipelines.upsert', { ...definition, name: 'Longer note' })
    expect(saved).toMatchObject({ proposed: true, pipeline: null, draft: { revision: 1, replacesVersion: 1, plan: { steps: [{ employeeName: 'Alice', task: 'Write one friendly sentence about today.' }] } } })
    expect(await call('pelago.pipelines.schedule.set', { pipelineId: 'pipe_note', schedule: { enabled: true, cron: '0 9 * * *' } })).toMatchObject({
      proposed: true,
      draft: { revision: 2, plan: { schedule: { cron: '0 9 * * *' } } }
    })
    expect(store.getDefinition('pipe_note')).toMatchObject({ name: 'Short note', version: 1, schedule: null })
    expect(proposals).not.toHaveBeenCalled()
  })
})

describe('the smallest definition the help shows', () => {
  it('passes the real checks and runs', async () => {
    const parsed = PelagoPipelineUpsertParams.parse(smallestPipelineDefinition('chief'))
    who.caller = OWNER
    const { pipeline } = (await call('pelago.pipelines.upsert', parsed)) as unknown as { pipeline: PelagoPipelineDefinition }
    const { run } = (await call('pelago.pipelines.run', { pipelineId: pipeline.pipelineId })) as unknown as { run: PelagoPipelineRun }
    expect((await engine.waitForRun(run.runId))?.status).toBe('completed')
  })

  it.each([
    ['a missing prompt', { promptTemplate: undefined }, 'rootNode.steps[0].promptTemplate: is missing (expected string)'],
    ['a wrong mode', { executionMode: 'fast' }, 'rootNode.steps[0].executionMode: '],
    ['an unknown field', { prompt: 'x' }, 'rootNode.steps[0]: has unknown fields: prompt']
  ])('names the field for %s', (_name, over, words) => {
    const definition = smallestPipelineDefinition('chief')
    Object.assign(definition.rootNode.steps[0]!, over)
    const { error } = PelagoPipelineUpsertParams.safeParse(definition)
    expect(describeFieldErrors(error!)).toContain(words)
  })
})

describe('a run an employee started', () => {
  const start = async (over: object) => {
    const definition = smallestPipelineDefinition('chief')
    definition.rootNode.steps[0]!.title = 'Held'
    who.caller = OWNER
    await call('pelago.pipelines.upsert', { ...definition, pipelineId: 'pipe_held' })
    return (await engine.startRun({ pipelineId: 'pipe_held', triggerKind: 'bot', provenance: 'owner', actsForOwner: true, initiatedByBotId: 'chief', ...over })).runId
  }

  it('is theirs to pause, go on with and cancel, without the owner', async () => {
    const runId = await start({})
    who.caller = as(chief)
    expect(await call('pelago.pipelines.runs.pause', { runId, interrupt: true })).toMatchObject({ run: { status: 'input-required' } })
    expect(await call('pelago.pipelines.runs.resume', { runId })).toMatchObject({ run: { status: 'working' } })
    expect(await call('pelago.pipelines.runs.cancel', { runId })).toMatchObject({ run: { status: 'canceled', errorMessage: 'Canceled by Alice.' } })
    await expect(call('pelago.pipelines.runs.resume', { runId })).rejects.toThrow(/Start a new run/)
  })

  it.each([
    ['somebody else\u2019s', {}, as(bob)],
    ['the owner\u2019s', { triggerKind: 'owner', initiatedByBotId: null }, as(chief)],
    ['the clock\u2019s, though it runs in their name', { triggerKind: 'schedule' }, as(chief)],
    ['their own, from an outside turn', {}, as(chief, { actsForOwner: false })]
  ])('leaves %s to the owner', async (_name, over, caller) => {
    const runId = await start(over)
    who.caller = caller
    for (const control of ['pause', 'resume', 'cancel']) {
      await expect(call(`pelago.pipelines.runs.${control}`, { runId })).rejects.toThrow(/Only the owner can/)
    }
  })

  it('does not let them answer for the owner by going on', async () => {
    const runId = await start({})
    await engine.pauseRun(runId, true)
    who.caller = as(chief)
    store.updateRunState(runId, ['input-required'], { pausedReason: 'gate_escalated' })
    await expect(call('pelago.pipelines.runs.resume', { runId })).rejects.toThrow(/waits for the owner/)
    store.updateRunState(runId, ['input-required'], { status: 'failed', errorMessage: 'Gate rejected by owner.' })
    await expect(call('pelago.pipelines.runs.resume', { runId })).rejects.toThrow(/waits for the owner/)
  })
})
