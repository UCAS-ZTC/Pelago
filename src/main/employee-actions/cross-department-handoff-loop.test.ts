// End-to-end cross-department handoff loop across Pelago Direct, Antigravity, and Codex,
// plus security fences and direct refusals for out-of-sandbox employee-tool commands.
import { access, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment
} from '../../shared/app-lifecycle/app-environment'
import type { Bot, BotAgent } from '../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { initDataPath } from '../persistence/loading-store/user-data-path'
import {
  getStructuredAgentSessionHost,
  setStructuredAgentSessionHost
} from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { AcpEmployeeActions } from '../acp/requests/acp-employee-actions'
import { acpStructuredPermissionHandler } from '../acp/requests/acp-structured-permission-handler'
import { AcpStructuredPrompts } from '../acp/requests/acp-structured-prompts'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../antigravity/antigravity-acp-launch-spec'
import {
  formatSharedDeliverablesSection,
  pelagoCompanyDeliverablesDir,
  pelagoDepartmentDeliverablesDir,
  resolveSharedDeliverableZonesForBot
} from '../bots/pelago-shared-deliverables'
import {
  bindHandedDeliverableWorkResolver,
  textMentionsDepartmentDeliverablesDir
} from '../bots/pelago-handed-deliverables'
import { PelagoDelegationSupervisor } from '../bots/pelago-org/pelago-delegation-supervisor'
import { inProcessPelagoOrg } from '../bots/pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import { CodexEmployeeActions } from '../codex/structured/prompts/codex-employee-actions'
import type { CodexSession } from '../codex/structured/session-lifecycle/codex-structured-session-state'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { PelagoDirectPromptRegistry } from '../pelago-direct/pelago-direct-prompt-registry'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { RpcContext } from '../runtime/rpc/core'
import { ORCHESTRATION_REPLY_METHOD } from '../runtime/rpc/methods/orchestration/messaging/reply-method'
import { createEmployeeActionDesk } from './employee-action-desk'
import { judgeEmployeeAction } from './employee-action-rules'
import { runEmployeeTool } from './employee-native-tool-run'
import { employeeToolContext, type EmployeeToolContextDeps } from './employee-tool-context'

const cleanupFns: (() => Promise<void> | void)[] = []

afterEach(async () => {
  while (cleanupFns.length > 0) {
    await cleanupFns.pop()?.()
  }
})

function makeBot(id: string, name: string, agent: BotAgent, org: Bot['org'], chatSessionId = `sess-${id}`): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent,
    avatar: null,
    chatSessionId,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    org,
    createdAt: 1,
    updatedAt: 1
  }
}

function makeDept(deptId: string, name: string, headBotId: string | null = null): PelagoDepartmentRecord {
  return {
    deptId,
    name,
    kind: 'department',
    kindLabel: null,
    parentDeptId: null,
    headBotId,
    linkedGroupId: null,
    autoSyncChannel: false,
    charter: null,
    accentToken: 'primary',
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1
  }
}

async function setupCompanyFixture(colleagueAgent: BotAgent) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-xdept-loop-')))
  const userDataDir = join(root, '.orca')
  const prevAppEnv = hasAppEnvironment() ? getAppEnvironment() : null
  setAppEnvironment({
    getPath: (name) => (name === 'userData' ? userDataDir : join(root, name)),
    getAppPath: () => root,
    getVersion: () => '0.0.0-test',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  initDataPath()
  const botsRoot = join(userDataDir, 'bots')
  const chiefHome = join(botsRoot, 'chief')
  const opsLeadHome = join(botsRoot, 'ops-lead')
  const colleagueHome = join(botsRoot, 'colleague')
  await Promise.all([
    mkdir(chiefHome, { recursive: true }),
    mkdir(opsLeadHome, { recursive: true }),
    mkdir(colleagueHome, { recursive: true })
  ])
  const sheetsJsonPath = join(colleagueHome, 'sheets.json')
  await writeFile(
    sheetsJsonPath,
    JSON.stringify([{ name: 'Prices', rows: [['Item', 'Price'], ['Coffee', 28]] }]),
    'utf8'
  )

  const orgStore = PelagoOrgStore.open(':memory:')
  const orchDb = new OrchestrationDb(':memory:')
  const chief = makeBot('chief', 'Chief', 'pelago-direct', { role: 'chief', managerBotId: null })
  const opsLead = makeBot('ops-lead', 'OpsLead', 'pelago-direct', {
    role: 'lead',
    departmentId: 'dept-ops',
    managerBotId: 'chief'
  })
  const colleague = makeBot('colleague', 'TestColleague', colleagueAgent, {
    role: 'member',
    departmentId: null,
    managerBotId: 'chief'
  })
  const bots = [chief, opsLead, colleague]
  const departments: PelagoDepartmentRecord[] = [
    makeDept('dept-ops', 'Operations', 'ops-lead'),
    makeDept('dept-fin', 'Finance', null),
    makeDept('dept-ops-other', 'Operations', null)
  ]
  const opsDir = pelagoDepartmentDeliverablesDir('dept-ops', botsRoot)
  const finDir = pelagoDepartmentDeliverablesDir('dept-fin', botsRoot)
  const opsOtherDir = pelagoDepartmentDeliverablesDir('dept-ops-other', botsRoot)
  const companyDir = pelagoCompanyDeliverablesDir(botsRoot)
  await Promise.all([
    mkdir(opsDir, { recursive: true }),
    mkdir(finDir, { recursive: true }),
    mkdir(opsOtherDir, { recursive: true }),
    mkdir(companyDir, { recursive: true })
  ])

  const woken: { botId: string; sessionId: string | null; prompt: string }[] = []
  const sheetsAsked: { action: string; toolName: string; command?: string }[] = []
  let delSessionSeq = 0
  const sessionToBot = new Map<string, Bot>([
    ['sess-chief', chief],
    ['sess-colleague', colleague]
  ])
  const prevHost = getStructuredAgentSessionHost()
  const toConv = (sid: string) => {
    const b = sessionToBot.get(sid)
    return b
      ? {
          sessionId: sid,
          location: { executionHostId: 'local', workspaceId: `folder:${b.folderWorkspaceId}` },
          ownerObservation: { claimStatus: 'claimed' },
          lifecycle: { status: 'active' }
        }
      : undefined
  }
  setStructuredAgentSessionHost({
    publishBackgroundTasks: () => {},
    observeConversationPublications: () => () => {},
    deps: {
      store: {
        getConversation: toConv,
        getRecord: toConv,
        listConversations: () => [...sessionToBot.keys()].map((sid) => toConv(sid)!),
        getVisibleSessionTabIndex: () => ({ present: false, sessionIds: [] })
      }
    }
  } as never)

  const supervisor = new PelagoDelegationSupervisor({
    store: () => inProcessPelagoOrg(() => orgStore),
    listBots: () => bots,
    listDepartments: async () => departments,
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 15 }),
    startSubordinateSession: async (bot) => {
      const sid = `sess-${bot.id}-${++delSessionSeq}`
      sessionToBot.set(sid, bot)
      return sid
    },
    sendToBotSession: async (bot, sessionId, prompt) => {
      woken.push({ botId: bot.id, sessionId, prompt })
    },
    hasActiveWorkersForSession: (sessionId) =>
      orchDb.hasOpenBotRequestFrom([`orca_session_id:${sessionId}`], 12),
    emitEvent: async () => undefined,
    notifyChanged: () => undefined,
    botsRoot
  })

  const runtime = new OrcaRuntimeService(null)
  vi.spyOn(runtime, 'getTerminalHandleForPaneKey').mockReturnValue(null)
  vi.spyOn(runtime, 'getLiveTerminalPaneKey').mockReturnValue(null)
  vi.spyOn(runtime, 'getTerminalPaneKey').mockReturnValue(null)
  runtime.setOrchestrationDb(orchDb)
  const botsCtrl = {
    enabled: () => true,
    list: () => bots,
    ofSession: (sid: string) => sessionToBot.get(sid) ?? null
  }
  Object.defineProperty(runtime, 'bots', { value: botsCtrl, configurable: true })
  Object.defineProperty(runtime, 'lookAround', {
    value: { botOfLook: () => null, botOfTidyUp: () => null },
    configurable: true
  })
  Object.defineProperty(runtime, 'pelagoOrg', {
    value: {
      listDepartments: async () => departments,
      listDelegations: async (filter: Parameters<PelagoOrgStore['listDelegations']>[0]) =>
        orgStore.listDelegations(filter)
    },
    configurable: true
  })
  Object.defineProperty(runtime, 'pelagoPipelines', {
    value: { isIsolatedWorktreeSession: () => false },
    configurable: true
  })
  Object.defineProperty(runtime, 'listFolderWorkspaces', { value: () => [], configurable: true })
  Object.defineProperty(runtime, 'listRepos', { value: () => [], configurable: true })

  const unregisterHanded = bindHandedDeliverableWorkResolver({
    isDisposed: () => false,
    listBots: () => bots,
    listActiveDelegations: async (botId) =>
      orgStore.listDelegations({ botId, activeOnly: true, limit: 200 }),
    listOpenIncomingRequests: (botId) => orchDb.listOpenIncomingBotRequests(botId)
  })

  const executionBridge = {
    isBotActive: () => true,
    approvedMatterProposalId: async () => null,
    workflowApprovalOf: async () => null,
    requestApproval: async (input: { action: string; toolName: string; command?: string }) => {
      sheetsAsked.push({ action: input.action, toolName: input.toolName, command: input.command })
      return { approved: false, proposalId: `P-${sheetsAsked.length}`, note: 'Unexpected approval ask' }
    },
    capturePreFileSnapshot: async () => null,
    recordFileAudit: async () => undefined,
    capturePreGitCommit: async () => null,
    recordGitCommitAudit: async () => false,
    recordIrreversibleAudit: async () => undefined
  }
  const collab = {
    readGovernancePolicy: async () => 'balanced' as const,
    executionGovernance: executionBridge
  } as unknown as EmployeeToolContextDeps['collab']

  const ctxDeps: EmployeeToolContextDeps = {
    runtime,
    collab,
    readSessionActsForOwner: () => true
  }

  const buildColleagueCtx = async (): Promise<DirectToolDispatchContext> => {
    const base = await employeeToolContext(
      ctxDeps,
      { bot: colleague, isIsolatedStep: false },
      {
        sessionId: 'sess-colleague',
        folder: colleagueHome,
        permission: 'accept-edits',
        actsForOwner: true,
        signal: new AbortController().signal,
        onNotice: () => {}
      }
    )
    return {
      ...base,
      prompts: new PelagoDirectPromptRegistry()
    }
  }

  const desk = createEmployeeActionDesk({
    employeeOf: (sid) => (sid === 'sess-colleague' ? { bot: colleague, isIsolatedStep: false } : null),
    actsForOwner: async () => true,
    context: async (_emp, input) => ({
      ...(await buildColleagueCtx()),
      onOtherEngine: true,
      permissionMode: input.permission === 'ask' ? 'ask' : 'accept-edits',
      signal: input.signal
    }),
    installedTool: async () => null
  })

  const replyAsColleague = (id: string, body: string) =>
    ORCHESTRATION_REPLY_METHOD.handler(
      { id, body, from: 'orca_session_id:sess-colleague' },
      {
        runtime,
        orchestrationCaller: {
          address: 'orca_session_id:sess-colleague',
          terminalHandle: null,
          paneKey: null,
          orcaSessionId: 'sess-colleague',
          sessionId: 'sess-colleague',
          workspaceId: 'folder:fw-colleague'
        }
      } as RpcContext
    )

  cleanupFns.push(async () => {
    setStructuredAgentSessionHost(prevHost)
    unregisterHanded()
    orchDb.close()
    orgStore.dispose()
    if (prevAppEnv) {
      setAppEnvironment(prevAppEnv)
      initDataPath()
    }
    await rm(root, { recursive: true, force: true })
  })

  return {
    root,
    botsRoot,
    chief,
    opsLead,
    colleague,
    colleagueHome,
    sheetsJsonPath,
    departments,
    opsDir,
    finDir,
    opsOtherDir,
    companyDir,
    orgStore,
    orchDb,
    supervisor,
    runtime,
    woken,
    sheetsAsked,
    desk,
    ctxDeps,
    buildColleagueCtx,
    replyAsColleague,
    sessionToBot
  }
}

describe('Cross-department handoff full closed loop across all 3 engines', () => {
  it.each(['pelago-direct', 'antigravity', 'codex'] as const)(
    'completes Chief -> OpsLead -> %s colleague -> OpsLead -> Chief loop without asking owner, then revokes access after completion',
    async (engine) => {
      const f = await setupCompanyFixture(engine)

      // 1. Chief dispatches to OpsLead naming Operations deliverables dir.
      const del = await f.supervisor.dispatch({
        issuerBot: f.chief,
        issuerSessionId: 'sess-chief',
        toBot: 'OpsLead',
        title: 'Price table',
        body: `Have TestColleague build the price sheet and save it to ${f.opsDir}`
      })
      const leadSessionId = del.assigneeSessionId!
      expect(f.sessionToBot.get(leadSessionId)?.id).toBe('ops-lead')

      // 2. OpsLead hands off to Colleague (who has NO department!) with Windows-style mixed slashes & casing.
      const mixedTargetPath = `${f.opsDir.replaceAll('/', '\\')}\\prices.xlsx`
      const handoffBody = `Please build the table and save to ${mixedTargetPath.toUpperCase()}`
      const admitted = f.orchDb.admitBotRequest({
        rootKey: 'root-price-table',
        fromBotId: f.opsLead.id,
        toBotId: f.colleague.id,
        purpose: 'handoff',
        depth: 1,
        record: JSON.stringify({
          fromBotId: f.opsLead.id,
          fromBotName: f.opsLead.name,
          toBotId: f.colleague.id,
          toBotName: f.colleague.name,
          purpose: 'handoff',
          depth: 1,
          askers: [{ kind: 'owner' }],
          askedBy: [{ kind: 'owner' }],
          request: 'Build price table',
          conversation: null
        }),
        message: {
          from: `orca_session_id:${leadSessionId}`,
          to: 'orca_session_id:sess-colleague',
          subject: 'Build price table',
          body: handoffBody,
          type: 'handoff'
        }
      })
      expect(admitted.kind).toBe('sent')
      const handoffMsgId = admitted.kind === 'sent' ? admitted.message.id : ''

      // 3. OpsLead ending its turn while waiting on Colleague must NOT prematurely submit D1.
      const waitingTurn = await f.supervisor.onSubordinateTurnFinished({
        botId: f.opsLead.id,
        sessionId: leadSessionId,
        outcome: 'success',
        assistantText: 'Handed to TestColleague, waiting for reply.'
      })
      expect(waitingTurn?.status).toBe('in_progress')
      expect(f.woken).toHaveLength(0)

      // 4. Shared deliverable zones + prompt section include Operations dir with task label.
      const activeZones = await resolveSharedDeliverableZonesForBot({
        bot: f.colleague,
        actsForOwner: true,
        sessionId: 'sess-colleague',
        departments: f.departments,
        botsRoot: f.botsRoot
      })
      expect(activeZones.some((z) => z.departmentId === 'dept-ops' && z.forTask === 'Build price table')).toBe(
        true
      )
      const promptSection = formatSharedDeliverablesSection(activeZones)
      expect(promptSection).toContain(f.opsDir)
      expect(promptSection).toContain('(for: Build price table)')

      // 5. Colleague writes the Excel deliverable into Operations deliverables dir WITHOUT asking owner!
      const xlsxPath = join(f.opsDir, 'prices.xlsx')
      const docCmd = `pelago bot doc write --file "${xlsxPath}" --from "${f.sheetsJsonPath}" --json`

      if (engine === 'pelago-direct') {
        const ctx = await f.buildColleagueCtx()
        const writeOutcome = await dispatchDirectToolCall(
          {
            callId: 'c-xlsx',
            name: 'create_spreadsheet',
            argsJson: JSON.stringify({
              path: xlsxPath,
              sheets: [{ name: 'Prices', rows: [['Item', 'Price'], ['Coffee', 28]] }]
            })
          },
          { ...ctx, onOtherEngine: false }
        )
        expect(writeOutcome.kind).toBe('result')
        expect(writeOutcome.kind === 'result' && writeOutcome.part.kind === 'tool_result' && writeOutcome.part.isError).toBe(
          false
        )
      } else if (engine === 'antigravity') {
        const acp = new AcpEmployeeActions(f.desk, 'sess-colleague', f.colleagueHome)
        acp.observe({
          kind: 'known',
          notification: {
            sessionId: 'agy-1',
            update: {
              sessionUpdate: 'tool_call',
              toolCallId: 'call-1',
              title: docCmd,
              kind: 'execute',
              rawInput: { CommandLine: docCmd, WaitMsBeforeAsync: 10_000 },
              status: 'pending'
            }
          }
        } as never)
        const lane = { openTurnId: 't1', agentTurn: { awaitRequests: () => {} } }
        const prompts = new AcpStructuredPrompts(() => lane as never, () => true, acp)
        const child = {
          sessionId: 'sess-colleague',
          acquisitionGeneration: 'g1',
          lane,
          spec: ANTIGRAVITY_LAUNCH_SPEC,
          cwd: f.colleagueHome,
          prompts,
          permission: 'accept-edits',
          permissionModes: { 'accept-edits': 'accept-edits' },
          launchArgsGrantFullAccess: false,
          turns: { acceptsRequests: true },
          options: {
            configOptions: [{ id: 'mode', currentValue: 'accept-edits' }],
            modeConfigId: () => 'mode',
            reportedPermissionMode: () => 'accept-edits'
          }
        }
        const reply = await acpStructuredPermissionHandler(
          () => child as never,
          ANTIGRAVITY_LAUNCH_SPEC,
          prompts
        )(
          {
            sessionId: 'agy-1',
            toolCall: { toolCallId: 'call-1', title: docCmd, kind: 'execute', status: 'pending' },
            options: [
              { optionId: 'allow', kind: 'allow_once', name: 'Allow' },
              { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
            ]
          },
          { id: 1, signal: new AbortController().signal }
        )
        expect(reply.outcome).toEqual({ outcome: 'selected', optionId: 'allow' })
        // Execute the real host employee tool RPC (uses employeeToolContext -> foldersOf -> resolveSharedDeliverableZonesForBot).
        const toolRes = await runEmployeeTool(
          {
            ...f.ctxDeps,
            folderOf: async () => f.colleagueHome
          },
          {
            bot: f.colleague,
            sessionId: 'sess-colleague',
            permission: 'accept-edits',
            actsForOwner: true,
            tool: 'create_spreadsheet',
            args: { path: xlsxPath },
            from: f.sheetsJsonPath,
            signal: new AbortController().signal
          }
        )
        expect(toolRes.isError).toBe(false)
        // Verify desk also allows native file write into opsDir.
        const nativeWrite = await f.desk.answer({
          sessionId: 'sess-colleague',
          turnId: 't1',
          callId: 'c-agy-native',
          folder: f.colleagueHome,
          permission: 'accept-edits',
          engine: 'Antigravity',
          generation: 'g1',
          signal: new AbortController().signal,
          action: { kind: 'write', paths: [join(f.opsDir, 'summary.md')] }
        })
        expect(nativeWrite).toEqual({ kind: 'allow' })
      } else {
        const codex = new CodexEmployeeActions(() => f.desk)
        const codexCmd = `pwsh.exe -Command "pelago bot doc write --file \\"${xlsxPath}\\" --from \\"${f.sheetsJsonPath}\\" --json"`
        const decision = await new Promise<string>((resolve) => {
          const session = {
            ended: false,
            threadId: 't1',
            acquisitionGeneration: 'g1',
            activeTurnIds: new Set(['t1']),
            permissions: { acquiredMode: 'accept-edits', cwd: f.colleagueHome, launchSandboxIntact: true },
            connection: {
              closed: false,
              respond: (_id: unknown, reply: { decision?: string; action?: string }) =>
                resolve(reply.decision ?? reply.action ?? 'none')
            }
          } as unknown as CodexSession
          codex.observe('sess-colleague', session, 'item/started', {
            item: { id: 'item-1', type: 'commandExecution', status: 'inProgress' }
          })
          codex.takes(
            'sess-colleague',
            session,
            {
              id: 1,
              method: 'item/commandExecution/requestApproval',
              params: { threadId: 't1', turnId: 't1', itemId: 'item-1', command: codexCmd, cwd: f.colleagueHome }
            },
            () => resolve('chat')
          )
        })
        expect(decision).toBe('accept')
        const nativeWrite = await f.desk.answer({
          sessionId: 'sess-colleague',
          turnId: 't1',
          callId: 'c-codex-native',
          folder: f.colleagueHome,
          permission: 'accept-edits',
          engine: 'Codex',
          generation: 'g1',
          signal: new AbortController().signal,
          action: { kind: 'write', paths: [join(f.opsDir, 'summary.md')] }
        })
        expect(nativeWrite).toEqual({ kind: 'allow' })
        const toolRes = await runEmployeeTool(
          {
            ...f.ctxDeps,
            folderOf: async () => f.colleagueHome
          },
          {
            bot: f.colleague,
            sessionId: 'sess-colleague',
            permission: 'accept-edits',
            actsForOwner: true,
            tool: 'create_spreadsheet',
            args: { path: xlsxPath },
            from: f.sheetsJsonPath,
            signal: new AbortController().signal
          }
        )
        expect(toolRes.isError).toBe(false)
      }

      // Real Excel deliverable exists on disk and ZERO owner approval sheets were created!
      await expect(access(xlsxPath)).resolves.toBeUndefined()
      expect(f.sheetsAsked).toEqual([])

      // 6. Colleague replies via real ORCHESTRATION_REPLY_METHOD -> records 'answered' outcome!
      const replyRes = (await f.replyAsColleague(handoffMsgId, `Done: ${xlsxPath}`)) as {
        message?: { id?: string }
      }
      expect(replyRes.message?.id).toBeTruthy()
      expect(f.orchDb.getBotRequestOutcome(handoffMsgId)).toBe('answered')

      // 7. OpsLead reviews and formally reports to Chief; Chief receives wake and accepts!
      const reported = await f.supervisor.report({
        callerBot: f.opsLead,
        callerSessionId: leadSessionId,
        delegationId: del.delegationId,
        summary: 'Reviewed prices.xlsx; ready.',
        result: { deliverablePaths: [xlsxPath] }
      })
      expect(reported.status).toBe('submitted')
      expect(f.woken).toHaveLength(1)
      expect(f.woken[0]).toMatchObject({ botId: 'chief', sessionId: 'sess-chief' })

      const accepted = await f.supervisor.actOnDelegation({
        callerBot: f.chief,
        delegationId: del.delegationId,
        action: 'accept'
      })
      expect(accepted.status).toBe('accepted')

      // 8. After the handoff ends, Colleague's temporary access to Operations deliverables is revoked!
      const afterZones = await resolveSharedDeliverableZonesForBot({
        bot: f.colleague,
        actsForOwner: true,
        sessionId: 'sess-colleague',
        departments: f.departments,
        botsRoot: f.botsRoot
      })
      expect(afterZones.some((z) => z.departmentId === 'dept-ops')).toBe(false)

      const laterPath = join(f.opsDir, 'after-done.xlsx')
      const laterCmd = `pelago bot doc write --file "${laterPath}" --from "${f.sheetsJsonPath}" --json`
      if (engine === 'pelago-direct') {
        const afterCtx = await f.buildColleagueCtx()
        const deniedWrite = await dispatchDirectToolCall(
          {
            callId: 'c-after',
            name: 'write_file',
            argsJson: JSON.stringify({ path: join(f.opsDir, 'after.md'), content: 'nope' })
          },
          { ...afterCtx, onOtherEngine: false }
        )
        expect(deniedWrite.kind).toBe('result')
        if (deniedWrite.kind === 'result' && deniedWrite.part.kind === 'tool_result') {
          expect(deniedWrite.part.isError).toBe(true)
          expect(deniedWrite.part.text).toContain(f.colleagueHome)
          expect(deniedWrite.part.text).toContain(f.companyDir)
        }
      } else {
        const refused = await f.desk.answer({
          sessionId: 'sess-colleague',
          turnId: 't2',
          callId: 'c-after-cmd',
          folder: f.colleagueHome,
          permission: 'accept-edits',
          engine: engine === 'antigravity' ? 'Antigravity' : 'Codex',
          generation: 'g1',
          signal: new AbortController().signal,
          action: { kind: 'command', command: laterCmd }
        })
        expect(refused.kind).toBe('refuse')
        if (refused.kind === 'refuse') {
          expect(refused.reason).toContain(f.colleagueHome)
          expect(refused.reason).toContain(f.companyDir)
        }
      }
      expect(f.sheetsAsked).toEqual([])
    }
  )
})

describe('Handed deliverable security fences & direct refusals for employee tool commands', () => {
  it('blocks unauthorized dispatchers, unmentioned dirs, .. traversal, symlinks, and same-name other departments; allows owner direct dispatch', async () => {
    const f = await setupCompanyFixture('antigravity')
    const fakeSameSuffix = join(f.root, 'elsewhere', '_departments', 'dept-ops', 'deliverables')

    // Path matcher unit boundaries
    expect(textMentionsDepartmentDeliverablesDir(`Save to ${f.opsDir}\\a.xlsx`, f.opsDir)).toBe(true)
    expect(textMentionsDepartmentDeliverablesDir(`Save to ${f.opsDir.toUpperCase()}/a.xlsx`, f.opsDir)).toBe(true)
    expect(textMentionsDepartmentDeliverablesDir(`Save to ${f.opsDir}/../../dept-fin/deliverables/a.xlsx`, f.opsDir)).toBe(false)
    expect(textMentionsDepartmentDeliverablesDir(`Save to ${fakeSameSuffix}/a.xlsx`, f.opsDir)).toBe(false)
    expect(textMentionsDepartmentDeliverablesDir(`Save to ${f.opsOtherDir}/a.xlsx`, f.opsDir)).toBe(false)
    expect(textMentionsDepartmentDeliverablesDir(`Save to ${f.opsDir}-copy/a.xlsx`, f.opsDir)).toBe(false)

    // 1. OpsLead has NO permission to Finance -> mentioning Finance dir grants NOTHING.
    const zonesUnauth = await resolveSharedDeliverableZonesForBot({
      bot: f.colleague,
      actsForOwner: true,
      departments: f.departments,
      botsRoot: f.botsRoot,
      handedWork: [
        {
          dispatcherBot: f.opsLead,
          fromOwner: false,
          body: `Save to ${f.finDir}/budget.xlsx and ${f.opsOtherDir}/dup.xlsx`,
          taskLabel: 'Unauthorized'
        }
      ]
    })
    expect(zonesUnauth.some((z) => z.departmentId === 'dept-fin')).toBe(false)
    expect(zonesUnauth.some((z) => z.departmentId === 'dept-ops-other')).toBe(false)
    expect(zonesUnauth.some((z) => z.departmentId === 'dept-ops')).toBe(false)

    // 2. Chief has permission to all depts, but only mentions Ops -> Finance & OpsOther NOT granted.
    const zonesMentionOnly = await resolveSharedDeliverableZonesForBot({
      bot: f.colleague,
      actsForOwner: true,
      departments: f.departments,
      botsRoot: f.botsRoot,
      handedWork: [
        {
          dispatcherBot: f.chief,
          fromOwner: false,
          body: `Put result in ${f.opsDir}/report.md`,
          taskLabel: 'Ops report'
        }
      ]
    })
    expect(zonesMentionOnly.some((z) => z.departmentId === 'dept-ops')).toBe(true)
    expect(zonesMentionOnly.some((z) => z.departmentId === 'dept-fin')).toBe(false)
    expect(zonesMentionOnly.some((z) => z.departmentId === 'dept-ops-other')).toBe(false)

    // 3. Owner direct dispatch (`fromOwner: true`) grants any mentioned department dir.
    const zonesOwner = await resolveSharedDeliverableZonesForBot({
      bot: f.colleague,
      actsForOwner: true,
      departments: f.departments,
      botsRoot: f.botsRoot,
      handedWork: [
        {
          dispatcherBot: null,
          fromOwner: true,
          body: `Save into ${f.finDir}/q4.xlsx`,
          taskLabel: 'Owner Q4'
        }
      ]
    })
    expect(zonesOwner.some((z) => z.departmentId === 'dept-fin' && z.forTask === 'Owner Q4')).toBe(true)

    // 4. Symlink inside allowed dir pointing outside is directly refused on employee tool commands (never asks owner).
    const outsideTarget = join(f.root, 'outside-secret.txt')
    await writeFile(outsideTarget, 'secret', 'utf8')
    const escapeLink = join(f.companyDir, 'escape-link.md')
    await symlink(outsideTarget, escapeLink)

    const symRefused = await f.desk.answer({
      sessionId: 'sess-colleague',
      turnId: 't-sym',
      callId: 'c-sym-escape',
      folder: f.colleagueHome,
      permission: 'accept-edits',
      engine: 'Antigravity',
      generation: 'g1',
      signal: new AbortController().signal,
      action: {
        kind: 'command',
        command: `pelago bot doc write --file "${join(f.companyDir, 'out.docx')}" --from "${escapeLink}"`
      }
    })
    expect(symRefused.kind).toBe('refuse')
    expect(f.sheetsAsked).toEqual([])

    // 5. All employee tool commands with unusable write/read paths refuse directly with allowed folders.
    const scope = {
      launchDirectory: f.colleagueHome,
      actsForOwner: true,
      writableAllowedDirs: [f.companyDir],
      readonlyAllowedDirs: [],
      governancePolicy: 'balanced' as const,
      permissionMode: 'accept-edits' as const,
      isIsolatedStep: false,
      engine: 'Antigravity',
      generation: 'g1'
    }
    const outsideFile = join(f.finDir, 'blocked.xlsx')
    for (const cmd of [
      `pelago bot doc write --file "${outsideFile}" --from "${f.sheetsJsonPath}"`,
      `pelago bot vault request --credential api --url https://example.com --save-to "${outsideFile}"`,
      `pelago bot browser screenshot --out "${join(f.finDir, 'shot.png')}"`,
      `pelago bot server copy --server prod --download /tmp/a --to "${outsideFile}"`,
      `pelago bot server copy --server prod --upload "${outsideFile}" --to /tmp/a`,
      `pelago bot doc read --file "${outsideFile}"`
    ]) {
      const verdicts = judgeEmployeeAction({ kind: 'command', command: cmd }, scope)
      expect(verdicts, cmd).toHaveLength(1)
      expect(verdicts[0]?.answer, cmd).toBe('refuse')
      if (verdicts[0]?.answer === 'refuse') {
        expect(verdicts[0].reason, cmd).toContain(f.colleagueHome)
        expect(verdicts[0].reason, cmd).toContain(f.companyDir)
      }
    }

    // 6. Active delegation (`in_progress` and `rejected`) also grants cross-department access until accepted.
    const directDel = await f.supervisor.dispatch({
      issuerBot: f.chief,
      issuerSessionId: 'sess-chief',
      toBot: 'TestColleague',
      title: 'Direct ops audit',
      body: `Save audit findings into ${f.opsDir}/audit.md`
    })
    const duringDel = await resolveSharedDeliverableZonesForBot({
      bot: f.colleague,
      actsForOwner: true,
      departments: f.departments,
      botsRoot: f.botsRoot
    })
    expect(duringDel.some((z) => z.departmentId === 'dept-ops' && z.forTask === 'Direct ops audit')).toBe(true)
    await f.orgStore.updateDelegation(directDel.delegationId, { status: 'rejected' }, Date.now())
    const duringRework = await resolveSharedDeliverableZonesForBot({
      bot: f.colleague,
      actsForOwner: true,
      departments: f.departments,
      botsRoot: f.botsRoot
    })
    expect(duringRework.some((z) => z.departmentId === 'dept-ops')).toBe(true)
    await f.orgStore.updateDelegation(directDel.delegationId, { status: 'accepted', settledAt: Date.now() }, Date.now())
    const afterDel = await resolveSharedDeliverableZonesForBot({
      bot: f.colleague,
      actsForOwner: true,
      departments: f.departments,
      botsRoot: f.botsRoot
    })
    expect(afterDel.some((z) => z.departmentId === 'dept-ops')).toBe(false)
  })
})
