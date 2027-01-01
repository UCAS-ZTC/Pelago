// One request of an employee's chat for one of Pelago's own tools, from whichever door it came (`pelago bot ...`
// or the tool entrance): whom the running turn acts for, the chat's permission and mode, then the tool itself.
import { isAgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { readAgentJournalTurn } from '../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { Bot } from '../../shared/bot-types'
import type {
  PelagoEmployeeTool,
  PelagoEmployeeToolRunResult
} from '../../shared/ztc-bots/pelago-employee-tool-contract'
import type { ToolEntranceTool } from '../../shared/ztc-bots/pelago-tool-entrance'
import { conversationActsForOwner } from '../bots/bot-conversation-owner'
import { requireStructuredHost } from '../bots/bot-structured-host'
import { botTurnFor } from '../bots/bot-turn-for'
import { isRootTurnRecord } from '../bots/bot-turn-messages'
import { createPelagoDirectCollabServices } from '../pelago-direct/pelago-direct-collab-services'
import { resolveAgentSessionLaunchDirectory } from '../runtime/agent-session/launch/agent-session-launch-directory'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { runEmployeeTool } from './employee-native-tool-run'

export type EmployeeToolRequest = {
  bot: Bot
  /** The chat Pelago verified the request came from; never one the employee named. */
  sessionId: string
  tool: PelagoEmployeeTool | ToolEntranceTool
  args: Record<string, unknown>
  from?: string
  /** Called as a tool at the entrance, not as a command. */
  isDirectCall?: boolean
  signal: AbortSignal
}

/** Why a request was turned away before the tool was asked; its words are for the employee. */
export class EmployeeToolRequestRefusal extends Error {}

const LOOK_AROUND_TOOLS: ReadonlySet<PelagoEmployeeTool | ToolEntranceTool> = new Set([
  'company_overview',
  'company_checkup',
  'run_history',
  'read_file'
])

/** A run that an outside event started also says how it ended; the tool itself notes that it was no owner's turn. */
const TOOLS_OF_ANY_TURN: ReadonlySet<PelagoEmployeeTool | ToolEntranceTool> = new Set([
  'read_file',
  'run_result'
])

export async function runEmployeeToolRequest(
  runtime: OrcaRuntimeService,
  { bot, sessionId, tool, args, from, isDirectCall, signal }: EmployeeToolRequest
): Promise<PelagoEmployeeToolRunResult> {
  const isLookAround = runtime.lookAround.botOfLook(sessionId) !== null
  const isLookAroundAllowedTool = isLookAround && LOOK_AROUND_TOOLS.has(tool)
  const turnFor = isLookAroundAllowedTool
    ? 'owner'
    : await botTurnFor(runtime, sessionId, { verifiedSessionId: sessionId })
  if (turnFor === 'none') {
    throw new EmployeeToolRequestRefusal('This command works only in a chat of an active employee.')
  }
  if (turnFor !== 'owner' && !TOOLS_OF_ANY_TURN.has(tool)) {
    throw new EmployeeToolRequestRefusal(
      'This command works only while the employee answers the owner, not somebody else.'
    )
  }
  const actsForOwner =
    isLookAroundAllowedTool || (turnFor === 'owner' && conversationActsForOwner(runtime, sessionId))
  const host = await requireStructuredHost(runtime)
  const { deps } = host
  const record = deps.store.getRecord(sessionId)
  if (!record) {
    throw new EmployeeToolRequestRefusal('This chat is not known to Pelago.')
  }
  const rawInteraction = record.options?.interactionMode
  const interactionMode =
    rawInteraction === 'plan' || rawInteraction === 'ask' ? rawInteraction : 'default'
  let activeTurnId: string | undefined
  try {
    const reads = await host.journalReads(sessionId)
    const { snapshot } = await reads.operationWindow({ latestTurns: 1, turnShape: true })
    const row = snapshot.items.findLast(isRootTurnRecord)
    activeTurnId = row ? (readAgentJournalTurn(row.body)?.turnId ?? undefined) : undefined
  } catch {
    // Non-fatal: older hosts or unit tests without a journal still run the tool.
  }
  return runEmployeeTool(
    {
      runtime,
      collab: createPelagoDirectCollabServices(runtime),
      readSessionActsForOwner: (id) => conversationActsForOwner(runtime, id),
      folderOf: () => {
        const { resolveWorkspacePath, store } = deps
        if (!resolveWorkspacePath) {
          throw new Error('This chat has no folder on this computer.')
        }
        return resolveAgentSessionLaunchDirectory({ resolveWorkspacePath, store }, record)
      }
    },
    {
      bot,
      sessionId,
      ...(activeTurnId ? { turnId: activeTurnId } : {}),
      permission: isAgentChatPermissionChoice(record.permissionMode)
        ? record.permissionMode
        : undefined,
      interactionMode,
      actsForOwner,
      readOnlyMode: isLookAround ? 'look-around' : null,
      tool,
      args,
      ...(from ? { from } : {}),
      ...(isDirectCall ? { isDirectCall } : {}),
      signal
    }
  )
}
