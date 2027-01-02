// Every command the company overview names is run, as the chief employee would run it: through the real command line
// parser and handlers, the real host methods and the real tables. Only the running chat is a stand-in.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeCommandPositionals, parseArgs, validateCommandAndFlags } from '../../../cli/arguments/args'
import { dispatch } from '../../../cli/dispatch/dispatch'
import { COMMAND_SPECS } from '../../../cli/specs'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment
} from '../../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoPipelineDefinition, PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { initDataPath } from '../../persistence/loading-store/user-data-path'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { buildRegistry, isStreamingMethod, type RpcContext } from '../../runtime/rpc/core'
import { ALL_RPC_METHODS } from '../../runtime/rpc/methods/rpc-method-registry'
import { attachBotCliAuthToContext } from '../../runtime/rpc/server/bot-cli-auth-tokens'
import { inProcessPelagoPipelines } from '../pelago-pipelines/pelago-pipelines-ops'
import { PelagoPipelinesStore } from '../pelago-pipelines/pelago-pipelines-store'
import { collectCompanyOverview } from './pelago-company-overview'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

vi.mock('../bot-turn-for', async (original) => ({
  ...(await original<object>()),
  botTurnFor: async () => 'owner'
}))
vi.mock('../bot-conversation-owner', async (original) => ({
  ...(await original<object>()),
  conversationActsForOwner: () => true
}))
const NOW = Date.now()
const HOUR = 60 * 60_000
const person = (id: string, name: string, managerBotId: string | null, more: Partial<Bot> = {}): Bot =>
  ({
    id, name, hostId: 'local', folder: id, folderWorkspaceId: `fw-${id}`, agent: 'pelago-direct', avatar: null, paused: false,
    members: [], chatSessionId: `sess-${id}`, org: { role: managerBotId ? 'member' : 'chief', managerBotId },
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null, linear: null, github: null, createdAt: 1, updatedAt: 1, ...more
  }) as unknown as Bot
const CHIEF = person('chief', 'Chief', null)
const ADA = person('ada', 'Ada', 'chief')
const BOTS = [CHIEF, ADA, person('rest', 'Resting', 'chief', { paused: true })]

/** The chats as the host knows them: each employee's own. */
const chatOf = (sessionId: string) => {
  const owner = BOTS.find((bot) => bot.chatSessionId === sessionId)
  return owner && { sessionId, options: {}, location: { executionHostId: 'local', workspaceId: `folder:${owner.folderWorkspaceId}` } }
}

let dir: string
let org: PelagoOrgStore
let pipelines: PelagoPipelinesStore
let runtime: OrcaRuntimeService
let previousEnvironment: ReturnType<typeof getAppEnvironment> | null
let printed: string[]

const workflow = (pipelineId: string, name: string, ownerBotId: string): PelagoPipelineDefinition =>
  ({
    pipelineId, name, description: '', version: 1, enabled: true, schedule: null, defaultState: {}, defaultWorktreeId: null, requiresWorkspace: false, ownerBotId,
    rootNode: { id: 'root', kind: 'sequence', steps: [{ id: 's1', kind: 'agent_step', title: 'Write', botTarget: ownerBotId, promptTemplate: 'Write' }] },
    maxTotalCostUsd: null, maxDurationMs: null, maxConcurrentRuns: 1, cooldownMs: 0, createdAt: 1, updatedAt: 1
  }) as unknown as PelagoPipelineDefinition

function run(runId: string, by: string, status: 'failed' | 'input-required'): void {
  pipelines.createRun({
    runId, pipelineId: 'wf-daily', pipelineVersion: 1, pipelineName: 'Daily', status,
    pausedReason: status === 'failed' ? null : 'human_approval', pauseRequested: false, triggerKind: 'owner', provenance: 'owner',
    actsForOwner: true, initiatedByBotId: by, correlationId: `c-${runId}`, parentRunId: null, pipelineDepth: 0, dryRunSinks: false,
    modelOverrides: [], worktreeId: null, input: {}, state: {}, cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 0 },
    artifactIds: [], output: null, errorMessage: status === 'failed' ? 'It broke.' : null, totalCostUsd: 0,
    startedAt: NOW - HOUR, updatedAt: NOW - HOUR, settledAt: status === 'failed' ? NOW - HOUR : null, createdAt: NOW - HOUR
  } as unknown as PelagoPipelineRun)
}

const plan = (pipelineId: string, createdByBotId: string) => {
  const definition = { ...workflow(pipelineId, `Plan of ${createdByBotId}`, createdByBotId), enabled: false }
  return pipelines.saveDraft({
    pipelineId,
    name: definition.name,
    definition,
    toolGrants: [],
    plan: {
      goal: 'Write a note', schedule: null, questions: [], cautions: [], assumptions: [], showOnHome: false, reportInChat: false,
      maxTotalCostUsd: null, steps: []
    },
    replacesVersion: null,
    createdByBotId,
    sessionId: null
  })
}

/** Asked in a task of the owner, and only the owner can answer. */
function ask(by: string): string {
  const { delegationId } = org.createDelegation({ issuerBotId: null, assigneeBotId: by, assigneeSessionId: `sess-${by}`, title: 'Prices', body: 'x' })
  org.updateDelegation(delegationId, { status: 'in_progress' })
  return org.createDelegationQuestion({
    direction: 'upward', sourceKind: 'delegation', delegationId, taskTitle: 'Prices', askerBotId: by, askerSessionId: `sess-${by}`,
    questionText: `Which prices, asks ${by}?`, questionNorm: `which prices ${by}`, currentTargetBotId: null, hopChain: []
  }).questionId
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-overview-commands-'))
  previousEnvironment = hasAppEnvironment() ? getAppEnvironment() : null
  setAppEnvironment({
    getPath: (name) => (name === 'temp' ? tmpdir() : dir), getAppPath: () => process.cwd(), getVersion: () => '0.0.0-test',
    isPackaged: () => false, onWillQuit: () => {}, exit: () => {}, getAppMetrics: () => []
  })
  initDataPath()
  setStructuredAgentSessionHost({
    deps: {
      store: { getConversation: chatOf, getRecord: chatOf, listConversations: () => BOTS.map((bot) => chatOf(bot.chatSessionId!)), listRecords: () => [] },
      resolveWorkspacePath: () => dir
    },
    journalReads: async () => {
      throw new Error('no journal')
    }
  } as never)
  org = PelagoOrgStore.open(join(dir, 'org.sqlite'))
  pipelines = PelagoPipelinesStore.open(join(dir, 'pipelines.sqlite'))
  const orgRemote = inProcessPelagoOrg(() => org)
  const pipelineRemote = inProcessPelagoPipelines(() => pipelines)
  const supervisor = new PelagoDelegationSupervisor({
    store: () => orgRemote,
    listBots: () => BOTS,
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 10 }),
    startSubordinateSession: async (bot) => `task-${bot.id}`,
    sendToBotSession: async () => {},
    deliverWorkMessage: async (_bot, chat) => ({ sessionId: chat ?? 'none', delivered: true }),
    hasActiveWorkersForSession: () => false,
    emitEvent: async () => {},
    notifyChanged: () => {}
  })
  const automation = { id: 'auto-1', name: 'Morning news', enabled: true, bot: { botId: 'ada' } }
  const automationRun = { id: 'run-1', automationId: 'auto-1', status: 'dispatch_failed', error: 'No answer.', startedAt: NOW - HOUR, createdAt: NOW - HOUR, scheduledFor: NOW - HOUR }
  const rule = { id: 'rule-1', name: 'Shop', enabled: true, circuitBroken: false, routes: [], eventTypes: ['shop.done'], createdAt: 1, updatedAt: NOW }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: what these methods read of the runtime.
  runtime = {
    store: { getSettings: () => ({ uiLanguage: 'en' }) },
    bots: {
      enabled: () => true, assertEnabled: () => undefined, list: () => BOTS, listing: () => ({ bots: BOTS }),
      roster: async () => BOTS.map(({ id, name, agent, paused }) => ({ id, name, agent, paused })),
      ofSession: (sessionId: string) => BOTS.find((bot) => bot.chatSessionId === sessionId) ?? null
    },
    pairedBotRosters: { remember: () => undefined, list: () => [] },
    ensureStructuredAgentSessionHost: async () => undefined,
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
    notifyBotsChanged: () => undefined,
    pelagoOrg: new Proxy(orgRemote, {
      get: (target, key) => (key === 'supervisor' ? supervisor : key === 'automationGuards' ? orgRemote : Reflect.get(target, key))
    }),
    pelagoPipelines: {
      store: () => pipelineRemote,
      hasActiveStoreStrict: async () => true,
      listDefinitions: (enabledOnly: boolean) => pipelineRemote.listDefinitions(enabledOnly),
      getDefinition: (id: string) => pipelineRemote.getDefinition(id),
      listDrafts: () => pipelineRemote.listDrafts(),
      getDraft: (id: string) => pipelineRemote.getDraft(id),
      listRuns: (filter: Parameters<PelagoPipelinesStore['listRuns']>[0]) => pipelineRemote.listRuns(filter),
      listRunsKeyset: (filter: Parameters<PelagoPipelinesStore['listRunsKeyset']>[0]) => pipelineRemote.listRunsKeyset(filter),
      getRun: (id: string) => pipelineRemote.getRun(id),
      listStepExecutions: async () => [],
      listTrajectory: async () => [],
      findActiveStepBySession: async () => null,
      isSessionActiveInPipelineRun: async () => false,
      isIsolatedWorktreeSession: () => false,
      getBoundBotIdForSession: () => null
    },
    pelagoArtifacts: { getManySummaries: async () => [] },
    ztcEvents: {
      hasActiveStoreStrict: async () => true,
      engine: {
        listRules: async () => [rule],
        listEvents: async () => [],
        latestRuleRuns: async () => ({ 'rule-1': { at: NOW - HOUR, ok: false, error: 'No such employee.' } })
      },
      listDispatchesKeyset: async () => []
    },
    listAutomations: () => [automation],
    listAutomationsForScope: () => ({ automations: [automation] }),
    listAutomationRuns: (id?: string) => (!id || id === 'auto-1' ? [automationRun] : []),
    listAutomationRunsPage: (id?: string) => ({ runs: !id || id === 'auto-1' ? [automationRun] : [], nextCursor: null }),
    listAutomationRunsByAutomation: () => new Map([['auto-1', [automationRun]]]),
    listFolderWorkspaces: () => [],
    listRepos: () => [],
    getAgentStatusSnapshotFn: () => [],
    botItems: { needsYouCounts: async () => null },
    getWebhooks: () => null,
    getConnectorCloud: () => null,
    getUIState: () => ({}),
    servesWithoutWindow: () => false,
    imBridge: null
  } as unknown as OrcaRuntimeService
  printed = []
  vi.spyOn(console, 'log').mockImplementation((...words: unknown[]) => void printed.push(words.join(' ')))
  vi.stubEnv('ORCA_AGENT_SESSION_ID', 'sess-chief')
  vi.stubEnv('ORCA_BOT_TOOLS_TOKEN', '')
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  setStructuredAgentSessionHost(null)
  org.dispose()
  pipelines.dispose()
  if (previousEnvironment) {
    setAppEnvironment(previousEnvironment)
  }
  rmSync(dir, { recursive: true, force: true })
})

const registry = buildRegistry(ALL_RPC_METHODS)

/** What the host would answer the command line of this employee. */
function clientOf(sessionId: string) {
  return {
    isRemote: false,
    call: async (name: string, params: unknown) => {
      const method = registry.get(name)
      if (!method || isStreamingMethod(method)) {
        throw new Error(`No such host method: ${name}`)
      }
      const context = { runtime, caller: { kind: 'local-cli' }, callerScope: { kind: 'bot-cli' } } as unknown as RpcContext
      attachBotCliAuthToContext(context, { kind: 'session', sessionId })
      const result = await method.handler(method.params ? method.params.parse(params) : undefined, context)
      return { id: '1', ok: true, result: JSON.parse(JSON.stringify(result)), _meta: { runtimeId: 'test' } }
    }
  } as never
}

async function execute(command: string, sessionId = 'sess-chief'): Promise<string> {
  const words = [...command.matchAll(/"([^"]*)"|(\S+)/g)].map(([, quoted, plain]) => quoted ?? plain!)
  const parsed = normalizeCommandPositionals(COMMAND_SPECS, parseArgs(words.slice(1), COMMAND_SPECS.map(({ path }) => path), COMMAND_SPECS))
  validateCommandAndFlags(COMMAND_SPECS, parsed)
  printed.length = 0
  vi.stubEnv('ORCA_AGENT_SESSION_ID', sessionId)
  await dispatch(parsed.commandPath, { flags: parsed.flags, client: clientOf(sessionId), cwd: dir, json: parsed.flags.has('json') })
  return printed.join('\n')
}

const commandsIn = (text: string): string[] => [...new Set([...text.matchAll(/run (pelago [^\n)]+)/g)].flatMap(([, named]) => named!.split(' or ')).map((command) => command.trim()))]

const overview = (maxChars = 20_000) =>
  collectCompanyOverview(
    runtime,
    { callerBotId: 'chief', actsForOwner: true, now: Date.now(), maxChars },
    {
      listCompanyTools: async () => [{ id: 'crm', name: 'CRM', kind: 'web_service', state: 'fails', problem: 'secret_refused', detail: null, forWhom: { who: 'everyone' } } as never],
      buildModelCatalog: async () => ({ entries: [{ key: 'm1', agent: 'pelago-direct', providerId: 'p', modelId: 'm1', displayName: 'M1', tier: 'balanced', installed: true, health: 'unauthenticated', specialties: [] } as never] }),
      listPendingExternalAsks: () => [],
      readCompanyPolicy: async () => null,
      readRestartCheckReport: async () => {
        throw new Error('not checked')
      }
    }
  )

describe('a workflow plan that waits for its owner', () => {
  it('is shown by the command the overview names, and marked as not switched on', async () => {
    const { revision } = plan('wf-plan', 'chief')
    expect((await overview()).text).toContain('run pelago bot pipeline show wf-plan')

    const shown = await execute('pelago bot pipeline show wf-plan')
    expect(shown).toContain('Plan, waiting for the owner\'s confirmation, not switched on yet')
    expect(shown).toContain(`revision ${revision}`)
    expect(shown).toContain('Write a note')
    const json = JSON.parse(await execute('pelago bot pipeline show wf-plan --json')) as { result: unknown }
    expect(json.result).toMatchObject({ pipeline: null, state: 'plan_waiting_for_confirmation', switchedOn: false, draft: { revision } })
  })

  it('stays unknown to everybody who may not see it, and the overview names no command then', async () => {
    plan('wf-of-ada', 'ada')
    await expect(execute('pelago bot pipeline show wf-of-ada')).rejects.toMatchObject({ code: 'not_found' })
    await expect(execute('pelago bot pipeline show wf-none')).rejects.toMatchObject({ code: 'not_found' })
    expect(await execute('pelago bot pipeline show wf-of-ada', 'sess-ada')).toContain('Plan, waiting')
    const { text } = await overview()
    expect(text).toContain('Plan of ada')
    expect(text).not.toContain('pipeline show')
  })

  it('a workflow that is switched on is shown as before', async () => {
    pipelines.upsertDefinition(workflow('wf-daily', 'Daily', 'chief'))
    expect(JSON.parse(await execute('pelago bot pipeline show wf-daily'))).toMatchObject({ pipelineId: 'wf-daily', enabled: true })
  })
})

describe('the commands of the overview', () => {
  it('all run for the chief employee who reads them', async () => {
    pipelines.upsertDefinition(workflow('wf-daily', 'Daily', 'chief'))
    plan('wf-plan', 'chief')
    plan('wf-of-ada', 'ada')
    run('r-own-gate', 'chief', 'input-required')
    run('r-ada-failed', 'ada', 'failed')
    ask('ada')
    for (let index = 0; index < 7; index += 1) {
      org.createDelegation({ issuerBotId: 'chief', issuerSessionId: 'sess-chief', assigneeBotId: 'ada', assigneeSessionId: 'task-ada', title: `Task ${index}`, body: 'x' }, NOW - 5 * HOUR)
    }

    const first = commandsIn((await overview()).text)
    // The same company, with what the first page left out, and as short as it gets.
    run('r-ada-gate', 'ada', 'input-required')
    run('r-own-failed', 'chief', 'failed')
    const others = [...commandsIn((await overview()).text), ...commandsIn((await overview(900)).text), ...commandsIn((await overview(200)).text)]
    const commands = [...new Set([...first, ...others])]
    const failed: string[] = []
    for (const command of commands) {
      try {
        expect(await execute(command)).not.toBe('')
      } catch (error) {
        failed.push(`${command}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    expect(failed).toEqual([])
    const shapes = new Set(commands.map((command) => command.replace(/(show|status|answer|--id|--bot) \S+/, '$1 <id>')))
    for (const shape of [
      'pelago automations runs --id <id>',
      'pelago bot delegation answer <id> --text "..."',
      'pelago bot delegation list --active',
      'pelago bot inspect --bot <id>',
      'pelago bot model catalog --all',
      'pelago bot overview',
      'pelago bot pipeline show <id>',
      'pelago bot pipeline status <id>',
      'pelago bot runs --kind workflow --outcome failed',
      'pelago bot runs --kind workflow --outcome needs_owner',
      'pelago bot vault list',
      'pelago event rules list'
    ]) {
      expect([...shapes]).toContain(shape)
    }
    expect(await execute('pelago bot runs --kind workflow --outcome failed')).toMatch(/Daily[\s\S]*It broke\./)
    expect(await execute('pelago bot runs --kind workflow --outcome needs_owner')).toContain('Daily')
  })

  it('names no command for a question the chief asked', async () => {
    ask('chief')
    const { text } = await overview()
    expect(text).toContain('Which prices, asks chief?')
    expect(text).not.toContain('delegation answer')
  })
})
