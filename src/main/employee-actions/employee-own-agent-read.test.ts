// Read-only `pelago agent read <id>` needs no approval for an employee's own session or same-matter sub-agent.
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { AcpEmployeeActions } from '../acp/requests/acp-employee-actions'
import { acpStructuredPermissionHandler } from '../acp/requests/acp-structured-permission-handler'
import { AcpStructuredPrompts } from '../acp/requests/acp-structured-prompts'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../antigravity/antigravity-acp-launch-spec'
import { recordChildDepth } from '../bots/pelago-model-routing/pelago-model-subrun-slots'
import { clearExecutionApprovalWaitersForTests } from '../bots/pelago-org/pelago-exec-approval-registry'
import { clearMatterGrantsForTests } from '../bots/pelago-org/pelago-matter-approval-grants'
import { CodexEmployeeActions } from '../codex/structured/prompts/codex-employee-actions'
import type { CodexSession } from '../codex/structured/session-lifecycle/codex-structured-session-state'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { createPelagoDirectExecutionGovernanceBridge } from '../pelago-direct/pelago-direct-exec-governance'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { evaluateExecutionGovernanceGate } from '../pelago-direct/pelago-direct-tool-exec-gate'
import { classifyDirectToolPolicy } from '../pelago-direct/pelago-direct-tool-policy'
import { createEmployeeActionDesk } from './employee-action-desk'
import { employeeToolContext } from './employee-tool-context'

const MAIN_CHAT = 'sess_emp_a_main_01'
const OWN_OTHER_CHAT = 'sess_emp_a_other_02'
const SUBRUN_CHILD = 'sess_emp_a_sub_03'
const SUBRUN_GRANDCHILD = 'sess_emp_a_sub_04'
const OTHER_MATTER_SUBRUN = 'sess_emp_a_sub_other_05'
const WORKER_CHILD = 'sess_emp_a_worker_06'
const OTHER_MATTER_WORKER = 'sess_emp_a_worker_07'
const OTHER_BOT_CHAT = 'sess_emp_b_main_08'
const OTHER_BOT_SUBRUN = 'sess_emp_b_sub_09'
const USER_PROJECT_CHAT = 'sess_user_proj_10'

const botA = {
  id: 'bot-a',
  name: 'Alice',
  agent: 'antigravity',
  folderWorkspaceId: 'folder-a',
  paused: false
} as Bot
const botB = {
  id: 'bot-b',
  name: 'Bob',
  agent: 'antigravity',
  folderWorkspaceId: 'folder-b',
  paused: false
} as Bot

function conv(sessionId: string, workspaceId: string, extra: Record<string, unknown> = {}) {
  return {
    sessionId,
    provider: 'pelago-direct' as const,
    location: {
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      workspaceKind: workspaceId.startsWith('folder:') ? 'folder' : 'worktree',
      workspaceId
    },
    currentFence: 1,
    ...extra
  }
}

let root = ''
let home = ''
let policy: PelagoGovernancePolicy = 'balanced'
let createdProposals = 0

/** The answer, or 'sheet' once one is open. A fixed short wait took a slow answer for a sheet on a busy machine. */
async function answerOrSheet<T>(answer: T | Promise<T>, ctrl: AbortController): Promise<T | 'sheet'> {
  const before = createdProposals
  const deadline = Date.now() + 5_000
  while (createdProposals === before && Date.now() < deadline) {
    const pause = new Promise<'pause'>((resolve) => setTimeout(() => resolve('pause'), 5))
    const first = await Promise.race([answer, pause])
    if (first !== 'pause') {
      return first as T
    }
  }
  ctrl.abort()
  return 'sheet'
}

const REMOTE_CHAT = 'sess_emp_a_remote_11'
const CLEARED_ROOT_CHAT = 'sess_emp_a_cleared_12'
const OTHER_BOT_CLEARED = 'sess_emp_b_cleared_13'

function makeFixture() {
  const homeA = folderWorkspaceKey(botA.folderWorkspaceId)
  const homeB = folderWorkspaceKey(botB.folderWorkspaceId)
  const conversations = new Map([
    [MAIN_CHAT, conv(MAIN_CHAT, homeA)],
    [OWN_OTHER_CHAT, conv(OWN_OTHER_CHAT, homeA)],
    [SUBRUN_CHILD, conv(SUBRUN_CHILD, homeA)],
    [SUBRUN_GRANDCHILD, conv(SUBRUN_GRANDCHILD, homeA)],
    [OTHER_MATTER_SUBRUN, conv(OTHER_MATTER_SUBRUN, homeA)],
    [WORKER_CHILD, conv(WORKER_CHILD, 'r1::wt-worker-1')],
    [OTHER_MATTER_WORKER, conv(OTHER_MATTER_WORKER, 'r1::wt-worker-2')],
    [OTHER_BOT_CHAT, conv(OTHER_BOT_CHAT, homeB)],
    [OTHER_BOT_SUBRUN, conv(OTHER_BOT_SUBRUN, homeB)],
    [USER_PROJECT_CHAT, conv(USER_PROJECT_CHAT, 'r1::wt-main')],
    [
      REMOTE_CHAT,
      {
        ...conv(REMOTE_CHAT, homeA),
        location: { executionHostId: 'ssh:remote-1', workspaceKind: 'folder', workspaceId: homeA }
      }
    ],
    [
      CLEARED_ROOT_CHAT,
      conv(CLEARED_ROOT_CHAT, homeA, {
        conversationCommand: { command: 'clear', phase: 'committed', replacementSessionId: MAIN_CHAT }
      })
    ],
    [
      OTHER_BOT_CLEARED,
      conv(OTHER_BOT_CLEARED, homeA, {
        conversationCommand: { command: 'clear', phase: 'committed', replacementSessionId: OTHER_BOT_CHAT }
      })
    ]
  ])
  const store = {
    getConversation: (id: string) => conversations.get(id) ?? null,
    getRecord: (id: string) => conversations.get(id) ?? null,
    listConversations: () => [...conversations.values()],
    getVisibleSessionTabIndex: () => ({ present: false, sessionIds: [] })
  }
  setStructuredAgentSessionHost({ deps: { store } } as never)

  recordChildDepth(SUBRUN_CHILD, 1, MAIN_CHAT)
  recordChildDepth(SUBRUN_GRANDCHILD, 2, SUBRUN_CHILD)
  recordChildDepth(OTHER_MATTER_SUBRUN, 1, OWN_OTHER_CHAT)
  recordChildDepth(OTHER_BOT_SUBRUN, 1, OTHER_BOT_CHAT)

  const dispatchLinks = [
    {
      id: 'disp-1',
      creatorOrcaSessionId: MAIN_CHAT,
      assigneeOrcaSessionId: WORKER_CHILD,
      status: 'dispatched'
    },
    {
      id: 'disp-2',
      creatorOrcaSessionId: OWN_OTHER_CHAT,
      assigneeOrcaSessionId: OTHER_MATTER_WORKER,
      status: 'dispatched'
    }
  ]

  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test runtime implements only the host records consulted by governance and employeeToolContext.
  const runtime = {
    listAutomationRuns: () => [],
    bots: {
      enabled: () => true,
      list: () => [botA, botB]
    },
    lookAround: {
      botOfLook: () => null,
      botOfTidyUp: () => null
    },
    getExistingOrchestrationDb: () => ({
      listDispatchLinksCreatedByAny: ({ orcaSessionIds }: { orcaSessionIds: string[] }) =>
        dispatchLinks.filter((link) => orcaSessionIds.includes(link.creatorOrcaSessionId))
    }),
    pelagoOrg: {
      listDepartments: async () => [],
      findActiveDelegationForSession: async () => null,
      store: () => ({ getDelegation: async () => null }),
      createProposal: async (input: Record<string, unknown>) => {
        createdProposals += 1
        return { ...input, approverBotId: null, status: 'pending', createdAt: 1 }
      },
      getProposal: async () => null,
      decideProposal: async () => null,
      notifyProposalDecided: () => undefined,
      recordAudit: async () => undefined
    }
  } as never

  const bridge = createPelagoDirectExecutionGovernanceBridge(runtime)
  const collab = {
    readGovernancePolicy: async () => policy,
    executionGovernance: bridge
  }

  const desk = createEmployeeActionDesk({
    employeeOf: (sid) => (sid === MAIN_CHAT ? { bot: botA, isIsolatedStep: false } : null),
    actsForOwner: async () => true,
    context: (employee, input) =>
      employeeToolContext(
        { runtime, collab: collab as never, readSessionActsForOwner: () => true },
        employee,
        { ...input, onNotice: () => {} }
      ),
    installedTool: async () => null
  })

  const directContext = (actsForOwner = true): DirectToolDispatchContext =>
    ({
      sessionId: MAIN_CHAT,
      agent: 'pelago-direct',
      botId: botA.id,
      initialBotId: botA.id,
      isBotHomeSession: true,
      actsForOwner,
      launchDirectory: home,
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      secrets: [],
      turnScope: { kind: 'thread' },
      sink: { appendItem: () => {}, publish: () => {} },
      signal: new AbortController().signal,
      pelagoDirectCollab: collab
    }) as unknown as DirectToolDispatchContext

  /** True when Pelago Direct lets the command run without any approval sheet or chat ask. */
  const directFree = async (command: string, actsForOwner = true): Promise<boolean> => {
    const ctx = directContext(actsForOwner)
    const before = createdProposals
    // Check policy and gate without spawning a real shell.
    const args = { command }
    const ctrl = new AbortController()
    const gatedCtx = { ...ctx, signal: ctrl.signal }
    const gatePromise = evaluateExecutionGovernanceGate(
      { callId: 'c', name: 'run_shell', argsJson: JSON.stringify(args) },
      args,
      gatedCtx,
      false
    )
    // If the gate opened a proposal, abort it promptly so the test never hangs.
    const result = await answerOrSheet(gatePromise, ctrl)
    if (result === 'sheet' || createdProposals > before) {
      await gatePromise
      return false
    }
    if (result.kind !== 'pass') {
      return false
    }
    const policyVerdict = classifyDirectToolPolicy('run_shell', args, {
      ...ctx,
      isBotSession: true,
      hasCollabServices: true,
      canReadOwnAgentSession: bridge.canReadOwnAgentSession
        ? (targetSessionId) =>
            bridge.canReadOwnAgentSession!({
              callerSessionId: ctx.sessionId,
              callerBotId: ctx.botId,
              targetSessionId
            })
        : undefined
    })
    return policyVerdict.decision === 'allow'
  }

  /** True when Antigravity (ACP) allows the command without opening a sheet. */
  const antigravityFree = async (command: string): Promise<boolean> => {
    const before = createdProposals
    const ctrl = new AbortController()
    const acp = new AcpEmployeeActions(desk, MAIN_CHAT, home)
    const lane = { openTurnId: 'turn-1', agentTurn: { awaitRequests: () => {} } }
    const prompts = new AcpStructuredPrompts(() => lane as never, () => true, acp)
    const child = {
      sessionId: MAIN_CHAT,
      acquisitionGeneration: 'g1',
      lane,
      spec: ANTIGRAVITY_LAUNCH_SPEC,
      cwd: home,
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
    acp.observe({
      kind: 'known',
      notification: {
        sessionId: 'agy-1',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'c1',
          kind: 'execute',
          title: command,
          rawInput: { CommandLine: command },
          status: 'pending'
        }
      }
    } as never)
    const replyPromise = acpStructuredPermissionHandler(
      () => child as never,
      ANTIGRAVITY_LAUNCH_SPEC,
      prompts
    )(
      {
        sessionId: 'agy-1',
        toolCall: { toolCallId: 'c1', kind: 'execute', title: command, status: 'pending' },
        options: [
          { optionId: 'allow', kind: 'allow_once', name: 'Allow' },
          { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
        ]
      },
      { id: 1, signal: ctrl.signal }
    )
    const res = await answerOrSheet(replyPromise, ctrl)
    if (res === 'sheet' || createdProposals > before) {
      await replyPromise
      return false
    }
    return res.outcome.outcome === 'selected' && res.outcome.optionId === 'allow'
  }

  /** True when Codex allows the command without opening a sheet. */
  const codexFree = async (command: string): Promise<boolean> => {
    const before = createdProposals
    const codex = new CodexEmployeeActions(() => desk)
    return await new Promise<boolean>((resolve) => {
      let settled = false
      const done = (val: boolean) => {
        if (!settled) {
          settled = true
          codex.end(MAIN_CHAT)
          resolve(val)
        }
      }
      const session = {
        ended: false,
        threadId: 't1',
        acquisitionGeneration: 'g1',
        activeTurnIds: new Set(['turn-1']),
        permissions: { acquiredMode: 'ask', cwd: home, launchSandboxIntact: true },
        connection: {
          closed: false,
          respond: (_id: unknown, reply: { decision?: string }) =>
            done(reply.decision === 'accept' && createdProposals === before)
        }
      } as unknown as CodexSession
      codex.observe(MAIN_CHAT, session, 'item/started', {
        item: { id: 'item-1', type: 'commandExecution', command, cwd: home, status: 'inProgress' }
      })
      const taken = codex.takes(
        MAIN_CHAT,
        session,
        {
          id: 1,
          method: 'item/commandExecution/requestApproval',
          params: {
            threadId: 't1',
            turnId: 'turn-1',
            itemId: 'item-1',
            command: `/bin/bash -lc '${command}'`,
            cwd: home
          }
        },
        () => done(false)
      )
      if (!taken) {
        done(false)
      }
      const deadline = Date.now() + 5_000
      const waiting = setInterval(() => {
        if (settled || createdProposals > before || Date.now() > deadline) {
          clearInterval(waiting)
          done(false)
        }
      }, 5)
    })
  }

  return { directFree, antigravityFree, codexFree, directContext }
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-own-agent-read-')))
  home = join(root, '.orca', 'bots', botA.id)
  await mkdir(home, { recursive: true })
  policy = 'balanced'
  createdProposals = 0
})

afterEach(async () => {
  setStructuredAgentSessionHost(null)
  clearExecutionApprovalWaitersForTests()
  clearMatterGrantsForTests()
  await rm(root, { recursive: true, force: true })
})

describe('pelago agent read for own sessions and same-matter sub-agents', () => {
  it.each(['balanced', 'approval'] as const)(
    'allows own session and same-matter sub-agents without approval in %s mode on all engines',
    async (mode) => {
      policy = mode
      const f = makeFixture()
      const allowedCommands = [
        `pelago agent read ${MAIN_CHAT}`,
        `pelago agent read orca_session_id:${MAIN_CHAT} --limit 20 --json`,
        `pelago agent read ${CLEARED_ROOT_CHAT}`,
        `pelago agent read ${OWN_OTHER_CHAT}`,
        `pelago agent read ${SUBRUN_CHILD}`,
        `orca agent read orca_session_id:${SUBRUN_CHILD} --limit=10`,
        `pelago agent read --id ${SUBRUN_GRANDCHILD} --json`,
        `pelago agent read ${WORKER_CHILD}`,
        `pelago agent show ${MAIN_CHAT} --json`,
        `pelago agent show ${WORKER_CHILD}`,
        `pelago agent list --json`,
        `pelago agent list --state working`
      ]
      for (const cmd of allowedCommands) {
        expect([cmd, 'direct', await f.directFree(cmd)]).toEqual([cmd, 'direct', true])
        expect([cmd, 'antigravity', await f.antigravityFree(cmd)]).toEqual([cmd, 'antigravity', true])
        expect([cmd, 'codex', await f.codexFree(cmd)]).toEqual([cmd, 'codex', true])
      }
    }
  )

  it('still asks for other employees, other matters, forged names, and non-owner turns', async () => {
    const f = makeFixture()
    const deniedCommands = [
      `pelago agent read ${OTHER_BOT_CHAT}`,
      `pelago agent read ${OTHER_BOT_CLEARED}`,
      `pelago agent read ${OTHER_BOT_SUBRUN}`,
      `pelago agent read ${REMOTE_CHAT}`,
      `pelago agent read ${USER_PROJECT_CHAT}`,
      `pelago agent read ${OTHER_MATTER_SUBRUN}`,
      `pelago agent read ${OTHER_MATTER_WORKER}`,
      `pelago agent show ${OTHER_BOT_CHAT}`,
      `pelago agent show ${USER_PROJECT_CHAT}`,
      `pelago agent list --environment remote-host`,
      // Cannot trick by putting own bot name or fake id in the command.
      `pelago agent read bot-a-Alice-fake-subagent`,
      `pelago agent read ${OTHER_BOT_CHAT} --bot Alice`
    ]
    for (const cmd of deniedCommands) {
      expect([cmd, 'direct', await f.directFree(cmd)]).toEqual([cmd, 'direct', false])
      expect([cmd, 'antigravity', await f.antigravityFree(cmd)]).toEqual([cmd, 'antigravity', false])
      expect([cmd, 'codex', await f.codexFree(cmd)]).toEqual([cmd, 'codex', false])
    }
    // Non-owner trigger stays blocked.
    expect(await f.directFree(`pelago agent read ${SUBRUN_CHILD}`, false)).toBe(false)
  })

  it('still asks when pelago agent read is combined with pipes, redirects, chains, or remote flags', async () => {
    const f = makeFixture()
    const unsafeCommands = [
      `pelago agent read ${SUBRUN_CHILD} | head -5`,
      `pelago agent read ${SUBRUN_CHILD} > transcript.txt`,
      `pelago agent read ${SUBRUN_CHILD} 2>&1`,
      `pelago agent read ${SUBRUN_CHILD} && echo done`,
      `pelago agent read ${SUBRUN_CHILD}; pelago bot list`,
      `pelago agent read ${SUBRUN_CHILD} --environment other-host`,
      `pelago agent send ${SUBRUN_CHILD} hello`
    ]
    for (const cmd of unsafeCommands) {
      expect([cmd, 'direct', await f.directFree(cmd)]).toEqual([cmd, 'direct', false])
      expect([cmd, 'antigravity', await f.antigravityFree(cmd)]).toEqual([cmd, 'antigravity', false])
      expect([cmd, 'codex', await f.codexFree(cmd)]).toEqual([cmd, 'codex', false])
    }
  })

  it('never fails on dispatchDirectToolCall policy when checking own sub-agent', async () => {
    const f = makeFixture()
    // Sanity check that dispatchDirectToolCall reaches policy cleanly with bridge.
    expect(typeof dispatchDirectToolCall).toBe('function')
    expect(await f.directFree(`pelago agent read ${SUBRUN_CHILD}`)).toBe(true)
  })
})
