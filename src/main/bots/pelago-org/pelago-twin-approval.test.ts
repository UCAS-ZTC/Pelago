// Twin approval requests on the same matter share one sheet across Pelago Direct, Antigravity and Codex.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import type { RequestPermissionRequest } from '../../acp/generated/acp-protocol.generated'
import { AcpEmployeeActions } from '../../acp/requests/acp-employee-actions'
import { acpStructuredPermissionHandler } from '../../acp/requests/acp-structured-permission-handler'
import { AcpStructuredPrompts } from '../../acp/requests/acp-structured-prompts'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../antigravity/antigravity-acp-launch-spec'
import { CodexEmployeeActions } from '../../codex/structured/prompts/codex-employee-actions'
import type { CodexSession } from '../../codex/structured/session-lifecycle/codex-structured-session-state'
import { createEmployeeActionDesk } from '../../employee-actions/employee-action-desk'
import { createPelagoDirectExecutionGovernanceBridge } from '../../pelago-direct/pelago-direct-exec-governance'
import type { PelagoDirectMcpToolMeta } from '../../pelago-direct/pelago-direct-mcp-schema'
import { dispatchDirectToolCall } from '../../pelago-direct/pelago-direct-tool-dispatch'
import type { DirectToolDispatchContext } from '../../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { evaluateExecutionGovernanceGate } from '../../pelago-direct/pelago-direct-tool-exec-gate'
import { recordChildDepth } from '../pelago-model-routing/pelago-model-subrun-slots'
import {
  clearExecutionApprovalWaitersForTests,
  hasPendingExecutionApprovalForSession
} from './pelago-exec-approval-registry'
import { clearMatterGrantsForTests } from './pelago-matter-approval-grants'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'
import type { ProposalDecisionExtra } from './pelago-proposal-queries'

let root = ''
let home = ''
let policy: PelagoGovernancePolicy = 'balanced'
let proposals: PelagoGovernanceProposalRecord[] = []
let audits: Record<string, unknown>[] = []
let createProposalGate: Promise<void> | null = null

const SHOP_TOOL: PelagoDirectMcpToolMeta = {
  qualifiedName: 'mcp__shop-orders__list_orders',
  serverName: 'shop-orders',
  serverDigest: 'digest-shop-orders-v1',
  rawToolName: 'list_orders',
  displayToolName: 'list_orders',
  description: 'List orders',
  readOnlyHint: true,
  destructiveHint: false,
  irTool: { name: 'mcp__shop-orders__list_orders', description: '', inputSchema: { type: 'object' } }
}

const bot = { id: 'bot-shop', name: 'Shop Clerk', agent: 'antigravity', paused: false } as Bot

const pending = () => proposals.filter((p) => p.status === 'pending')
const settle = (
  id: string,
  status: 'approved' | 'rejected' | 'pending',
  note: string | null,
  extra?: ProposalDecisionExtra
) => {
  const row = proposals.find((p) => p.proposalId === id)
  if (row) {
    Object.assign(row, { status, decisionNote: note, ...extra })
  }
  return row ?? null
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: governance bridge and decision path read only these runtime fields.
const runtime = {
  listAutomationRuns: () => [],
  bots: {
    enabled: () => true,
    list: () => [bot]
  },
  pelagoOrg: {
    findActiveDelegationForSession: async () => null,
    store: () => ({ getDelegation: async () => null }),
    createProposal: async (input: Record<string, unknown>) => {
      if (createProposalGate) {
        await createProposalGate
      }
      const row = {
        ...input,
        approverBotId: null,
        status: 'pending',
        decisionNote: null,
        decidedAt: null,
        createdAt: 1
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test proposal row mirrors persisted shape.
      proposals.push(row as never)
      return row
    },
    getProposal: async (id: string) => proposals.find((p) => p.proposalId === id) ?? null,
    decideProposal: async (
      id: string,
      status: 'approved' | 'rejected',
      note: string | null,
      options?: { extra?: ProposalDecisionExtra }
    ) => settle(id, status, note, options?.extra),
    revertProposalToPending: async (id: string) => settle(id, 'pending', null),
    notifyProposalDecided: () => undefined,
    recordAudit: async (input: Record<string, unknown>) => void audits.push(input)
  }
} as never

const bridge = createPelagoDirectExecutionGovernanceBridge(runtime)

function directCtx(
  sessionId: string,
  options: {
    signal?: AbortSignal
    mcpMeta?: PelagoDirectMcpToolMeta
    callMcpTool?: DirectToolDispatchContext['callMcpTool']
  } = {}
): DirectToolDispatchContext {
  const mcpToolMeta = options.mcpMeta
    ? new Map([[options.mcpMeta.qualifiedName, options.mcpMeta]])
    : undefined
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test context covers every field read by tool dispatch and execution gate.
  return {
    sessionId,
    agent: 'pelago-direct',
    turnScope: { kind: 'thread' },
    launchDirectory: home,
    permissionMode: 'accept-edits',
    interactionMode: 'default',
    readOnlyMode: null,
    alwaysAllowed: new Set<string>(),
    secrets: [],
    isBotHomeSession: true,
    botId: bot.id,
    initialBotId: bot.id,
    actsForOwner: true,
    pelagoDirectCollab: { readGovernancePolicy: async () => policy, executionGovernance: bridge },
    sink: { appendItem: vi.fn(), publish: vi.fn() },
    signal: options.signal ?? new AbortController().signal,
    emitApprovalWaitNotice: vi.fn(),
    ...(mcpToolMeta ? { mcpToolMeta } : {}),
    ...(options.callMcpTool ? { callMcpTool: options.callMcpTool } : {})
  } as unknown as DirectToolDispatchContext
}

function makeDesk() {
  return createEmployeeActionDesk({
    employeeOf: () => ({ bot, isIsolatedStep: false }),
    actsForOwner: async () => true,
    context: async (_employee, input) => ({
      ...directCtx(input.sessionId, { signal: input.signal }),
      onOtherEngine: true
    }),
    installedTool: async (_employee, { server, tool }) =>
      server === SHOP_TOOL.serverName && tool === SHOP_TOOL.rawToolName ? SHOP_TOOL : null
  })
}

async function waitPending(count: number): Promise<PelagoGovernanceProposalRecord[]> {
  await vi.waitFor(() => expect(pending()).toHaveLength(count))
  return pending()
}

const decide = (
  proposalId: string,
  decision: 'approved' | 'rejected',
  scope?: 'once' | 'matter'
) => decideAndApplyPelagoProposal(runtime, { proposalId, decision, scope })

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'pelago-twin-')))
  home = join(root, '.orca', 'bots', bot.id)
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'SOUL.md'), 'persona')
  policy = 'balanced'
  proposals = []
  audits = []
  createProposalGate = null
})

afterEach(() => {
  clearExecutionApprovalWaitersForTests()
  clearMatterGrantsForTests()
  rmSync(root, { recursive: true, force: true })
})

describe('one sheet for twin approval requests', () => {
  it('opens one sheet for identical main + sub-agent MCP calls, approves both on approve-once, and audits both', async () => {
    const mainSession = 'twin-main-once-1'
    const subSession = 'twin-sub-once-1'
    recordChildDepth(subSession, 1, mainSession)

    const executed: string[] = []
    const callTool = (sessionId: string, argsJson: string) =>
      dispatchDirectToolCall(
        { callId: `c-${sessionId}`, name: SHOP_TOOL.qualifiedName, argsJson },
        directCtx(sessionId, {
          mcpMeta: SHOP_TOOL,
          callMcpTool: async (_name, args) => {
            executed.push(`${sessionId}:${JSON.stringify(args)}`)
            return { text: 'ok', isError: false }
          }
        })
      )

    const first = callTool(mainSession, '{"date":"2026-12-29","status":"paid"}')
    const second = callTool(subSession, '{"status": "paid", "date": "2026-12-29"}')

    const [sheet] = await waitPending(1)
    await vi.waitFor(() => {
      expect(hasPendingExecutionApprovalForSession(mainSession)).toBe(true)
      expect(hasPendingExecutionApprovalForSession(subSession)).toBe(true)
    })
    expect(proposals).toHaveLength(1)

    expect((await decide(sheet!.proposalId, 'approved', 'once')).ok).toBe(true)
    await expect(first).resolves.toMatchObject({ kind: 'result', part: { isError: false } })
    await expect(second).resolves.toMatchObject({ kind: 'result', part: { isError: false } })
    expect(proposals).toHaveLength(1)
    expect(executed).toHaveLength(2)
    expect(audits).toHaveLength(2)
    for (const row of audits) {
      expect(String(row.summary)).toContain(`[Approved ${sheet!.proposalId}]`)
    }
  })

  it('approves both twin callers when approved for the whole matter', async () => {
    const mainSession = 'twin-main-matter-1'
    const subSession = 'twin-sub-matter-1'
    recordChildDepth(subSession, 1, mainSession)

    const args = { date: '2026-12-29' }
    const call = { callId: 'c', name: SHOP_TOOL.qualifiedName, argsJson: JSON.stringify(args) }
    const first = evaluateExecutionGovernanceGate(call, args, directCtx(mainSession, { mcpMeta: SHOP_TOOL }), false)
    const second = evaluateExecutionGovernanceGate(call, args, directCtx(subSession, { mcpMeta: SHOP_TOOL }), false)

    const [sheet] = await waitPending(1)
    await vi.waitFor(() => expect(hasPendingExecutionApprovalForSession(subSession)).toBe(true))
    expect((await decide(sheet!.proposalId, 'approved', 'matter')).ok).toBe(true)

    await expect(first).resolves.toMatchObject({ kind: 'approved', approvedProposalId: sheet!.proposalId })
    await expect(second).resolves.toMatchObject({ kind: 'approved', approvedProposalId: sheet!.proposalId })
    expect(proposals).toHaveLength(1)
  })

  it('rejects both twin callers when the shared sheet is rejected', async () => {
    const mainSession = 'twin-main-reject-1'
    const subSession = 'twin-sub-reject-1'
    recordChildDepth(subSession, 1, mainSession)

    const args = { date: '2026-12-29' }
    const call = { callId: 'c', name: SHOP_TOOL.qualifiedName, argsJson: JSON.stringify(args) }
    const first = evaluateExecutionGovernanceGate(call, args, directCtx(mainSession, { mcpMeta: SHOP_TOOL }), false)
    const second = evaluateExecutionGovernanceGate(call, args, directCtx(subSession, { mcpMeta: SHOP_TOOL }), false)

    const [sheet] = await waitPending(1)
    await vi.waitFor(() => expect(hasPendingExecutionApprovalForSession(subSession)).toBe(true))
    expect((await decide(sheet!.proposalId, 'rejected')).ok).toBe(true)

    await expect(first).resolves.toMatchObject({ kind: 'deny' })
    await expect(second).resolves.toMatchObject({ kind: 'deny' })
    expect(proposals).toHaveLength(1)
  })

  it('keeps the sheet and the remaining caller unaffected when either twin is stopped', async () => {
    // Subcase A: the first caller (who opened the sheet) is stopped.
    const mainA = 'twin-main-stop-a'
    const subA = 'twin-sub-stop-a'
    recordChildDepth(subA, 1, mainA)
    const ctrlMainA = new AbortController()
    const ctrlSubA = new AbortController()
    const args = { date: '2026-12-29' }
    const call = { callId: 'c', name: SHOP_TOOL.qualifiedName, argsJson: JSON.stringify(args) }

    const firstA = evaluateExecutionGovernanceGate(
      call,
      args,
      directCtx(mainA, { mcpMeta: SHOP_TOOL, signal: ctrlMainA.signal }),
      false
    )
    const secondA = evaluateExecutionGovernanceGate(
      call,
      args,
      directCtx(subA, { mcpMeta: SHOP_TOOL, signal: ctrlSubA.signal }),
      false
    )
    const [sheetA] = await waitPending(1)
    await vi.waitFor(() => expect(hasPendingExecutionApprovalForSession(subA)).toBe(true))

    ctrlMainA.abort()
    await expect(firstA).resolves.toMatchObject({ kind: 'interrupted' })
    expect(sheetA!.status).toBe('pending')
    expect(hasPendingExecutionApprovalForSession(mainA)).toBe(false)
    expect(hasPendingExecutionApprovalForSession(subA)).toBe(true)

    expect((await decide(sheetA!.proposalId, 'approved', 'once')).ok).toBe(true)
    await expect(secondA).resolves.toMatchObject({ kind: 'approved', approvedProposalId: sheetA!.proposalId })

    // Subcase B: the second caller (who joined the sheet) is stopped; then the first is stopped too.
    const mainB = 'twin-main-stop-b'
    const subB = 'twin-sub-stop-b'
    recordChildDepth(subB, 1, mainB)
    const ctrlMainB = new AbortController()
    const ctrlSubB = new AbortController()
    const firstB = evaluateExecutionGovernanceGate(
      call,
      args,
      directCtx(mainB, { mcpMeta: SHOP_TOOL, signal: ctrlMainB.signal }),
      false
    )
    const secondB = evaluateExecutionGovernanceGate(
      call,
      args,
      directCtx(subB, { mcpMeta: SHOP_TOOL, signal: ctrlSubB.signal }),
      false
    )
    const [sheetB] = await waitPending(1)
    await vi.waitFor(() => expect(hasPendingExecutionApprovalForSession(subB)).toBe(true))

    ctrlSubB.abort()
    await expect(secondB).resolves.toMatchObject({ kind: 'interrupted' })
    expect(sheetB!.status).toBe('pending')
    expect(hasPendingExecutionApprovalForSession(mainB)).toBe(true)

    ctrlMainB.abort()
    await expect(firstB).resolves.toMatchObject({ kind: 'interrupted' })
    await vi.waitFor(() => expect(sheetB!.status).toBe('rejected'))
  })

  it('opens a separate sheet when parameters differ in approval mode so approve-once only releases the exact call', async () => {
    policy = 'approval'
    const mainSession = 'twin-main-diff-args'
    const subSession = 'twin-sub-diff-args'
    recordChildDepth(subSession, 1, mainSession)

    const args1 = { date: '2026-12-29' }
    const args2 = { date: '2026-12-30' }
    const first = evaluateExecutionGovernanceGate(
      { callId: 'c1', name: SHOP_TOOL.qualifiedName, argsJson: JSON.stringify(args1) },
      args1,
      directCtx(mainSession, { mcpMeta: SHOP_TOOL }),
      false
    )
    const second = evaluateExecutionGovernanceGate(
      { callId: 'c2', name: SHOP_TOOL.qualifiedName, argsJson: JSON.stringify(args2) },
      args2,
      directCtx(subSession, { mcpMeta: SHOP_TOOL }),
      false
    )

    const open = await waitPending(2)
    expect(proposals).toHaveLength(2)
    const sheetForFirst = open.find((p) => JSON.parse(p.payloadJson).sessionId === mainSession)!
    const sheetForSecond = open.find((p) => JSON.parse(p.payloadJson).sessionId === subSession)!

    // Approve-once on sheet 1 must only release request 1; sheet 2 remains pending.
    expect((await decide(sheetForFirst.proposalId, 'approved', 'once')).ok).toBe(true)
    await expect(first).resolves.toMatchObject({ kind: 'approved', approvedProposalId: sheetForFirst.proposalId })
    expect(pending()).toHaveLength(1)
    expect(pending()[0]!.proposalId).toBe(sheetForSecond.proposalId)

    expect((await decide(sheetForSecond.proposalId, 'rejected')).ok).toBe(true)
    await expect(second).resolves.toMatchObject({ kind: 'deny' })
  })

  it('opens separate sheets when matter is empty (delete SOUL.md, rm -rf, unrecognized ask-as-is)', async () => {
    const mainSession = 'twin-main-no-matter'
    const subSession = 'twin-sub-no-matter'
    recordChildDepth(subSession, 1, mainSession)

    const rmArgs = { path: 'SOUL.md' }
    writeFileSync(join(home, 'SOUL.md'), 'who I am')
    const rmCall = { callId: 'c', name: 'delete_file', argsJson: JSON.stringify(rmArgs) }
    const r1 = evaluateExecutionGovernanceGate(rmCall, rmArgs, directCtx(mainSession), false)
    const r2 = evaluateExecutionGovernanceGate(rmCall, rmArgs, directCtx(subSession), false)
    const rmOpen = await waitPending(2)
    for (const p of rmOpen) {
      await decide(p.proposalId, 'rejected')
    }
    await expect(r1).resolves.toMatchObject({ kind: 'deny' })
    await expect(r2).resolves.toMatchObject({ kind: 'deny' })

    const desk = makeDesk()
    const unclear = { kind: 'unclear' as const, label: 'Do mystery', detail: '{"x":1}' }
    const u1 = desk.answer({
      sessionId: mainSession,
      turnId: 't1',
      engine: 'Antigravity',
      generation: 'g1',
      callId: 'u1',
      folder: home,
      permission: 'accept-edits',
      action: unclear,
      signal: new AbortController().signal
    })
    const u2 = desk.answer({
      sessionId: subSession,
      turnId: 't1',
      engine: 'Antigravity',
      generation: 'g1',
      callId: 'u2',
      folder: home,
      permission: 'accept-edits',
      action: unclear,
      signal: new AbortController().signal
    })
    const unclearOpen = await waitPending(2)
    for (const p of unclearOpen) {
      await decide(p.proposalId, 'rejected')
    }
    await expect(u1).resolves.toMatchObject({ kind: 'refuse' })
    await expect(u2).resolves.toMatchObject({ kind: 'refuse' })
  })

  it('coalesces identically across Antigravity, Codex, and Pelago Direct and audits both calls', async () => {
    const mainSession = 'twin-cross-engine-main'
    const subSession = 'twin-cross-engine-sub'
    recordChildDepth(subSession, 1, mainSession)
    const desk = makeDesk()

    // 1) Antigravity main agent + Pelago Direct sub-agent calling shop-orders/list_orders concurrently.
    const acp = new AcpEmployeeActions(desk, mainSession, home)
    const toolCall: Omit<RequestPermissionRequest['toolCall'], 'toolCallId'> = {
      kind: 'other',
      name: SHOP_TOOL.qualifiedName,
      title: 'list_orders',
      rawInput: { serverName: 'shop-orders', toolName: 'list_orders', arguments: { date: '2026-12-29' } }
    }
    acp.observe({
      kind: 'known',
      notification: {
        sessionId: 'agy-1',
        update: { sessionUpdate: 'tool_call', toolCallId: 'agy_call_1', ...toolCall, status: 'pending' }
      }
    } as never)
    const lane = { openTurnId: 'turn-1', agentTurn: { awaitRequests: () => {} } }
    const prompts = new AcpStructuredPrompts(() => lane as never, () => true, acp)
    const child = {
      sessionId: mainSession,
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
    const agyReply = acpStructuredPermissionHandler(
      () => child as never,
      ANTIGRAVITY_LAUNCH_SPEC,
      prompts
    )(
      {
        sessionId: 'agy-1',
        toolCall: { toolCallId: 'agy_call_1', title: 'list_orders', name: SHOP_TOOL.qualifiedName, status: 'pending' },
        options: [
          { optionId: 'allow', kind: 'allow_once', name: 'Allow' },
          { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
        ]
      },
      { id: 1, signal: new AbortController().signal }
    )

    const subReply = dispatchDirectToolCall(
      {
        callId: 'direct_sub_1',
        name: SHOP_TOOL.qualifiedName,
        argsJson: JSON.stringify({ date: '2026-12-29' })
      },
      directCtx(subSession, {
        mcpMeta: SHOP_TOOL,
        callMcpTool: async () => ({ text: 'orders', isError: false })
      })
    )

    const [sheet1] = await waitPending(1)
    await vi.waitFor(() => {
      expect(hasPendingExecutionApprovalForSession(mainSession)).toBe(true)
      expect(hasPendingExecutionApprovalForSession(subSession)).toBe(true)
    })
    expect((await decide(sheet1!.proposalId, 'approved', 'once')).ok).toBe(true)
    await expect(agyReply).resolves.toMatchObject({ outcome: { outcome: 'selected', optionId: 'allow' } })
    await expect(subReply).resolves.toMatchObject({ kind: 'result', part: { isError: false } })
    acp.observe({
      kind: 'known',
      notification: {
        sessionId: 'agy-1',
        update: { sessionUpdate: 'tool_call_update', toolCallId: 'agy_call_1', status: 'completed' }
      }
    } as never)
    await vi.waitFor(() => expect(audits).toHaveLength(2))

    // 2) Codex main agent + Pelago Direct sub-agent calling `npm run build` concurrently in strict mode (opens a work sheet).
    policy = 'approval'
    const codexMain = 'twin-codex-main'
    const codexSub = 'twin-codex-sub'
    recordChildDepth(codexSub, 1, codexMain)
    const codex = new CodexEmployeeActions(() => desk)
    let codexAnswer: Record<string, unknown> | null = null
    const codexSession = {
      ended: false,
      threadId: 't1',
      acquisitionGeneration: 'g1',
      activeTurnIds: new Set(['turn-1']),
      permissions: { acquiredMode: 'ask', cwd: home, launchSandboxIntact: true },
      connection: {
        closed: false,
        respond: (_id: unknown, reply: Record<string, unknown>) => {
          codexAnswer = reply
        }
      }
    } as unknown as CodexSession
    codex.observe(codexMain, codexSession, 'item/started', {
      item: { id: 'cmd-1', type: 'commandExecution', command: 'npm run build', cwd: home, status: 'inProgress' }
    })
    expect(
      codex.takes(
        codexMain,
        codexSession,
        {
          id: 2,
          method: 'item/commandExecution/requestApproval',
          params: { threadId: 't1', turnId: 'turn-1', itemId: 'cmd-1', command: `/bin/bash -lc 'npm run build'`, cwd: home }
        },
        () => {}
      )
    ).toBe(true)

    const directSubShell = evaluateExecutionGovernanceGate(
      { callId: 'sub-cmd-1', name: 'run_shell', argsJson: JSON.stringify({ command: 'npm run build', cwd: home }) },
      { command: 'npm run build', cwd: home },
      directCtx(codexSub),
      false
    )

    const [sheet2] = await waitPending(1)
    await vi.waitFor(() => {
      expect(hasPendingExecutionApprovalForSession(codexMain)).toBe(true)
      expect(hasPendingExecutionApprovalForSession(codexSub)).toBe(true)
    })
    expect((await decide(sheet2!.proposalId, 'approved', 'once')).ok).toBe(true)
    await vi.waitFor(() => expect(codexAnswer).toEqual({ decision: 'accept' }))
    await expect(directSubShell).resolves.toMatchObject({ kind: 'approved', approvedProposalId: sheet2!.proposalId })
    policy = 'balanced'
  })

  it('keeps the joiner alive when the creator aborts while createProposal is still in flight, and keeps distinct matters separate', async () => {
    const mainSession = 'twin-inflight-main'
    const subSession = 'twin-inflight-sub'
    const unrelatedSession = 'twin-unrelated-chat'
    recordChildDepth(subSession, 1, mainSession)

    let releaseCreate!: () => void
    createProposalGate = new Promise<void>((resolve) => {
      releaseCreate = resolve
    })
    const ctrlMain = new AbortController()
    const args = { date: '2026-12-29' }
    const call = { callId: 'c', name: SHOP_TOOL.qualifiedName, argsJson: JSON.stringify(args) }

    const first = evaluateExecutionGovernanceGate(
      call,
      args,
      directCtx(mainSession, { mcpMeta: SHOP_TOOL, signal: ctrlMain.signal }),
      false
    )
    await vi.waitFor(() => expect(hasPendingExecutionApprovalForSession(mainSession)).toBe(true))

    const second = evaluateExecutionGovernanceGate(
      call,
      args,
      directCtx(subSession, { mcpMeta: SHOP_TOOL }),
      false
    )
    await vi.waitFor(() => expect(hasPendingExecutionApprovalForSession(subSession)).toBe(true))

    // Creator stops before createProposal finishes; joiner must still get the sheet.
    ctrlMain.abort()
    releaseCreate()
    await expect(first).resolves.toMatchObject({ kind: 'interrupted' })
    const [sheet] = await waitPending(1)
    expect(sheet!.status).toBe('pending')

    // Unrelated chat with identical tool + args must still open its own sheet.
    createProposalGate = null
    const third = evaluateExecutionGovernanceGate(
      call,
      args,
      directCtx(unrelatedSession, { mcpMeta: SHOP_TOOL }),
      false
    )
    const two = await waitPending(2)
    expect(proposals).toHaveLength(2)

    expect((await decide(sheet!.proposalId, 'approved', 'once')).ok).toBe(true)
    await expect(second).resolves.toMatchObject({ kind: 'approved', approvedProposalId: sheet!.proposalId })
    const thirdSheet = two.find((p) => p.proposalId !== sheet!.proposalId)!
    expect((await decide(thirdSheet.proposalId, 'rejected')).ok).toBe(true)
    await expect(third).resolves.toMatchObject({ kind: 'deny' })
  })
})
