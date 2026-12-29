// The owner's own tool in a workflow, with a real small tool server: what the plan says of it, which calls the
// owner's yes covers, what is counted, and a step that only claims to have used it.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import {
  readWorkflowRunReport,
  type PelagoWorkflowRunReport
} from '../../../shared/ztc-bots/pelago-workflow-notice-rows'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

const fake = vi.hoisted((): { rows: unknown[]; policy: string } => ({ rows: [], policy: 'balanced' }))
vi.mock('../../runtime/orca-chat-card', () => ({
  appendOrcaChatCard: async (_chat: string, entry: unknown) => {
    fake.rows.push(entry)
    return true
  }
}))
vi.mock('../ztc-shared/ztc-shared-defaults-and-skills', async (original) => ({
  ...(await original<object>()),
  readZtcSharedDefaults: async () => ({ governancePolicy: fake.policy })
}))

import { createPelagoDirectExecutionGovernanceBridge } from '../../pelago-direct/pelago-direct-exec-governance'
import { createCollabPipeline } from '../../pelago-direct/pelago-direct-collab-pipeline-create'
import { parseCreatePipelineArgs } from '../../pelago-direct/pelago-direct-collab-pipeline-create-args'
import { PelagoDirectMcpBridge } from '../../pelago-direct/pelago-direct-mcp-bridge'
import { PelagoDirectPromptRegistry } from '../../pelago-direct/pelago-direct-prompt-registry'
import { dispatchDirectToolCall } from '../../pelago-direct/pelago-direct-tool-dispatch'
import { botHomeFolder } from '../bot-home'
import { writeBotToolServers } from '../bot-tools-file'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import type { StartPipelineRunInput } from './pelago-pipeline-signals'
import { callsOfStep, closeStepSession, openStepSession } from './pelago-pipeline-tool-record'
import { inProcessPelagoPipelines } from './pelago-pipelines-ops'
import { PelagoPipelinesStore } from './pelago-pipelines-store'
import { confirmWorkflowDraft, tryWorkflowDraft } from './pelago-workflow-draft-answer'
import { reportWorkflowRun } from './pelago-workflow-run-reporter'

// Line by line JSON-RPC, as a user's own server would speak it; every real call lands in its log.
const SERVER = `
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const log = process.argv[2]
const tool = (name, description, annotations) => ({ name, description, inputSchema: { type: 'object', properties: {} }, ...(annotations ? { annotations } : {}) })
const TOOLS = [
  tool('list_orders', 'List the orders of today.', { readOnlyHint: true }),
  tool('add_record', 'Write a record into the register.'),
  tool('wipe_register', 'Delete the register.', { destructiveHint: true }),
  tool('broken', 'Always fails.')
]
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n')
createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  const { id, method, params } = JSON.parse(line)
  if (method === 'initialize') send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'shop', version: '1' } } })
  else if (method === 'tools/list') send({ id, result: { tools: TOOLS } })
  else if (method === 'tools/call') {
    appendFileSync(log, params.name + '\\n')
    send({ id, result: params.name === 'broken' ? { isError: true, content: [{ type: 'text', text: 'register is locked' }] } : { content: [{ type: 'text', text: '42 cups' }] } })
  } else if (id !== undefined) send({ id, result: {} })
})
`

const CHIEF = {
  id: 'chief',
  name: 'Ada',
  folder: 'ada',
  agent: 'pelago-direct',
  paused: false,
  chatSessionId: 'sess-chief',
  hostMcpServers: false,
  org: { role: 'chief' }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fields the code under test reads.
} as unknown as Bot

let dir: string
let log: string
let store: PelagoPipelinesStore
let engine: PelagoPipelineEngine
let runtime: OrcaRuntimeService
/** What the employee does in the step; the text it answers. */
let work: (call: (name: string) => Promise<string>, attempt: number) => Promise<string>
let prompts: string[]
const asked = vi.fn(async () => ({ approved: false, note: 'asked the owner' }))
const audits = vi.fn(async (_entry: Record<string, unknown>) => undefined)

async function employeeTurn(sessionId: string, attempt: number): Promise<string> {
  const bridge = new PelagoDirectMcpBridge({ initialBotId: 'chief' })
  const turn = await bridge.prepareForTurn({ bot: CHIEF, actsForOwner: true, worktreeId: null, readOnlyMode: null })
  try {
    return await work(async (name) => {
      const outcome = await dispatchDirectToolCall(
        { callId: name, name: `mcp__shop__${name}`, argsJson: '{}' },
        {
          sessionId,
          agent: 'pelago-direct',
          botId: 'chief',
          initialBotId: 'chief',
          launchDirectory: dir,
          turnScope: { kind: 'turn', turnItemId: 't' },
          permissionMode: 'accept-edits',
          interactionMode: 'default',
          readOnlyMode: null,
          alwaysAllowed: new Set<string>(),
          secrets: [],
          prompts: new PelagoDirectPromptRegistry(),
          sink: { appendItem: vi.fn(), publish: vi.fn() } as never,
          signal: new AbortController().signal,
          isBotHomeSession: true,
          actsForOwner: true,
          mcpToolMeta: turn.metaByName,
          callMcpTool: (tool, args, signal) => bridge.callTool(tool, args, signal),
          pelagoDirectCollab: {
            readGovernancePolicy: async () => fake.policy as PelagoGovernancePolicy,
            executionGovernance: {
              ...createPelagoDirectExecutionGovernanceBridge(runtime),
              requestApproval: asked
            }
          } as never
        }
      )
      return outcome.kind === 'result' && outcome.part.kind === 'tool_result' ? outcome.part.text : ''
    }, attempt)
  } finally {
    await bridge.close()
  }
}

const configure = (extra: string[] = []) =>
  writeBotToolServers(botHomeFolder(CHIEF), [
    { name: 'shop', command: process.execPath, args: [join(dir, 'server.mjs'), log, ...extra] }
  ])
const served = () => {
  try {
    return readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)
  } catch {
    return []
  }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-own-tools-'))
  log = join(dir, 'calls.log')
  setAppEnvironment({
    getPath: (name) => (name === 'home' ? join(homedir(), 'no-such-home') : name === 'temp' ? tmpdir() : dir),
    getAppPath: () => process.cwd(),
    getVersion: () => '0.0.0-test',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  writeFileSync(join(dir, 'server.mjs'), SERVER)
  mkdirSync(botHomeFolder(CHIEF), { recursive: true })
  await configure()
  fake.rows = []
  fake.policy = 'balanced'
  asked.mockClear()
  audits.mockClear()
  prompts = []
  work = async () => 'nothing'
  store = PelagoPipelinesStore.open(':memory:')
  const remote = inProcessPelagoPipelines(() => store)
  engine = new PelagoPipelineEngine({
    store: () => remote,
    executeAgentStep: async (ctx, node, stepExecId) => {
      const attempt = prompts.push(node.promptTemplate)
      const sessionId = `chat-${stepExecId}-${attempt}`
      openStepSession(sessionId, { stepExecId, runId: ctx.run.runId, nodeId: node.id, botId: 'chief' })
      try {
        const text = await employeeTurn(sessionId, attempt)
        return {
          executionMode: 'delegation',
          botId: 'chief',
          modelUsed: 'm',
          sessionId,
          delegationId: null,
          output: { summary: text },
          artifactIds: [],
          verification: null,
          costUsd: 0.1
        }
      } finally {
        closeStepSession(sessionId)
      }
    },
    evaluateGate: async () => ({ gateKind: 'json_path', passed: true, reason: 'ok', evaluatedAt: 1 }),
    applySinks: async () => [],
    emitEvent: async () => undefined,
    notifyChanged: () => undefined,
    callsOfStep,
    onRunEnded: (run) => reportWorkflowRun(runtime, run)
  })
  runtime = {
    bots: { list: () => [CHIEF], enabled: () => true },
    store: { getSettings: () => ({ uiLanguage: 'en' }) },
    listAutomationRuns: () => [],
    pelagoOrg: {
      listDepartments: async () => [],
      findActiveDelegationForSession: async () => null,
      recordAudit: audits,
      getProposal: async () => null
    },
    pelagoPipelines: {
      engine,
      store: () => remote,
      listDefinitions: () => remote.listDefinitions(false),
      listDrafts: () => remote.listDrafts(),
      getDraft: (id: string) => remote.getDraft(id),
      getRun: (id: string) => remote.getRun(id),
      syncSchedule: async () => undefined
    },
    notifyBotsChanged: () => undefined
  } as unknown as OrcaRuntimeService
})
afterEach(() => {
  store.dispose()
  rmSync(dir, { recursive: true, force: true })
})

const handIn = async (ownTool: Record<string, unknown> = {}, plan: Record<string, unknown> = {}) => {
  await createCollabPipeline(
    runtime,
    CHIEF,
    'sess-chief',
    parseCreatePipelineArgs({
      name: 'Shop sales',
      goal: 'The owner knows how much was sold.',
      assumptions: [],
      schedule: 'manual',
      show_on_home: false,
      steps: [
        {
          employee: 'Ada',
          task: 'Read the orders in shop, add them up and write the sum into the register.',
          own_tools: [
            { kind: 'mcp', name: 'Shop', purpose: 'orders and register', operations: ['list_orders', 'add_record'], ...ownTool }
          ]
        }
      ],
      ...plan
    })
  )
  return store.listDrafts()[0]!
}
const confirmed = async (ownTool?: Record<string, unknown>, plan?: Record<string, unknown>) => {
  const draft = await handIn(ownTool, plan)
  return confirmWorkflowDraft(runtime, { pipelineId: draft.pipelineId, revision: draft.revision, by: { kind: 'owner' } })
}
const runOnce = async (pipelineId: string, over: Partial<StartPipelineRunInput> = {}) => {
  const { runId } = await engine.startRun({ pipelineId, triggerKind: 'schedule', provenance: 'owner', actsForOwner: true, ...over })
  return (await engine.waitForRun(runId))!
}
const callBoth = async (call: (name: string) => Promise<string>) => {
  await call('list_orders')
  await call('add_record')
  return '42 cups'
}
const reports = (): PelagoWorkflowRunReport[] =>
  fake.rows.flatMap((row) => readWorkflowRunReport((row as { body: { providerFrame: never } }).body.providerFrame) ?? [])

describe('the owner\u2019s own tools in a plan', () => {
  it('says what each operation does and whether it may change things, from the server itself', async () => {
    const { plan, definition } = await handIn()
    expect(plan.steps[0]!.ownTools).toEqual([
      {
        kind: 'mcp',
        name: 'shop',
        purpose: 'orders and register',
        operations: [
          { name: 'list_orders', does: 'List the orders of today.', changesThings: false },
          // No hint: it may change things.
          { name: 'add_record', does: 'Write a record into the register.', changesThings: true }
        ],
        mustUse: true
      }
    ])
    const [step] = definition.rootNode.steps
    expect(step).toMatchObject({ mustUseTools: [{ kind: 'mcp', name: 'shop', operations: ['list_orders', 'add_record'] }] })
    expect((step as { promptTemplate: string }).promptTemplate).toContain('shop (list_orders, add_record): orders and register')
  })

  it.each([
    ['an unknown tool', { name: 'shopp' }, /"steps\[0\]\.own_tools\[0\]": Ada has no tool "shopp"\. Installed: "shop" \(list_orders, add_record, wipe_register, broken\)/],
    ['an unknown operation', { operations: ['read_orders'] }, /"shop" has no operation "read_orders"\. Installed/],
    ['no operation', { operations: [] }, /say in "operations"/],
    ['a program that is not there', { kind: 'program', name: 'no-such-program-x' }, /no program "no-such-program-x"/]
  ])('refuses %s with the real ones', async (_name, tool, words) => {
    await expect(handIn(tool)).rejects.toThrow(words)
    expect(store.listDrafts()).toEqual([])
  })

  it('refuses a step that speaks of the tool and does not list it, with what to write', async () => {
    const step = (over: Record<string, unknown>) => ({ steps: [{ employee: 'Ada', task: 'Add up the orders.', ...over }] })
    await expect(handIn({}, step({ how: 'Read them in Shop.' }))).rejects.toThrow(
      /"steps\[0\]" speaks of "shop", but "steps\[0\]\.own_tools" does not list it\..*Installed: "shop" \(list_orders/
    )
    const review = { employee: 'Ada', criteria: 'The sum is that of the orders in shop.' }
    await expect(handIn({}, step({ review }))).rejects.toThrow(/"steps\[0\]\.review\.own_tools" does not list it/)
    expect(store.listDrafts()).toEqual([])
    // A longer word is another word.
    expect((await handIn({}, step({ how: 'Ask the shopkeeper or see my-shop.' }))).plan.steps[0]!.ownTools).toEqual([])
  })

  it('lets the one who checks call what the plan lists for them, and nothing else', async () => {
    const review = {
      employee: 'Ada',
      criteria: 'The sum is that of the orders in shop.',
      own_tools: [{ name: 'shop', purpose: 'compare', operations: ['list_orders'] }]
    }
    const draft = await handIn({}, { steps: [{ employee: 'Ada', task: 'Write down the sum.', review }] })
    expect(draft.plan.steps[0]!.review?.ownTools).toMatchObject([{ name: 'shop', mustUse: true, operations: [{ name: 'list_orders' }] }])
    const [loop] = draft.definition.rootNode.steps
    expect((loop as { body: unknown[] }).body[1]).toMatchObject({
      id: 'step-1-review',
      mustUseTools: [{ kind: 'mcp', name: 'shop', operations: ['list_orders'] }]
    })
    expect(store.getDraftGrants(draft.pipelineId)).toEqual([
      expect.objectContaining({ nodeId: 'step-1-review', readOnly: true })
    ])
  })

  it('tells the owner which calls still ask', async () => {
    expect((await handIn({ operations: ['list_orders', 'wipe_register'] })).plan.assumptions).toEqual([
      '"shop / wipe_register" cannot be undone, so you are asked each time.'
    ])
    fake.policy = 'approval'
    expect((await handIn()).plan.assumptions[0]).toMatch(/each call to your tools in this workflow still asks you/)
  })
})

describe('what the owner\u2019s yes covers', () => {
  it('lets exactly the listed operations through, counts them, and audits them with the plan', async () => {
    const { pipelineId } = await confirmed()
    work = callBoth
    const run = await runOnce(pipelineId)
    expect(run.status).toBe('completed')
    expect(asked).not.toHaveBeenCalled()
    expect(served()).toEqual(['list_orders', 'add_record'])
    const [step] = store.listStepExecutions(run.runId)
    expect(step!.toolUses).toEqual([
      expect.objectContaining({ kind: 'mcp', name: 'shop', operation: 'list_orders', calls: 1, failed: 0, lastError: null }),
      expect.objectContaining({ kind: 'mcp', name: 'shop', operation: 'add_record', calls: 1, failed: 0 })
    ])
    const calls = audits.mock.calls.map(([entry]) => entry).filter((entry) => entry.action === 'exec.mcp_tool')
    expect(calls).toHaveLength(2)
    expect(calls[0]!.summary).toContain('approved with the plan of workflow "Shop sales" v1')
    expect(JSON.parse(String(calls[0]!.afterJson)).workflowApproval).toMatchObject({ pipelineId, version: 1, runId: run.runId })
  })

  it.each([
    ['an operation the plan does not name', {}, {}, 'broken'],
    ['one the server calls destructive, though the plan names it', { operations: ['list_orders', 'wipe_register'], must_use: false }, {}, 'wipe_register'],
    ['a run an event started', {}, { triggerKind: 'event' as const, untrustedEventSource: false }, 'add_record'],
    ['a run from a chat app', {}, { triggerKind: 'im' as const }, 'add_record']
  ])('asks for %s', async (_name, tool, over, name) => {
    const { pipelineId } = await confirmed({ must_use: false, ...tool })
    let said = ''
    work = async (call) => (said = await call(name))
    await runOnce(pipelineId, over)
    expect(asked).toHaveBeenCalledTimes(1)
    expect(said).toContain('asked the owner')
    expect(served()).toEqual([])
  })

  it('asks for everything in the strict mode', async () => {
    const { pipelineId } = await confirmed({ must_use: false })
    fake.policy = 'approval'
    work = callBoth
    await runOnce(pipelineId)
    expect(asked).toHaveBeenCalledTimes(2)
    expect(served()).toEqual([])
  })

  it('asks again once the server is configured differently', async () => {
    const { pipelineId } = await confirmed({ must_use: false })
    await configure(['--other-shop'])
    work = callBoth
    await runOnce(pipelineId)
    expect(asked).toHaveBeenCalledTimes(2)
  })

  it('asks again once the workflow was saved in another version, and outside a step', async () => {
    const pipeline = await confirmed({ must_use: false })
    store.upsertDefinition(pipeline)
    work = callBoth
    await runOnce(pipeline.pipelineId)
    expect(asked).toHaveBeenCalledTimes(2)
    await employeeTurn('sess-chief', 1)
    expect(asked).toHaveBeenCalledTimes(4)
  })

  it('covers a trial for itself only', async () => {
    const draft = await handIn()
    work = callBoth
    const runId = await tryWorkflowDraft(runtime, { pipelineId: draft.pipelineId, revision: 1, by: { kind: 'owner' } })
    expect((await engine.waitForRun(runId))?.status).toBe('completed')
    expect(asked).not.toHaveBeenCalled()
    expect(reports()[0]).toMatchObject({ trial: true, outcome: 'completed' })
  })
})

describe('a step that has to use the tool', () => {
  it('goes back once with the name of the tool, and is done when it was used then', async () => {
    const { pipelineId } = await confirmed()
    work = async (call, attempt) => (attempt === 1 ? 'I used shop: 42 cups' : callBoth(call))
    const run = await runOnce(pipelineId)
    expect(run.status).toBe('completed')
    expect(prompts).toHaveLength(2)
    expect(prompts[1]).toContain('The tool "shop" (list_orders, add_record) was not used successfully.')
    expect(run.totalCostUsd).toBeCloseTo(0.2)
  })

  it('stops for the owner when it only claims so twice', async () => {
    const { pipelineId } = await confirmed()
    work = async () => 'I used shop: 42 cups'
    const run = await runOnce(pipelineId)
    expect(run).toMatchObject({ status: 'input-required', pausedReason: 'gate_escalated' })
    const [step] = store.listStepExecutions(run.runId)
    expect(step!.errorMessage).toMatch(/done twice without using the tool "shop"/)
    expect(step!.toolUses).toEqual([])
    // Going on does the step again.
    work = callBoth
    await engine.resumeRun(run.runId)
    expect((await engine.waitForRun(run.runId))?.status).toBe('completed')
  })

  it('does not take a failed call for a used tool, and names the error', async () => {
    const { pipelineId } = await confirmed({ operations: ['broken'] })
    work = async (call) => {
      await call('broken')
      return 'done'
    }
    const run = await runOnce(pipelineId)
    expect(run.status).toBe('input-required')
    const [step] = store.listStepExecutions(run.runId)
    expect(step!.toolUses).toEqual([expect.objectContaining({ operation: 'broken', calls: 2, failed: 2, lastError: 'register is locked' })])
    expect(step!.errorMessage).toContain('The last try failed: register is locked')
  })
})

describe('the report after a run', () => {
  it('tells the result, the files that are there and the counts, once', async () => {
    const { pipelineId } = await confirmed()
    const file = join(dir, 'sales.docx')
    writeFileSync(file, 'x')
    work = async (call) => `${await callBoth(call)}. File: ${file}, and ${join(dir, 'missing.docx')}`
    const run = await runOnce(pipelineId)
    expect(reports()).toEqual([
      {
        runId: run.runId,
        pipelineId,
        name: 'Shop sales',
        outcome: 'completed',
        trial: false,
        result: expect.stringContaining('42 cups'),
        problem: null,
        files: [file],
        toolsUsed: [
          { kind: 'mcp', name: 'shop', operation: 'list_orders', calls: 1, failed: 0 },
          { kind: 'mcp', name: 'shop', operation: 'add_record', calls: 1, failed: 0 }
        ],
        endedAt: expect.any(Number)
      }
    ])
    expect(JSON.stringify(fake.rows.at(-1))).toContain('Tools used: shop / list_orders 1x, shop / add_record 1x')
  })

  it('comes for a failed and for a canceled run too, and not when it is off', async () => {
    const { pipelineId } = await confirmed({ must_use: false })
    work = async () => {
      throw new Error('no connection')
    }
    const run = await runOnce(pipelineId)
    expect(reports()[0]).toMatchObject({ outcome: 'failed', problem: 'no connection', result: null })
    // Taken up again, its next end is told as well.
    work = async () => 'done now'
    await engine.resumeRun(run.runId)
    await engine.waitForRun(run.runId)
    expect(reports().map((report) => report.outcome)).toEqual(['failed', 'completed'])
    expect(new Set(fake.rows.map((row) => (row as { messageId: string }).messageId)).size).toBe(fake.rows.length)

    fake.rows = []
    const quiet = await confirmed({ must_use: false }, { name: 'Quiet', report_in_chat: false })
    await runOnce(quiet.pipelineId)
    expect(reports()).toEqual([])
  })
})
