// Cross-engine verification of standing permissions, host read-only MCP queries, anti-injection taint,
// sub-agent inheritance, digest invalidation, strict mode, restart persistence, and always-ask invariants
// across Pelago Direct, Antigravity (ACP), and Codex.
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { PelagoExecProposalPayload } from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { RequestPermissionRequest } from '../acp/generated/acp-protocol.generated'
import { AcpEmployeeActions } from '../acp/requests/acp-employee-actions'
import { acpStructuredPermissionHandler } from '../acp/requests/acp-structured-permission-handler'
import { AcpStructuredPrompts } from '../acp/requests/acp-structured-prompts'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../antigravity/antigravity-acp-launch-spec'
import { recordChildDepth } from '../bots/pelago-model-routing/pelago-model-subrun-slots'
import { clearExecutionApprovalWaitersForTests } from '../bots/pelago-org/pelago-exec-approval-registry'
import { clearMatterGrantsForTests } from '../bots/pelago-org/pelago-matter-approval-grants'
import { PelagoOrgHost } from '../bots/pelago-org/pelago-org-host'
import { inProcessPelagoOrg } from '../bots/pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import { decideAndApplyPelagoProposal } from '../bots/pelago-org/pelago-proposal-decision'
import { CodexEmployeeActions } from '../codex/structured/prompts/codex-employee-actions'
import type { CodexSession } from '../codex/structured/session-lifecycle/codex-structured-session-state'
import { createPelagoDirectExecutionGovernanceBridge } from '../pelago-direct/pelago-direct-exec-governance'
import { classifyExecutionGovernanceGate } from '../pelago-direct/pelago-direct-governance-policy'
import { isOneRepeatTooMany } from '../pelago-direct/pelago-direct-repeat-guard'
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import { dispatchDirectMcpToolCall } from '../pelago-direct/pelago-direct-tool-dispatch-executors'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { resolveAuthorizedSharedDeliverableFlags } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { evaluateExecutionGovernanceGate } from '../pelago-direct/pelago-direct-tool-exec-gate'
import { classifyDirectToolPolicy } from '../pelago-direct/pelago-direct-tool-policy'
import {
  clearTurnExternalReadsForTests,
  markTurnReadExternalContent,
  noteSessionTurn
} from '../pelago-direct/pelago-direct-turn-external-reads'
import { createEmployeeActionDesk, type EmployeeActionDeskPorts } from './employee-action-desk'
import { pathsStayInside } from './employee-action-places'

type Outcome = 'runs' | 'sheet' | 'chat' | 'refused'
const POLICIES = ['balanced', 'autonomous', 'approval'] as const

function makeToolMeta(
  rawToolName: string,
  overrides: Partial<PelagoDirectMcpToolMeta> = {}
): PelagoDirectMcpToolMeta {
  const serverName = overrides.serverName ?? 'shop'
  const qualifiedName = `mcp__${serverName}__${rawToolName}`
  return {
    qualifiedName,
    serverId: 'srv-shop-1',
    serverTitle: 'Shop',
    serverSource: 'host',
    serverName,
    serverDigest: 'digest-v1',
    rawToolName,
    displayToolName: rawToolName,
    description: '',
    readOnlyHint: false,
    destructiveHint: false,
    hasToolHints: false,
    irTool: { name: qualifiedName, description: '', inputSchema: { type: 'object' } },
    ...overrides
  }
}

async function createStandingBench() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-standing-engines-')))
  const home = join(root, '.orca', 'bots', 'bot-1')
  const dbPath = join(root, 'pelago-org.sqlite')
  await mkdir(home, { recursive: true })
  await writeFile(join(home, 'notes.md'), 'hello')
  await writeFile(join(home, '.env'), ['API', 'KEY=placeholder'].join('_'))
  await writeFile(join(home, 'SOUL.md'), 'persona')

  let store = PelagoOrgStore.open(dbPath)
  let policy: PelagoGovernancePolicy = 'balanced'
  let activeTurn = 'turn-1'
  let ownerActing = true
  let isolatedStep = false
  let autoApproveSheets = true
  const seenPayloads: PelagoExecProposalPayload[] = []
  const bot = { id: 'bot-1', name: 'Nora', agent: 'antigravity', paused: false, chatSessionId: 'chat-1' } as Bot
  const installed = new Map<string, PelagoDirectMcpToolMeta>()

  let orgHost!: PelagoOrgHost
  const runtime = {
    bots: { enabled: () => true, list: () => [bot] },
    listAutomationRuns: () => [],
    requireStore: () => ({ listAutomations: () => [] }),
    notifyBotsChanged: () => undefined,
    get pelagoOrg() {
      return orgHost
    }
  } as never

  const openHost = () => {
    orgHost = new PelagoOrgHost({
      db: { org: () => inProcessPelagoOrg(() => store) },
      runtime: () => runtime,
      notify: () => undefined
    })
    orgHost.store()
  }
  openHost()

  const attachAutoDecider = () => {
    const origCreate = orgHost.createProposal.bind(orgHost)
    orgHost.createProposal = async (input) => {
      const created = await origCreate(input)
      seenPayloads.push(JSON.parse(created.payloadJson) as PelagoExecProposalPayload)
      setImmediate(() => {
        void decideAndApplyPelagoProposal(runtime, {
          proposalId: created.proposalId,
          decision: autoApproveSheets ? 'approved' : 'rejected',
          origin: 'desktop'
        })
      })
      return created
    }
  }
  attachAutoDecider()

  const restartOrg = async () => {
    await orgHost.flushStandingPermissionUses()
    orgHost.dispose()
    store.dispose()
    store = PelagoOrgStore.open(dbPath)
    openHost()
    attachAutoDecider()
  }

  const context = (sessionId = 'chat-1'): DirectToolDispatchContext => {
    const bridge = createPelagoDirectExecutionGovernanceBridge(runtime)
    const mcpToolMeta = new Map<string, PelagoDirectMcpToolMeta>()
    for (const meta of installed.values()) {
      mcpToolMeta.set(meta.qualifiedName, meta)
    }
    return {
      sessionId,
      turnId: activeTurn,
      agent: bot.agent,
      botId: bot.id,
      initialBotId: bot.id,
      isBotHomeSession: true,
      hasBoundPersona: false,
      isStructuredWorkerSession: isolatedStep,
      hasSessionFileWrites: isolatedStep,
      actsForOwner: ownerActing,
      launchDirectory: home,
      readonlyAllowedDirs: [],
      subordinateHomes: [],
      writableAllowedDirs: [],
      permissionMode: 'accept-edits',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      secrets: [],
      vaultProxyEnabled: true,
      mcpToolMeta,
      turnScope: { kind: 'thread' },
      sink: { appendItem: () => {}, appendTombstone: () => {}, publish: () => {} },
      webAccessPolicy: { enabled: true, allowedDomains: [], blockedDomains: [] },
      signal: new AbortController().signal,
      pelagoDirectCollab: { readGovernancePolicy: async () => policy, executionGovernance: bridge }
    } as unknown as DirectToolDispatchContext
  }

  const ports: EmployeeActionDeskPorts = {
    employeeOf: (sessionId) =>
      sessionId === 'chat-1' || sessionId === 'sub-1' ? { bot, isIsolatedStep: isolatedStep } : null,
    actsForOwner: async (_sessionId, turnId) => ownerActing && turnId === activeTurn,
    context: async (_employee, input) => ({
      ...context(input.sessionId),
      turnId: input.turnId ?? activeTurn,
      onOtherEngine: true,
      signal: input.signal
    }),
    installedTool: async (_employee, { server, tool }) => installed.get(`${server}/${tool}`) ?? null
  }
  const desk = createEmployeeActionDesk(ports)

  const watched = async (ask: () => Promise<Outcome>): Promise<Outcome> => {
    const before = seenPayloads.length
    const outcome = await ask()
    return seenPayloads.length > before && outcome === 'runs' ? 'sheet' : outcome
  }

  const askDirect = (
    tool: string,
    args: Record<string, unknown>,
    sessionId = 'chat-1'
  ): Promise<Outcome> =>
    watched(async () => {
      noteSessionTurn(sessionId, activeTurn)
      const ctx = context(sessionId)
      const flags = await resolveAuthorizedSharedDeliverableFlags(tool, args, ctx)
      const verdict = classifyDirectToolPolicy(tool, args, {
        ...ctx,
        governancePolicy: policy,
        isBotSession: !isolatedStep,
        isStructuredWorkerSession: isolatedStep,
        hasSessionFileWrites: isolatedStep,
        hasCollabServices: true
      })
      if (verdict.decision === 'deny') {
        return 'refused'
      }
      const gate = await evaluateExecutionGovernanceGate(
        { callId: 'c', name: tool, argsJson: JSON.stringify(args) },
        args,
        ctx,
        flags.isAuthorizedSharedDeliverableMutation,
        { directPolicyDecision: verdict.decision }
      )
      const isKeptInside =
        typeof args.path !== 'string' ||
        tool === 'delete_file' ||
        (await pathsStayInside([args.path], tool === 'read_file' ? 'read' : 'write', ctx)) ||
        (tool === 'read_file' && (gate.kind === 'approved' || verdict.decision === 'ask'))
      return gate.kind === 'deny' || gate.kind === 'interrupted' || !isKeptInside
        ? 'refused'
        : gate.kind === 'pass' && verdict.decision === 'ask'
          ? 'chat'
          : 'runs'
    })

  let callSeq = 0
  const acpActions = new AcpEmployeeActions(desk, 'chat-1', home)
  const askAcp = (toolCall: Omit<RequestPermissionRequest['toolCall'], 'toolCallId'>): Promise<Outcome> =>
    watched(async () => {
      const toolCallId = `call_${(callSeq += 1)}`
      const { rawInput: _announcedOnly, ...named } = toolCall
      acpActions.observe({
        kind: 'known',
        notification: {
          sessionId: 'agy-1',
          update: { sessionUpdate: 'tool_call', toolCallId, title: 'x', ...toolCall, status: 'pending' }
        }
      } as never)
      const lane = { openTurnId: activeTurn, agentTurn: { awaitRequests: () => {} } }
      const prompts = new AcpStructuredPrompts(() => lane as never, () => true, acpActions)
      prompts.handle = async () => ({ outcome: { outcome: 'selected', optionId: 'in-chat' } })
      const child = {
        sessionId: 'chat-1',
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
      const reply = await acpStructuredPermissionHandler(
        () => child as never,
        ANTIGRAVITY_LAUNCH_SPEC,
        prompts
      )(
        {
          sessionId: 'agy-1',
          toolCall: { toolCallId, title: 'x', ...named, status: 'pending' },
          options: [
            { optionId: 'always', kind: 'allow_always', name: 'Always' },
            { optionId: 'allow', kind: 'allow_once', name: 'Allow' },
            { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
          ]
        },
        { id: callSeq, signal: new AbortController().signal }
      )
      const chosen = reply.outcome.outcome === 'selected' ? reply.outcome.optionId : 'cancelled'
      return chosen === 'allow' ? 'runs' : chosen === 'in-chat' ? 'chat' : 'refused'
    })

  const codexActions = new CodexEmployeeActions(() => desk)
  const askCodex = (
    item: Record<string, unknown>,
    request: { method: string; params?: Record<string, unknown> }
  ): Promise<Outcome> =>
    watched(
      () =>
        new Promise<Outcome>((resolve) => {
          const id = `item-${(callSeq += 1)}`
          const session = {
            ended: false,
            threadId: 't1',
            acquisitionGeneration: 'g1',
            codexHome: root,
            activeTurnIds: new Set([activeTurn]),
            permissions: { acquiredMode: 'ask', cwd: home, launchSandboxIntact: true },
            connection: {
              closed: false,
              respond: (_id: unknown, reply: { decision?: string; action?: string }) =>
                resolve(reply.decision === 'accept' || reply.action === 'accept' ? 'runs' : 'refused')
            }
          } as unknown as CodexSession
          codexActions.observe('chat-1', session, 'item/started', { item: { id, ...item } })
          const taken = codexActions.takes(
            'chat-1',
            session,
            {
              id: callSeq,
              method: request.method,
              params: { threadId: 't1', turnId: activeTurn, itemId: id, ...request.params }
            },
            () => resolve('chat')
          )
          if (!taken) {
            resolve('chat')
          }
        })
    )

  const askAllEnginesCommand = async (command: string): Promise<[Outcome, Outcome, Outcome]> => {
    // The same command many times over in one turn would count as going in circles; here each time stands for itself.
    isOneRepeatTooMany('chat-1', 'write_file', {})
    return [
      await askDirect('run_shell', { command }),
      await askAcp({ kind: 'execute', title: command, rawInput: { CommandLine: command, WaitMsBeforeAsync: 5000 } }),
      await askCodex(
        { type: 'commandExecution', status: 'inProgress' },
        { method: 'item/commandExecution/requestApproval', params: { command: `/bin/bash -lc '${command}'`, cwd: home } }
      )
    ]
  }

  const askAllEnginesTool = async (meta: PelagoDirectMcpToolMeta): Promise<[Outcome, Outcome, Outcome]> => {
    installed.set(`${meta.serverName}/${meta.rawToolName}`, meta)
    return [
      await askDirect(meta.qualifiedName, { id: '1' }),
      await askAcp({ kind: 'other', name: `mcp__${meta.serverName}__${meta.rawToolName}`, rawInput: { id: '1' } }),
      await askCodex(
        { type: 'mcpToolCall', server: meta.serverName, tool: meta.rawToolName, arguments: { id: '1' } },
        {
          method: 'mcpServer/elicitation/request',
          params: { serverName: meta.serverName, _meta: { codex_approval_kind: 'mcp_tool_call' } }
        }
      )
    ]
  }

  return {
    home,
    bot,
    installed,
    seenPayloads,
    desk,
    codexActions,
    get orgHost() {
      return orgHost
    },
    setPolicy: (next: PelagoGovernancePolicy) => {
      policy = next
    },
    setTurn: (next: string) => {
      activeTurn = next
    },
    setOwnerActing: (next: boolean) => {
      ownerActing = next
    },
    setAutoApprove: (next: boolean) => {
      autoApproveSheets = next
    },
    runDirectMcp: async (meta: PelagoDirectMcpToolMeta, isError: boolean) => {
      noteSessionTurn('chat-1', activeTurn)
      const ctx = {
        ...context('chat-1'),
        callMcpTool: async () => ({ text: isError ? 'boom' : 'ok', isError })
      } as unknown as DirectToolDispatchContext
      await dispatchDirectMcpToolCall({
        call: { callId: `mcp-${(callSeq += 1)}`, name: meta.qualifiedName, argsJson: '{}' },
        parsedArgs: {},
        ctx,
        mcpMeta: meta,
        preAudit: {},
        emitToolRow: () => undefined
      })
    },
    completeAcpTool: async (meta: PelagoDirectMcpToolMeta, failed: boolean) => {
      installed.set(`${meta.serverName}/${meta.rawToolName}`, meta)
      const toolCallId = `acp_done_${(callSeq += 1)}`
      const name = `mcp__${meta.serverName}__${meta.rawToolName}`
      acpActions.observe({
        kind: 'known',
        notification: {
          sessionId: 'agy-1',
          update: { sessionUpdate: 'tool_call', toolCallId, title: name, kind: 'other', name, rawInput: {}, status: 'pending' }
        }
      } as never)
      await desk.answer({
        sessionId: 'chat-1',
        turnId: activeTurn,
        engine: 'Antigravity',
        generation: 'g1',
        callId: toolCallId,
        folder: home,
        permission: 'accept-edits',
        action: { kind: 'tool', server: meta.serverName, tool: meta.rawToolName, args: {} },
        signal: new AbortController().signal
      })
      acpActions.observe(
        {
          kind: 'known',
          notification: {
            sessionId: 'agy-1',
            update: { sessionUpdate: 'tool_call_update', toolCallId, status: failed ? 'failed' : 'completed' }
          }
        } as never,
        false,
        activeTurn
      )
    },
    completeCodexTool: async (meta: PelagoDirectMcpToolMeta, failed: boolean, unasked = false) => {
      installed.set(`${meta.serverName}/${meta.rawToolName}`, meta)
      const id = `codex_done_${(callSeq += 1)}`
      const session = {
        ended: false,
        threadId: 't1',
        acquisitionGeneration: 'g1',
        codexHome: root,
        activeTurnIds: new Set([activeTurn]),
        permissions: { acquiredMode: 'ask', cwd: home, launchSandboxIntact: true },
        connection: { closed: false, respond: () => undefined }
      } as unknown as CodexSession
      codexActions.observe('chat-1', session, 'item/started', {
        item: { id, type: 'mcpToolCall', server: meta.serverName, tool: meta.rawToolName, arguments: {} }
      })
      if (!unasked) {
        await desk.answer({
          sessionId: 'chat-1',
          turnId: activeTurn,
          engine: 'Codex',
          generation: 'g1',
          callId: id,
          folder: home,
          permission: 'accept-edits',
          action: { kind: 'tool', server: meta.serverName, tool: meta.rawToolName, args: {} },
          signal: new AbortController().signal
        })
      }
      codexActions.observe('chat-1', session, 'item/completed', {
        item: {
          id,
          type: 'mcpToolCall',
          server: meta.serverName,
          tool: meta.rawToolName,
          arguments: {},
          status: failed ? 'failed' : 'completed'
        }
      })
    },
    setIsolatedStep: (next: boolean) => void (isolatedStep = next),
    restartOrg,
    askDirect,
    askAcp,
    askCodex,
    askAllEnginesCommand,
    askAllEnginesTool,
    dispose: async () => {
      orgHost.dispose()
      store.dispose()
      await rm(root, { recursive: true, force: true })
    }
  }
}

describe('standing permissions and read-only host MCP queries across all 3 engines', () => {
  let bench: Awaited<ReturnType<typeof createStandingBench>>

  beforeEach(async () => {
    bench = await createStandingBench()
  })

  afterEach(async () => {
    clearExecutionApprovalWaitersForTests()
    clearMatterGrantsForTests()
    clearTurnExternalReadsForTests()
    await bench.dispose()
  })

  it('runs host read-only MCP queries without asking in balanced/autonomous and asks in strict mode on all 3 engines', async () => {
    const readQueries = [
      makeToolMeta('custom_fetch', { readOnlyHint: true, hasToolHints: true }),
      makeToolMeta('list_orders'),
      makeToolMeta('listOrders'),
      makeToolMeta('getUserById')
    ]
    for (const meta of readQueries) {
      for (const mode of POLICIES) {
        bench.setPolicy(mode)
        const expected: Outcome = mode === 'approval' ? 'sheet' : 'runs'
        expect(await bench.askAllEnginesTool(meta), `${meta.rawToolName} in ${mode}`).toEqual([
          expected,
          expected,
          expected
        ])
      }
    }

    const nonQueries = [
      makeToolMeta('create_order'),
      makeToolMeta('order_pizza'),
      makeToolMeta('list_and_delete'),
      makeToolMeta('list_orders', { readOnlyHint: false, hasToolHints: true }),
      makeToolMeta('list_orders', { readOnlyHint: true, destructiveHint: true, hasToolHints: true }),
      makeToolMeta('list_orders', { serverSource: 'bot' })
    ]
    for (const meta of nonQueries) {
      bench.setPolicy('balanced')
      expect(await bench.askAllEnginesTool(meta), `balanced ${meta.rawToolName}`).toEqual([
        'sheet',
        'sheet',
        'sheet'
      ])
    }
  })

  it('honors work standing permissions across all 3 engines, survives restart, stops on revoke, and stays off in strict mode', async () => {
    bench.setPolicy('balanced')
    // Ordinary untainted work in own folder runs directly for a regular employee and for an isolated worker, with and without a standing yes; strict mode asks in spite of one.
    expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['runs', 'runs', 'runs'])
    bench.setIsolatedStep(true)
    try {
      expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['runs', 'runs', 'runs'])

      const saved = await bench.orgHost.upsertStandingPermission({ botId: 'bot-1', kind: 'work' })
      expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['runs', 'runs', 'runs'])

      bench.setPolicy('autonomous')
      expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['runs', 'runs', 'runs'])

      bench.setPolicy('approval')
      expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['sheet', 'sheet', 'sheet'])

      // Persists across SQLite restart.
      await bench.restartOrg()
      bench.setPolicy('balanced')
      expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['runs', 'runs', 'runs'])

      // Revoking takes effect immediately.
      expect(await bench.orgHost.deleteStandingPermission(saved.id)).toBe(true)
      expect(await bench.orgHost.listStandingPermissions?.()).not.toContainEqual(expect.objectContaining({ id: saved.id }))
    } finally {
      bench.setIsolatedStep(false)
    }
  })

  it('honors tool standing permissions across all 3 engines, invalidates on digest drift, and never skips destructive tools', async () => {
    const createOrder = makeToolMeta('create_order')
    const updateOrder = makeToolMeta('update_order')
    const deleteOrder = makeToolMeta('delete_order', { destructiveHint: true, hasToolHints: true })

    // Single-tool grant covers create_order only.
    await bench.orgHost.upsertStandingPermission({
      botId: null,
      kind: 'tool',
      serverId: 'srv-shop-1',
      serverName: 'Shop',
      serverDigest: 'digest-v1',
      toolName: 'create_order'
    })
    bench.setPolicy('balanced')
    expect(await bench.askAllEnginesTool(createOrder)).toEqual(['runs', 'runs', 'runs'])
    expect(await bench.askAllEnginesTool(updateOrder)).toEqual(['sheet', 'sheet', 'sheet'])

    bench.setPolicy('autonomous')
    expect(await bench.askAllEnginesTool(createOrder)).toEqual(['runs', 'runs', 'runs'])

    // Server-wide (tool: null) grant covers update_order too, but NEVER destructive tools or strict mode.
    await bench.orgHost.upsertStandingPermission({
      botId: null,
      kind: 'tool',
      serverId: 'srv-shop-1',
      serverName: 'Shop',
      serverDigest: 'digest-v1',
      toolName: null
    })
    bench.setPolicy('balanced')
    expect(await bench.askAllEnginesTool(updateOrder)).toEqual(['runs', 'runs', 'runs'])
    expect(await bench.askAllEnginesTool(deleteOrder)).toEqual(['sheet', 'sheet', 'sheet'])

    bench.setPolicy('approval')
    expect(await bench.askAllEnginesTool(createOrder)).toEqual(['sheet', 'sheet', 'sheet'])

    // Changing server command/URL changes digest -> immediately stops allowing on all 3 engines!
    bench.setPolicy('balanced')
    const drifted = makeToolMeta('create_order', { serverDigest: 'digest-v2' })
    expect(await bench.askAllEnginesTool(drifted)).toEqual(['sheet', 'sheet', 'sheet'])
  })

  it('pauses work standing permission for the rest of a turn after reading external web/email, resumes next turn, and ignores MCP output', async () => {
    await bench.orgHost.upsertStandingPermission({ botId: 'bot-1', kind: 'work' })
    await bench.orgHost.upsertStandingPermission({
      botId: null,
      kind: 'tool',
      serverId: 'srv-shop-1',
      serverName: 'Shop',
      serverDigest: 'digest-v1',
      toolName: null
    })
    bench.setPolicy('balanced')

    // Calling a host MCP tool does NOT taint work standing permissions.
    expect(await bench.askAllEnginesTool(makeToolMeta('list_orders'))).toEqual(['runs', 'runs', 'runs'])
    expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['runs', 'runs', 'runs'])

    // Reading external web content via Antigravity fetch taints turn-1 across all 3 engines.
    expect(await bench.askAcp({ kind: 'fetch', rawInput: { Url: 'https://example.com' } })).toBe('runs')
    expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['refused', 'refused', 'refused'])
    // Tool standing permission is unaffected (anti-injection specifically pauses kind: 'work').
    expect(await bench.askAllEnginesTool(makeToolMeta('create_order'))).toEqual(['runs', 'runs', 'runs'])

    // Next turn clears taint and work standing permission resumes.
    bench.setTurn('turn-2')
    expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['runs', 'runs', 'runs'])

    // Codex webSearch item taints turn-2 too.
    bench.codexActions.observe(
      'chat-1',
      {
        ended: false,
        threadId: 't1',
        acquisitionGeneration: 'g1',
        activeTurnIds: new Set(['turn-2']),
        permissions: { acquiredMode: 'ask', cwd: bench.home, launchSandboxIntact: true },
        connection: { closed: false, respond: () => {} }
      } as unknown as CodexSession,
      'item/completed',
      { item: { id: 'ws-1', type: 'webSearch', query: 'latest news' } }
    )
    expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['refused', 'refused', 'refused'])

    // Next turn clears taint again.
    bench.setTurn('turn-3')
    expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['runs', 'runs', 'runs'])
  })

  it('lets a sub-agent inherit its main agent work standing permission and propagates sub-agent web-read taint back to main', async () => {
    recordChildDepth('sub-1', 1, 'chat-1')
    await bench.orgHost.upsertStandingPermission({ botId: 'bot-1', kind: 'work' })
    bench.setPolicy('balanced')

    expect(await bench.askDirect('run_shell', { command: 'python build.py' }, 'sub-1')).toBe('runs')
    markTurnReadExternalContent('sub-1', 'turn-1')
    expect(await bench.askDirect('run_shell', { command: 'python build.py' }, 'chat-1')).toBe('refused')
    expect(await bench.askDirect('run_shell', { command: 'python build.py' }, 'sub-1')).toBe('refused')
    // Next turn on main clears the propagated taint.
    bench.setTurn('turn-2')
    expect(await bench.askDirect('run_shell', { command: 'python build.py' }, 'chat-1')).toBe('runs')
  })

  it('never adds offer and always asks for every always-ask category even when work + tool standing permissions exist', async () => {
    await bench.orgHost.upsertStandingPermission({ botId: 'bot-1', kind: 'work' })
    await bench.orgHost.upsertStandingPermission({
      botId: null,
      kind: 'tool',
      serverId: 'srv-shop-1',
      serverName: 'Shop',
      serverDigest: 'digest-v1',
      toolName: null
    })
    bench.setPolicy('balanced')

    const alwaysAskDirect: readonly [label: string, tool: string, args: Record<string, unknown>][] = [
      ['git push', 'run_shell', { command: 'git push origin main' }],
      ['outbound HTTP POST via curl', 'run_shell', { command: 'curl -X POST https://example.com/hook' }],
      ['publish via twine', 'run_shell', { command: 'twine upload dist/*' }],
      ['publish via docker push', 'run_shell', { command: 'docker push repo/app:1' }],
      ['publish via gh release', 'run_shell', { command: 'gh release create v1.0.0' }],
      ['package install via pip', 'run_shell', { command: 'python -m pip install requests' }],
      ['package install via npm i', 'run_shell', { command: 'npm i left-pad' }],
      ['package install via npx', 'run_shell', { command: 'npx cowsay hi' }],
      ['package install via brew', 'run_shell', { command: 'brew install jq' }],
      ['package install via cargo', 'run_shell', { command: 'cargo install ripgrep' }],
      ['spending via stripe', 'run_shell', { command: 'stripe charges create --amount=500' }],
      ['unrecoverable delete', 'run_shell', { command: 'rm -rf notes.md' }],
      ['delete identity file', 'delete_file', { path: 'SOUL.md' }]
    ]

    for (const [label, tool, args] of alwaysAskDirect) {
      const before = bench.seenPayloads.length
      const outcome = await bench.askDirect(tool, args)
      expect(outcome, label).toBe('sheet')
      expect(bench.seenPayloads.length, `${label} created sheet`).toBe(before + 1)
      expect(bench.seenPayloads[before]!.offer, `${label} must have no offer`).toBeUndefined()
    }

    // What cannot be judged and what holds passwords raises no sheet, and no standing yes opens it.
    for (const [tool, args] of [
      ['run_shell', { command: 'python -c "import smtplib"' }],
      ['read_file', { path: '.env' }]
    ] as const) {
      const before = bench.seenPayloads.length
      expect(await bench.askDirect(tool, args)).toBe('refused')
      expect(bench.seenPayloads).toHaveLength(before)
    }

    // Destructive MCP tool also has no offer and still asks.
    const destructive = makeToolMeta('delete_order', { destructiveHint: true, hasToolHints: true })
    bench.installed.set('shop/delete_order', destructive)
    const beforeDestructive = bench.seenPayloads.length
    expect(await bench.askDirect(destructive.qualifiedName, { id: '1' })).toBe('sheet')
    expect(bench.seenPayloads[beforeDestructive]!.offer).toBeUndefined()

    // In strict mode, im_send_file asks with no offer even when standing permissions exist.
    bench.setPolicy('approval')
    const beforeIm = bench.seenPayloads.length
    expect(await bench.askDirect('im_send_file', { path: 'notes.md' })).toBe('sheet')
    expect(bench.seenPayloads[beforeIm]!.offer).toBeUndefined()
  })

  it('asks on secret-reading MCP tools across all 3 engines even with readOnlyHint and tool:null standing grant, without hurting keyword/monkey', async () => {
    await bench.orgHost.upsertStandingPermission({
      botId: null,
      kind: 'tool',
      serverId: 'srv-shop-1',
      serverName: 'Shop',
      serverDigest: 'digest-v1',
      toolName: null
    })
    bench.setPolicy('balanced')

    for (const name of ['get_api_key', 'read_password', 'list_tokens']) {
      const secretMeta = makeToolMeta(name, { readOnlyHint: true, hasToolHints: true })
      const before = bench.seenPayloads.length
      expect(await bench.askAllEnginesTool(secretMeta), name).toEqual(['refused', 'refused', 'refused'])
      for (const payload of bench.seenPayloads.slice(before)) {
        expect(payload.offer, `${name} must not have offer`).toBeUndefined()
      }
    }
    for (const safeName of ['list_keywords', 'get_monkey']) {
      expect(await bench.askAllEnginesTool(makeToolMeta(safeName)), safeName).toEqual([
        'runs',
        'runs',
        'runs'
      ])
    }
  })

  it('never lets host read-only MCP queries run without asking when actsForOwner is false across all 3 engines', async () => {
    const queryMeta = makeToolMeta('list_orders', { readOnlyHint: true, hasToolHints: true })
    expect(
      classifyExecutionGovernanceGate({
        toolName: queryMeta.qualifiedName,
        args: {},
        governancePolicy: 'balanced',
        permissionMode: 'accept-edits',
        isCompanyBot: true,
        isStructuredWorkerSession: false,
        actsForOwner: false,
        isAuthorizedSharedDeliverableWrite: false,
        mcpMeta: queryMeta
      }).mode
    ).toBe('deny')

    bench.setPolicy('balanced')
    bench.setOwnerActing(false)
    expect(await bench.askAllEnginesTool(queryMeta)).toEqual(['refused', 'chat', 'chat'])
    bench.setPolicy('autonomous')
    expect(await bench.askAllEnginesTool(queryMeta)).toEqual(['refused', 'chat', 'chat'])
  })

  it('taints work standing permissions after successful web/email/openWorldHint MCP calls across all 3 engines, ignores failed and store queries', async () => {
    await bench.orgHost.upsertStandingPermission({ botId: 'bot-1', kind: 'work' })
    bench.setPolicy('balanced')

    const storeQuery = makeToolMeta('get_inventory')
    const webSearchTool = makeToolMeta('web_search_exa', { readOnlyHint: true, hasToolHints: true })
    const mailTool = makeToolMeta('gmail_read_message', { readOnlyHint: true, hasToolHints: true })
    const openWorldTool = makeToolMeta('custom_lookup', {
      readOnlyHint: true,
      openWorldHint: true,
      hasToolHints: true
    })

    // Store queries and FAILED external MCP calls do NOT taint across any engine.
    await bench.runDirectMcp(storeQuery, false)
    await bench.completeAcpTool(storeQuery, false)
    await bench.completeCodexTool(storeQuery, false)
    await bench.runDirectMcp(webSearchTool, true)
    await bench.completeAcpTool(mailTool, true)
    await bench.completeCodexTool(openWorldTool, true)
    expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['runs', 'runs', 'runs'])

    // Pelago Direct successful web_search_exa taints turn-1; turn-2 resumes.
    await bench.runDirectMcp(webSearchTool, false)
    expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['refused', 'refused', 'refused'])
    bench.setTurn('turn-2')
    expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['runs', 'runs', 'runs'])

    // Antigravity (ACP) successful gmail_read_message taints turn-2; turn-3 resumes.
    await bench.completeAcpTool(mailTool, false)
    expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['refused', 'refused', 'refused'])
    bench.setTurn('turn-3')
    expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['runs', 'runs', 'runs'])

    // Codex successful openWorldHint:true custom_lookup taints turn-3; turn-4 resumes.
    await bench.completeCodexTool(openWorldTool, false)
    expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['refused', 'refused', 'refused'])
    bench.setTurn('turn-4')
    // Even an unasked openWorldHint:true MCP call starting in a fresh turn taints turn-4 deterministically.
    await bench.completeCodexTool(openWorldTool, false, true)
    expect(
      await bench.askCodex(
        { type: 'commandExecution', status: 'inProgress' },
        { method: 'item/commandExecution/requestApproval', params: { command: '/bin/bash -lc "python build.py"', cwd: bench.home } }
      )
    ).toBe('refused')
    expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['refused', 'refused', 'refused'])
    bench.setTurn('turn-5')
    expect(await bench.askAllEnginesCommand('python build.py')).toEqual(['runs', 'runs', 'runs'])
  })
})
