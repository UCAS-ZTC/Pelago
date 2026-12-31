// ACP (Antigravity) and Codex approval-request test harnesses shared by `employee-engines.test-fixture.ts`.
import { existsSync } from 'node:fs'
import type { PelagoExecFileBeforeSnapshot } from '../../shared/ztc-bots/pelago-governance-contract'
import type {
  SharedFileOverwriteDecision,
  SharedFileWriteInspectInput
} from '../bots/pelago-org/pelago-shared-file-overwrite-policy'
import type { RequestPermissionRequest } from '../acp/generated/acp-protocol.generated'
import { AcpEmployeeActions } from '../acp/requests/acp-employee-actions'
import { acpStructuredPermissionHandler } from '../acp/requests/acp-structured-permission-handler'
import { AcpStructuredPrompts } from '../acp/requests/acp-structured-prompts'
import { createAcpRefusalContinuation } from '../acp/turns/acp-refusal-continuation'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../antigravity/antigravity-acp-launch-spec'
import { CodexEmployeeActions } from '../codex/structured/prompts/codex-employee-actions'
import type { CodexSession } from '../codex/structured/session-lifecycle/codex-structured-session-state'
import type { EmployeeActionDesk } from './employee-action'

export type DriverOutcome = 'runs' | 'sheet' | 'chat' | 'refused'

export function createAcpAndCodexDrivers(deps: {
  desk: EmployeeActionDesk
  home: string
  getPermission: () => 'ask' | 'accept-edits'
  watched: (ask: () => Promise<DriverOutcome>) => Promise<DriverOutcome>
  /** What the model itself reads after a refusal, in the words that go over the wire. */
  told?: string[]
}) {
  let call = 0
  const refusals = createAcpRefusalContinuation({ dialect: ANTIGRAVITY_LAUNCH_SPEC.dialect, mode: 'chat' })
  const employeeActions = new AcpEmployeeActions(deps.desk, 'chat-1', deps.home, (refusal) => {
    refusals.beginTurn('turn-1')
    refusals.noteRefusal(refusal)
    deps.told?.push(refusals.takeContinuation('turn-1') ?? '')
  })

  /** As agy asks: the call is announced with its input, the request names little more than its id. */
  const askAcp = (
    toolCall: Omit<RequestPermissionRequest['toolCall'], 'toolCallId'>
  ): Promise<DriverOutcome> =>
    deps.watched(async () => {
      const permission = deps.getPermission()
      const toolCallId = `call_${(call += 1)}`
      const { rawInput: _announcedOnly, ...named } = toolCall
      employeeActions.observe({
        kind: 'known',
        notification: {
          sessionId: 'agy-1',
          update: {
            sessionUpdate: 'tool_call',
            toolCallId,
            title: 'x',
            ...toolCall,
            status: 'pending'
          }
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
        cwd: deps.home,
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

  const codex = new CodexEmployeeActions(() => deps.desk)
  /** As Codex asks: the item starts, then a request names it. */
  const askCodex = (
    item: Record<string, unknown>,
    request: { method: string; params?: Record<string, unknown> },
    options?: { complete?: boolean }
  ): Promise<DriverOutcome> =>
    deps.watched(
      () =>
        new Promise<DriverOutcome>((resolve) => {
          const permission = deps.getPermission()
          const id = `item-${(call += 1)}`
          const session = {
            ended: false,
            threadId: 't1',
            acquisitionGeneration: 'g1',
            activeTurnIds: new Set(['turn-1']),
            permissions: { acquiredMode: permission, cwd: deps.home, launchSandboxIntact: true },
            connection: {
              closed: false,
              request: async (method: string, params: { items?: { content: { text: string }[] }[] }) => {
                if (method === 'thread/inject_items') {
                  deps.told?.push(params.items?.[0]?.content[0]?.text ?? '')
                }
                return {}
              },
              respond: (_id: unknown, reply: { decision?: string; action?: string }) => {
                const outcome: DriverOutcome =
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

  return { employeeActions, askAcp, askCodex }
}

/** The records of who wrote what in a shared folder: these files are the employee's own, any other is Bob's. */
export function inspectSharedFilesAs(own: ReadonlySet<string>) {
  return async ({ absPath }: SharedFileWriteInspectInput): Promise<SharedFileOverwriteDecision> => {
    const isThere = existsSync(absPath)
    return !isThere || own.has(absPath)
      ? { kind: 'allow', reason: isThere ? 'self_authored' : 'not_existing' }
      : {
          kind: 'block',
          message: `"${absPath}" is there already, written by Bob; choose another name such as "x-2.txt".`,
          suggestedFileName: 'x-2.txt',
          author: { botId: 'bot-2', actorName: 'Bob', actorKind: 'bot', writtenAt: null, delegationId: null, source: 'audit' }
        }
  }
}

/** A file whose content could be saved. */
export const savedFile = (input: {
  absPath: string
  displayPath: string
  isExternalOwnerPlace?: boolean
}): PelagoExecFileBeforeSnapshot => ({
  kind: 'exec_file_before',
  existed: true,
  path: input.absPath,
  displayPath: input.displayPath,
  zoneKind: input.isExternalOwnerPlace ? 'owner_named_place' : 'bot_workspace',
  sha256: 'a'.repeat(64),
  byteLength: 3,
  blobId: 'blob-1'
})
