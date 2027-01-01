// Two employees with real folders, a real company database, the real approval flow and commands that really run,
// asked by each engine in its own way. The owner's answers are given by the test.
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type AppEnvironment,
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment
} from '../../shared/app-lifecycle/app-environment'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../shared/bot-types'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { PelagoOrgHost } from '../bots/pelago-org/pelago-org-host'
import { inProcessPelagoOrg } from '../bots/pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import { decideAndApplyPelagoProposal } from '../bots/pelago-org/pelago-proposal-decision'
import { initOrcaProfilePaths } from '../orca-profiles/profile-storage-paths'
import { PelagoDirectBackgroundJobRegistry } from '../pelago-direct/pelago-direct-background-promotion'
import { createPelagoDirectExecutionGovernanceBridge } from '../pelago-direct/pelago-direct-exec-governance'
import { PelagoDirectPromptRegistry } from '../pelago-direct/pelago-direct-prompt-registry'
import { resetSharedFileGuardMemoryForTests } from '../pelago-direct/pelago-direct-shared-file-guard'
import {
  dispatchDirectToolCall,
  type DirectToolDispatchContext
} from '../pelago-direct/pelago-direct-tool-dispatch'
import { initDataPath } from '../persistence/loading-store/user-data-path'
import { createEmployeeActionDesk } from './employee-action-desk'
import type { EmployeeAction } from './employee-action'

export const COMPANY_ENGINES = ['Pelago Direct', 'Antigravity', 'Codex'] as const
export type CompanyEngine = (typeof COMPANY_ENGINES)[number]
export type CompanyBench = Awaited<ReturnType<typeof createCompanyBench>>

export async function createCompanyBench() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-company-')))
  const data = join(root, '.orca')
  const homes = { alice: join(data, 'bots', 'alice'), bob: join(data, 'bots', 'bob') }
  const shared = join(data, 'bots', '_shared', 'deliverables')
  for (const folder of [homes.alice, homes.bob, shared]) {
    await mkdir(folder, { recursive: true })
  }
  const before: AppEnvironment | null = hasAppEnvironment() ? getAppEnvironment() : null
  setAppEnvironment({
    isPackaged: () => false,
    getPath: (name) => (name === 'userData' ? data : root),
    getAppPath: () => root,
    getVersion: () => '0.0.0-test',
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  initDataPath()
  initOrcaProfilePaths()

  const store = PelagoOrgStore.open(join(data, 'pelago-org.sqlite'))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the gate, desk and records read these fields only.
  const bots = [
    {
      id: 'alice',
      name: 'Alice',
      agent: 'pelago-direct',
      paused: false,
      chatSessionId: 'chat-alice'
    },
    { id: 'bob', name: 'Bob', agent: 'antigravity', paused: false, chatSessionId: 'chat-bob' }
  ] as Bot[]
  let org!: PelagoOrgHost
  /** What the scheduled task says that Alice's chat works on now. */
  let task: string | null = null
  const runtime = {
    bots: { enabled: () => true, list: () => bots },
    listAutomationRuns: () =>
      task === null ? [] : [{ automationId: 'task', chatSessionId: 'chat-alice', status: 'dispatched' }],
    requireStore: () => ({
      listAutomations: () => (task === null ? [] : [{ id: 'task', name: 'Daily', prompt: task }])
    }),
    notifyBotsChanged: () => undefined,
    pelagoArtifacts: { list: async () => [] },
    get pelagoOrg() {
      return org
    }
  } as never
  org = new PelagoOrgHost({
    db: { org: () => inProcessPelagoOrg(() => store) },
    runtime: () => runtime,
    notify: () => undefined
  })
  org.store()
  let policy: PelagoGovernancePolicy = 'balanced'
  let answer: 'approved' | 'rejected' = 'approved'
  const sheets: { command?: string; boundary?: string; boundaryTarget?: string; action: string }[] =
    []
  const create = org.createProposal.bind(org)
  org.createProposal = async (input) => {
    const created = await create(input)
    sheets.push(JSON.parse(created.payloadJson))
    setImmediate(
      () =>
        void decideAndApplyPelagoProposal(runtime, {
          proposalId: created.proposalId,
          decision: answer,
          origin: 'desktop'
        })
    )
    return created
  }
  const bridge = createPelagoDirectExecutionGovernanceBridge(runtime)

  let calls = 0
  /** What an engine that runs its commands itself passes on to its model afterwards. */
  const told: string[] = []
  let turn = 1
  /** What a chat on Pelago Direct keeps running after its turn. */
  const jobs = new PelagoDirectBackgroundJobRegistry('chat-alice')
  const contextOf = (who: keyof typeof homes, onOtherEngine: boolean): DirectToolDispatchContext =>
    ({
      sessionId: `chat-${who}`,
      turnId: `turn-${turn}`,
      agent: 'pelago-direct',
      botId: who,
      initialBotId: who,
      isBotHomeSession: true,
      hasBoundPersona: false,
      isStructuredWorkerSession: false,
      actsForOwner: true,
      launchDirectory: homes[who],
      writableAllowedDirs: [shared],
      readonlyAllowedDirs: [],
      permissionMode: 'accept-edits',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: { appendItem: () => {}, appendTombstone: () => {}, publish: () => {} },
      signal: new AbortController().signal,
      secrets: [],
      turnScope: AGENT_JOURNAL_THREAD_SCOPE,
      webAccessPolicy: { enabled: true, allowedDomains: [], blockedDomains: [] },
      ...(onOtherEngine ? { onOtherEngine: true } : { backgroundJobs: jobs }),
      pelagoDirectCollab: { readGovernancePolicy: async () => policy, executionGovernance: bridge }
    }) as unknown as DirectToolDispatchContext

  const desk = createEmployeeActionDesk({
    employeeOf: (sessionId) => {
      const bot = bots.find((one) => sessionId === `chat-${one.id}`)
      return bot ? { bot, isIsolatedStep: false } : null
    },
    actsForOwner: async () => true,
    context: async (employee, input) => ({
      ...contextOf(employee.bot.id as keyof typeof homes, true),
      signal: input.signal
    }),
    installedTool: async () => null
  })

  const runHere = (command: string, cwd: string): Promise<{ isError: boolean; text: string }> =>
    new Promise((done) =>
      execFile('bash', ['-c', command], { cwd }, (error, stdout, stderr) =>
        done({ isError: error !== null, text: stdout + stderr })
      )
    )

  /** A tool of Pelago's own, which every engine reaches through the same door. */
  const tool = async (
    engine: CompanyEngine,
    name: string,
    args: Record<string, unknown>,
    who: keyof typeof homes = 'alice'
  ) => {
    const done = await dispatchDirectToolCall(
      { callId: `c${(calls += 1)}`, name, argsJson: JSON.stringify(args) },
      contextOf(who, engine !== 'Pelago Direct')
    )
    const part = done.kind === 'result' && done.part.kind === 'tool_result' ? done.part : null
    return { ran: part !== null && part.isError !== true, text: part?.text ?? '' }
  }

  /** A command as the engine runs it: Pelago does it itself, or the engine asks, runs it and says that it ended. */
  const run = async (engine: CompanyEngine, command: string, who: keyof typeof homes = 'alice', cwd?: string) => {
    if (engine === 'Pelago Direct') {
      return tool(engine, 'run_shell', { command, ...(cwd === undefined ? {} : { cwd }) }, who)
    }
    const action: EmployeeAction = { kind: 'command', command, cwd: cwd ?? homes[who] }
    const callId = `c${(calls += 1)}`
    const said = await desk.answer({
      sessionId: `chat-${who}`,
      turnId: `turn-${turn}`,
      engine,
      generation: 'g1',
      callId,
      folder: homes[who],
      permission: 'accept-edits',
      action,
      signal: new AbortController().signal
    })
    if (said.kind !== 'allow') {
      return { ran: false, text: said.kind === 'refuse' ? said.reason : said.kind }
    }
    const { isError, text } = await runHere(command, cwd ?? homes[who])
    desk.ended({
      sessionId: `chat-${who}`,
      turnId: `turn-${turn}`,
      callId,
      folder: homes[who],
      action,
      failed: isError,
      tell: (notice) => void told.push(notice)
    })
    return { ran: true, text }
  }

  /** A task on the employee's desk, as the host saves it. */
  const handOut = (body: string, from: { issuerBotId?: string; issuerSessionId?: string } = {}) => {
    const created = store.createDelegation({
      batchId: null,
      expectedCount: null,
      parentDelegationId: null,
      issuerBotId: from.issuerBotId ?? null,
      issuerSessionId: from.issuerSessionId ?? null,
      assigneeBotId: 'alice',
      title: 'A job',
      body,
      acceptanceCriteria: null,
      notifyPolicy: 'each',
      grantScopes: [],
      depth: 0,
      maxRevisions: 2,
      timeoutMs: 600_000,
      routingJson: null
    } as never)
    store.updateDelegation(created.delegationId, {
      assigneeSessionId: 'chat-alice',
      status: 'in_progress'
    } as never)
    return created.delegationId
  }

  return {
    root,
    homes,
    shared,
    store,
    org,
    runtime,
    desk,
    sheets,
    told,
    jobs,
    run,
    tool,
    handOut,
    nextTurn: () => void (turn += 1),
    setTask: (text: string | null) => void (task = text),
    turnId: () => `turn-${turn}`,
    setPolicy: (next: PelagoGovernancePolicy) => void (policy = next),
    setAnswer: (next: typeof answer) => void (answer = next),
    dispose: async () => {
      jobs.disposeAll()
      await jobs.awaitSettled()
      resetSharedFileGuardMemoryForTests()
      org.dispose()
      store.dispose()
      if (before) {
        setAppEnvironment(before)
      }
      await rm(root, { recursive: true, force: true })
    }
  }
}
