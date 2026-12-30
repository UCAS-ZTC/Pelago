// `pelago bot approval|im|vault|doc|web`: Pelago Direct's own tools for employees on another engine.
import {
  PELAGO_EMPLOYEE_TOOL_RUN_METHOD,
  PelagoEmployeeToolRunParams
} from '../../../../shared/ztc-bots/pelago-employee-tool-contract'
import { isAgentChatPermissionChoice } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { readAgentJournalTurn } from '../../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { runEmployeeTool } from '../../../employee-actions/employee-native-tool-run'
import { conversationActsForOwner } from '../../../bots/bot-conversation-owner'
import { requireStructuredHost } from '../../../bots/bot-structured-host'
import { botTurnFor } from '../../../bots/bot-turn-for'
import { isRootTurnRecord } from '../../../bots/bot-turn-messages'
import { resolveCallerBotFromRpc } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { createPelagoDirectCollabServices } from '../../../pelago-direct/pelago-direct-collab-services'
import { resolveAgentSessionLaunchDirectory } from '../../agent-session/launch/agent-session-launch-directory'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertNonBrowserNonPluginCaller } from './rpc-caller-identity-gates'

export const BOT_EMPLOYEE_TOOL_METHOD = defineMethod({
  name: PELAGO_EMPLOYEE_TOOL_RUN_METHOD,
  permission: 'workspace',
  params: PelagoEmployeeToolRunParams,
  handler: async (params, context) => {
    const { runtime } = context
    assertNonBrowserNonPluginCaller(context, 'This command works only in an employee chat.')
    const { callerBot, verifiedSessionId } = resolveCallerBotFromRpc(context, params)
    if (!callerBot || callerBot.paused || !verifiedSessionId || context.pairedDeviceId) {
      throw new InvalidArgumentError('This command works only in a chat of an active employee.')
    }
    const isLookAround = runtime.lookAround.botOfLook(verifiedSessionId) !== null
    const isLookAroundAllowedTool =
      isLookAround &&
      (params.tool === 'company_overview' || params.tool === 'run_history' || params.tool === 'read_file')
    const turnFor = isLookAroundAllowedTool
      ? 'owner'
      : await botTurnFor(runtime, verifiedSessionId, { verifiedSessionId })
    if (turnFor === 'none') {
      throw new InvalidArgumentError('This command works only in a chat of an active employee.')
    }
    if (turnFor !== 'owner' && params.tool !== 'read_file') {
      throw new InvalidArgumentError(
        'This command works only while the employee answers the owner, not somebody else.'
      )
    }
    const actsForOwner =
      isLookAroundAllowedTool ||
      (turnFor === 'owner' && conversationActsForOwner(runtime, verifiedSessionId))
    const host = await requireStructuredHost(runtime)
    const { deps } = host
    const record = deps.store.getRecord(verifiedSessionId)
    if (!record) {
      throw new InvalidArgumentError('This chat is not known to Pelago.')
    }
    const rawInteraction = record.options?.interactionMode
    const interactionMode =
      rawInteraction === 'plan' || rawInteraction === 'ask' ? rawInteraction : 'default'
    let activeTurnId: string | undefined
    try {
      const reads = await host.journalReads(verifiedSessionId)
      const { snapshot } = await reads.operationWindow({ latestTurns: 1, turnShape: true })
      const row = snapshot.items.findLast(isRootTurnRecord)
      activeTurnId = row ? (readAgentJournalTurn(row.body)?.turnId ?? undefined) : undefined
    } catch {
      // Non-fatal: older hosts or unit tests without a journal still run the tool.
    }
    try {
      return await runEmployeeTool(
        {
          runtime,
          collab: createPelagoDirectCollabServices(runtime),
          readSessionActsForOwner: (sessionId) => conversationActsForOwner(runtime, sessionId),
          folderOf: () => {
            const { resolveWorkspacePath, store } = deps
            if (!resolveWorkspacePath) {
              throw new Error('This chat has no folder on this computer.')
            }
            return resolveAgentSessionLaunchDirectory({ resolveWorkspacePath, store }, record)
          }
        },
        {
          bot: callerBot,
          sessionId: verifiedSessionId,
          ...(activeTurnId ? { turnId: activeTurnId } : {}),
          permission: isAgentChatPermissionChoice(record.permissionMode)
            ? record.permissionMode
            : undefined,
          interactionMode,
          actsForOwner,
          readOnlyMode: isLookAround ? 'look-around' : null,
          tool: params.tool,
          args: params.args,
          ...(params.from ? { from: params.from } : {}),
          signal: context.signal ?? new AbortController().signal
        }
      )
    } catch (error) {
      throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
    }
  }
})
