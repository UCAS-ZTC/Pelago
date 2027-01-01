// A step gets the employee's normal tools whenever the run may use them, enough time for them, and an answer
// that survives the data block employees close with.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineNode,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  fittingPipelineDurationMs,
  pipelineStepTimedOutText
} from '../../../shared/ztc-bots/pelago-pipeline-step-mode'

const taken = vi.hoisted((): { path: string; timeoutMs: number }[] => [])
vi.mock('./pelago-pipeline-delegation-step', () => ({
  executeDelegationPipelineStep: async (args: { timeoutMs: number }) => {
    taken.push({ path: 'tools', timeoutMs: args.timeoutMs })
    return { output: {}, artifactIds: [], costUsd: 0 }
  }
}))
vi.mock('./pelago-pipeline-direct-step', () => ({
  tryExecuteDirectHttpPipelineStep: async (args: { timeoutMs: number }) => {
    taken.push({ path: 'text', timeoutMs: args.timeoutMs })
    return { output: {}, artifactIds: [], costUsd: 0 }
  }
}))
vi.mock('../pelago-model-routing/pelago-layered-budget', () => ({
  evaluateLayeredBotBudgetStatus: async () => ({ hardLocked: false, reasons: [] })
}))

import { outputOfChatAnswer } from './pelago-pipeline-chat-answer'
import { executePipelineAgentStep } from './pelago-pipeline-step-driver'
import { PIPELINES_SCHEMA_VERSION } from './pelago-pipelines-database'
import { PelagoPipelinesStore } from './pelago-pipelines-store'

const MINUTE = 60_000
const run = (over: Partial<PelagoPipelineRun> = {}, cursor: object = {}): PelagoPipelineRun =>
  ({
    runId: 'r1',
    triggerKind: 'owner',
    provenance: 'owner',
    actsForOwner: true,
    dryRunSinks: false,
    initiatedByBotId: null,
    modelOverrides: [],
    cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 0, ...cursor },
    ...over
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the driver reads only these fields.
  }) as PelagoPipelineRun
const step = (over: Partial<PelagoPipelineAgentStepNode> = {}): PelagoPipelineAgentStepNode => ({
  id: 's1',
  kind: 'agent_step',
  title: 'Look up news',
  botTarget: 'bot-1',
  promptTemplate: 'Go',
  ...over
})

async function pathOf(theRun: PelagoPipelineRun, node: PelagoPipelineAgentStepNode) {
  taken.length = 0
  await executePipelineAgentStep({
    runtime: {
      bots: { list: () => [{ id: 'bot-1', name: 'Wang', agent: 'pelago-direct', folder: 'w' }] },
      pelagoOrg: { listDepartmentsCached: () => [], listDepartments: async () => [] }
    } as never,
    run: theRun,
    node,
    stepExecId: 'p1',
    evalRoot: {},
    departments: [],
    signal: new AbortController().signal,
    onSessionBound: async () => undefined,
    waitForSessionTurn: async () => ({ ok: true, text: '', structuredResult: null })
  })
  return taken[0]
}

describe('whether a step works with tools', () => {
  it.each([
    ['nothing said, for the owner', run(), step(), 'tools', 20],
    ['auto, for the owner', run(), step({ executionMode: 'auto' }), 'tools', 20],
    ['by the clock', run({ triggerKind: 'schedule', initiatedByBotId: 'bot-1' }), step(), 'tools', 20],
    ['with a time of its own', run(), step({ timeoutMs: 5 * MINUTE }), 'tools', 5],
    ['direct_http is text only', run(), step({ executionMode: 'direct_http' }), 'text', 3],
    ['without the employee behind it', run(), step({ personaMode: 'stateless' }), 'text', 3],
    ['from outside', run({ actsForOwner: false, triggerKind: 'a2a' }), step(), 'text', 3],
    ['from an event nobody vouched for', run({ triggerKind: 'event' }), step(), 'text', 3],
    ['in a replay that leaves no trace', run({ dryRunSinks: true }), step(), 'text', 3]
  ] as const)('%s', async (_name, theRun, node, path, minutes) => {
    expect(await pathOf(theRun, node)).toEqual({ path, timeoutMs: minutes * MINUTE })
  })
})

describe('how long a workflow may take when nobody said', () => {
  const root = (steps: PelagoPipelineNode[]) => ({ id: 'root', kind: 'sequence' as const, steps })
  it('leaves room for each step and its rework, and keeps text-only ones short', () => {
    expect(fittingPipelineDurationMs(root([step()]))).toBe(30 * MINUTE)
    expect(fittingPipelineDurationMs(root([step(), step({ id: 's2' })]))).toBe(60 * MINUTE)
    expect(fittingPipelineDurationMs(root([step({ executionMode: 'direct_http' })]))).toBe(10 * MINUTE)
    const loop: PelagoPipelineNode = {
      id: 'l',
      kind: 'loop',
      title: 'Check',
      body: [step(), step({ id: 's2' })],
      maxIterations: 3,
      onExhausted: 'escalate'
    }
    expect(fittingPipelineDurationMs(root([loop]))).toBe(120 * MINUTE)
  })

  it('says in minutes that a step ran out of time, and that the finished ones are kept', () => {
    expect(pipelineStepTimedOutText('Look up news', 20 * MINUTE)).toBe(
      'Step "Look up news" timed out: it was not finished after 20 minutes. The finished steps are kept, so the run can go on from this step.'
    )
  })
})

describe('an answer that comes from a chat', () => {
  const block = '```orca-result\n{"status":"ok","summary":"Report written"}\n```'
  it('hands on the text itself, not the note about it', () => {
    const out = outputOfChatAnswer(`Three news today.\n\n${block}`, { status: 'ok', summary: 'Report written' }, 'text')
    expect(out).toMatchObject({ status: 'ok', summary: 'Three news today.', text: 'Three news today.' })
  })
  it('finds the asked-for JSON next to the closing data', () => {
    const answer = `{"passed": false, "feedback": "Link 2 is dead"}\n\n${block}`
    expect(outputOfChatAnswer(answer, { status: 'ok', summary: 'Checked' }, 'json')).toMatchObject({
      passed: false,
      feedback: 'Link 2 is dead'
    })
    expect(outputOfChatAnswer('```json\n{"passed": true}\n```', null, 'json')).toMatchObject({ passed: true })
  })
  it('falls back to the data when there is nothing else', () => {
    expect(outputOfChatAnswer(block, { status: 'ok', summary: 'Report written' }, 'text').summary).toBe('Report written')
  })
})

describe('a file from an earlier version', () => {
  const dirs: string[] = []
  afterEach(() => {
    dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
  })

  it('gets the new tables once, and drops the time limits nobody chose', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-pipes-v0-'))
    dirs.push(dir)
    const path = join(dir, 'p.sqlite')
    const old = new DatabaseSync(path)
    // As v0.2.0 left it: no user_version, no plans, no tool counts.
    old.exec(`CREATE TABLE pipeline_definitions (pipeline_id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT,
      version INTEGER NOT NULL DEFAULT 1, enabled INTEGER NOT NULL DEFAULT 1, root_node_json TEXT NOT NULL,
      default_state_json TEXT NOT NULL DEFAULT '{}', default_worktree_id TEXT, requires_workspace INTEGER NOT NULL DEFAULT 0,
      schedule_json TEXT, max_total_cost_usd REAL, max_duration_ms INTEGER, max_concurrent_runs INTEGER NOT NULL DEFAULT 2,
      cooldown_ms INTEGER NOT NULL DEFAULT 0, owner_bot_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`)
    const insert = old.prepare(
      `INSERT INTO pipeline_definitions (pipeline_id, name, root_node_json, max_duration_ms, created_at, updated_at)
       VALUES (?, ?, '{"id":"root","kind":"sequence","steps":[]}', ?, 1, 1)`
    )
    insert.run('form', 'Form', 600_000)
    insert.run('made', 'Made', 1_800_000)
    insert.run('chosen', 'Chosen', 900_000)
    old.close()

    for (let open = 0; open < 2; open += 1) {
      const store = PelagoPipelinesStore.open(path)
      const limits = Object.fromEntries(store.listDefinitions().map((d) => [d.pipelineId, d.maxDurationMs]))
      expect(limits).toEqual({ form: null, made: null, chosen: 900_000 })
      expect(store.listDrafts()).toEqual([])
      store.dispose()
    }
    const now = new DatabaseSync(path)
    expect(now.prepare('PRAGMA user_version').get()).toEqual({
      user_version: PIPELINES_SCHEMA_VERSION
    })
    now.close()
  })
})
