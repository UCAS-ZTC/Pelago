// One employee, one folder and one stand-in for the owner's desk, asked by each engine in its own way.
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { PelagoExecFileBeforeSnapshot } from '../../shared/ztc-bots/pelago-governance-contract'
import type { RequestPermissionRequest } from '../acp/generated/acp-protocol.generated'
import { AcpEmployeeActions } from '../acp/requests/acp-employee-actions'
import { acpStructuredPermissionHandler } from '../acp/requests/acp-structured-permission-handler'
import { AcpStructuredPrompts } from '../acp/requests/acp-structured-prompts'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../antigravity/antigravity-acp-launch-spec'
import { CodexEmployeeActions } from '../codex/structured/prompts/codex-employee-actions'
import type { CodexSession } from '../codex/structured/session-lifecycle/codex-structured-session-state'
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { resolveAuthorizedSharedDeliverableFlags } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { evaluateExecutionGovernanceGate } from '../pelago-direct/pelago-direct-tool-exec-gate'
import { classifyDirectToolPolicy } from '../pelago-direct/pelago-direct-tool-policy'
import { pathsStayInside } from './employee-action-places'
import { createEmployeeActionDesk, type EmployeeActionDeskPorts } from './employee-action-desk'

/** What the person sees: nothing, a sheet, a question in the chat, or the engine is turned down. */
export type Outcome = 'runs' | 'sheet' | 'chat' | 'refused'

export type FakeSheet = { action: string; toolName: string; matter: string | null; command?: string }

export type EngineBench = Awaited<ReturnType<typeof createEngineBench>>

export async function createEngineBench() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-engines-')))
  const home = join(root, '.orca', 'bots', 'bot-1')
  const project = join(root, 'project')
  const scratchDir = join(root, '.gemini', 'antigravity-cli', 'brain', 'agy-1', 'scratch')
  await mkdir(join(home, 'memory'), { recursive: true })
  await mkdir(project, { recursive: true })
  await mkdir(scratchDir, { recursive: true })
  for (const name of ['notes.md', 'draft.md', 'SOUL.md', 'MEMORY.md', '.env', 'memory/a.md']) {
    await writeFile(join(home, name), `text of ${name}`)
  }
  await writeFile(join(root, 'outside.txt'), 'elsewhere')

  const sheets: FakeSheet[] = []
  const audits: { kind: string; target: string; before?: unknown; summary?: string }[] = []
  let policy: PelagoGovernancePolicy = 'balanced'
  let webAccessPolicy: PelagoWebAccessPolicy = {
    enabled: true,
    allowedDomains: [],
    blockedDomains: []
  }
  let permission: 'ask' | 'accept-edits' = 'accept-edits'
  let approve = true
  let writableAllowedDirs: string[] = []
  const bot = { id: 'bot-1', name: 'Nora', agent: 'antigravity', paused: false } as Bot

  const planned = new Set<string>()
  const bridge = {
    isBotActive: () => !bot.paused,
    approvedMatterProposalId: async () => null,
    /** The confirmed plan of a workflow, by the keys it lists. */
    workflowApprovalOf: async (input: { matterKey: string }) =>
      planned.has(input.matterKey)
        ? { workflow: 'w', pipelineId: 'p', version: 1, runId: 'r', trial: false }
        : null,
    requestApproval: async (input: {
      action: string
      toolName: string
      command?: string
      matterScope?: { key: string } | null
      signal?: AbortSignal
      onAsked?: (manager: string | null, id?: string) => void
    }) => {
      sheets.push({
        action: input.action,
        toolName: input.toolName,
        matter: input.matterScope?.key ?? null,
        ...(input.command ? { command: input.command } : {})
      })
      input.onAsked?.(null, `P-${sheets.length}`)
      return { approved: approve, proposalId: `P-${sheets.length}`, note: null }
    },
    capturePreFileSnapshot: async (input: {
      absPath: string
      displayPath: string
    }): Promise<PelagoExecFileBeforeSnapshot> => ({
      kind: 'exec_file_before',
      existed: true,
      path: input.absPath,
      displayPath: input.displayPath,
      zoneKind: 'bot_workspace',
      sha256: 'a'.repeat(64),
      byteLength: 3,
      blobId: 'blob-1'
    }),
    recordFileAudit: async (input: { op: string; displayPath: string; before: unknown }) =>
      void audits.push({ kind: input.op, target: input.displayPath, before: input.before }),
    capturePreGitCommit: async () => null,
    recordGitCommitAudit: async () => false,
    recordIrreversibleAudit: async (input: { action: string; targetId: string; summary: string }) =>
      void audits.push({ kind: input.action, target: input.targetId, summary: input.summary })
  }

  const context = (): DirectToolDispatchContext =>
    ({
      sessionId: 'chat-1',
      agent: bot.agent,
      botId: bot.id,
      initialBotId: bot.id,
      isBotHomeSession: true,
      hasBoundPersona: false,
      isStructuredWorkerSession: false,
      actsForOwner: owner,
      launchDirectory: home,
      readonlyAllowedDirs: [project],
      subordinateHomes: [],
      writableAllowedDirs,
      permissionMode: permission,
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      secrets: [],
      vaultProxyEnabled: true,
      turnScope: { kind: 'thread' },
      sink: { appendItem: () => {}, appendTombstone: () => {}, publish: () => {} },
      webAccessPolicy,
      signal: new AbortController().signal,
      pelagoDirectCollab: {
        readGovernancePolicy: async () => policy,
        executionGovernance: bridge
      }
    }) as unknown as DirectToolDispatchContext

  let owner = true
  /** Tools as the host finds them installed, by `server/tool`. */
  const installed = new Map<string, PelagoDirectMcpToolMeta>()
  const ports: EmployeeActionDeskPorts = {
    employeeOf: (sessionId) => (sessionId === 'chat-1' ? { bot, isIsolatedStep: false } : null),
    actsForOwner: async (_sessionId, turnId) => owner && turnId === 'turn-1',
    context: async (_employee, input) => ({
      ...context(),
      ...(input.providerSessionId === 'agy-1'
        ? { sessionTempDirs: [scratchDir], readonlyAllowedDirs: [project, scratchDir] }
        : {}),
      permissionMode: input.permission === 'ask' ? 'ask' : permission,
      onOtherEngine: true,
      signal: input.signal
    }),
    installedTool: async (_employee, { server, tool }) => installed.get(`${server}/${tool}`) ?? null
  }
  const desk = createEmployeeActionDesk(ports)

  /** Runs `ask` and says what the person saw of it. */
  const watched = async (ask: () => Promise<Outcome>): Promise<Outcome> => {
    const before = sheets.length
    const outcome = await ask()
    return sheets.length > before && outcome === 'runs' ? 'sheet' : outcome
  }

  const askDirect = (tool: string, args: Record<string, unknown>): Promise<Outcome> =>
    watched(async () => {
      const ctx = context()
      const flags = await resolveAuthorizedSharedDeliverableFlags(tool, args, ctx)
      const verdict = classifyDirectToolPolicy(tool, args, {
        ...ctx,
        isBotSession: true,
        hasCollabServices: true
      })
      if (verdict.decision === 'deny') {
        return 'refused'
      }
      const gate = await evaluateExecutionGovernanceGate(
        { callId: 'c', name: tool, argsJson: JSON.stringify(args) },
        args,
        ctx,
        flags.isAuthorizedSharedDeliverableMutation
      )
      // The file tools hold to the employee's folders themselves, after every other check.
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

  let call = 0
  const employeeActions = new AcpEmployeeActions(desk, 'chat-1', home)

  /** As agy asks: the call is announced with its input, the request names little more than its id. */
  const askAcp = (toolCall: Omit<RequestPermissionRequest['toolCall'], 'toolCallId'>): Promise<Outcome> =>
    watched(async () => {
      const toolCallId = `call_${(call += 1)}`
      const { rawInput: _announcedOnly, ...named } = toolCall
      employeeActions.observe({
        kind: 'known',
        notification: {
          sessionId: 'agy-1',
          update: { sessionUpdate: 'tool_call', toolCallId, title: 'x', ...toolCall, status: 'pending' }
        }
      } as never)
      const lane = { openTurnId: 'turn-1', agentTurn: { awaitRequests: () => {} } }
      const prompts = new AcpStructuredPrompts(
        () => lane as never,
        () => true,
        employeeActions
      )
      prompts.handle = async () => ({ outcome: { outcome: 'selected', optionId: 'in-chat' } })
      const child = {
        sessionId: 'chat-1',
        acquisitionGeneration: 'g1',
        lane,
        spec: ANTIGRAVITY_LAUNCH_SPEC,
        cwd: home,
        prompts,
        permission,
        permissionModes: { [permission]: permission },
        launchArgsGrantFullAccess: false,
        turns: { acceptsRequests: true },
        options: {
          configOptions: [{ id: 'mode', currentValue: permission }],
          modeConfigId: () => 'mode',
          reportedPermissionMode: () => permission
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
        { id: call, signal: new AbortController().signal }
      )
      const chosen = reply.outcome.outcome === 'selected' ? reply.outcome.optionId : 'cancelled'
      return chosen === 'allow' ? 'runs' : chosen === 'in-chat' ? 'chat' : 'refused'
    })

  const codex = new CodexEmployeeActions(() => desk)
  /** As Codex asks: the item starts, then a request names it. */
  const askCodex = (
    item: Record<string, unknown>,
    request: { method: string; params?: Record<string, unknown> },
    options?: { complete?: boolean }
  ): Promise<Outcome> =>
    watched(
      () =>
        new Promise<Outcome>((resolve) => {
          const id = `item-${(call += 1)}`
          const session = {
            ended: false,
            threadId: 't1',
            acquisitionGeneration: 'g1',
            activeTurnIds: new Set(['turn-1']),
            permissions: { acquiredMode: permission, cwd: home, launchSandboxIntact: true },
            connection: {
              closed: false,
              request: async () => ({}),
              respond: (_id: unknown, reply: { decision?: string; action?: string }) => {
                const outcome: Outcome =
                  reply.decision === 'accept' || reply.action === 'accept' ? 'runs' : 'refused'
                if (options?.complete && outcome === 'runs') {
                  codex.observe('chat-1', session, 'item/completed', {
                    item: { id, ...item, status: 'completed' }
                  })
                }
                resolve(outcome)
              }
            }
          } as unknown as CodexSession
          codex.observe('chat-1', session, 'item/started', { item: { id, ...item } })
          const taken = codex.takes(
            'chat-1',
            session,
            {
              id: call,
              method: request.method,
              params: { threadId: 't1', turnId: 'turn-1', itemId: id, ...request.params }
            },
            () => resolve('chat')
          )
          if (!taken) {
            resolve('chat')
          }
        })
    )

  return {
    home,
    project,
    root,
    scratchDir,
    bot,
    desk,
    sheets,
    audits,
    context,
    installed,
    planned,
    askDirect,
    askAcp,
    askCodex,
    employeeActions,
    setPolicy: (next: PelagoGovernancePolicy) => void (policy = next),
    setWebAccessPolicy: (next: PelagoWebAccessPolicy) => void (webAccessPolicy = next),
    setPermission: (next: 'ask' | 'accept-edits') => void (permission = next),
    setApprove: (next: boolean) => void (approve = next),
    setOwner: (next: boolean) => void (owner = next),
    setWritableAllowedDirs: (dirs: string[]) => void (writableAllowedDirs = dirs),
    dispose: () => rm(root, { recursive: true, force: true })
  }
}
