// What an employee on another engine (Antigravity, Codex) wants to do, in words every engine shares. The engine's
// own request is read into one of these; everything after that is the same rule book Pelago Direct uses.
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { BuiltInEmployeeQuestionOutcome } from '../bots/pelago-org/pelago-delegation-native-ask'
import { refusalMarks } from '../pelago-direct/pelago-direct-exec-approval-notices'
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import type { DirectReadScope } from '../pelago-direct/pelago-direct-plain-read'

export type EmployeeAction =
  | { kind: 'command'; command: string; cwd?: string; purpose?: string }
  | { kind: 'read'; paths: readonly string[] }
  | { kind: 'write'; paths: readonly string[]; emptiesFile?: boolean; wholeFile?: boolean }
  | { kind: 'delete'; paths: readonly string[] }
  | { kind: 'fetch'; url: string }
  | { kind: 'search'; query: string; domains?: readonly string[] }
  /** A tool of an MCP server. */
  | {
      kind: 'tool'
      server: string
      tool: string
      args: Record<string, unknown>
      /** The engine may have a server of its own under this name, which nobody here knows. */
      isMaybeOther?: boolean
      /** The tool as it is installed for the employee now, filled in by the host. */
      installed?: PelagoDirectMcpToolMeta
    }
  /** Several of the above in one request, answered together. */
  | { kind: 'several'; actions: readonly EmployeeAction[] }
  /** The request does not say for certain what it does. */
  | {
      kind: 'unclear'
      label: string
      detail: string
      /** The MCP server it is about, when that much is certain. */
      server?: string
    }

export type EmployeeActionRequest = {
  sessionId: string
  /** The provider's own conversation/session id when known (e.g. Antigravity's conversation id). */
  providerSessionId?: string
  /** The running turn, as the chat saves it; null when none runs. */
  turnId: string | null
  /** The engine as people know it, such as "Antigravity". */
  engine: string
  /** Changes when the engine starts again, so an approval never outlives the tools it was given for. */
  generation: string
  /** The engine's own id of the call, to find the request again when the call has ended. */
  callId: string
  /** The folder the engine works in. */
  folder: string
  permission: AgentChatPermissionChoice
  action: EmployeeAction
  signal: AbortSignal
}

export type EmployeeActionContextInput = Pick<
  EmployeeActionRequest,
  'sessionId' | 'providerSessionId' | 'folder' | 'permission' | 'signal'
> & {
  turnId?: string | null
}

export type EmployeeActionAnswer =
  | { kind: 'allow' }
  /** `byPerson`: the owner or a manager said no; else nobody was asked and the reason says what to do instead. */
  | { kind: 'refuse'; reason: string; reasonFromPerson?: boolean; byPerson?: boolean; interrupted?: boolean }
  /** The host does not answer: the engine's own question goes to the chat, as in any other session. */
  | { kind: 'ask-in-chat' }

export type EmployeeFileChangeEvidence =
  | {
      kind: 'acp_diff'
      path: string
      oldText: string | null | undefined
      newText: string
    }
  | {
      kind: 'codex_change'
      path: string
      changeKind: 'add' | 'update' | 'delete'
      diff: string
      movePath?: string | null
    }

/** Converts an approval-sheet outcome into a refusal answer while marking human-written notes. */
export function employeeApprovalRefusal(
  reason: string,
  approval: { interrupted?: boolean; note?: string | null; handedBack?: string },
  aborted: boolean
): EmployeeActionAnswer {
  if (approval.interrupted || aborted) {
    return { kind: 'refuse', reason, interrupted: true }
  }
  return { kind: 'refuse', reason, ...refusalMarks(approval) }
}

/** Converts an execution governance gate denial or interruption into an `EmployeeActionAnswer`. */
export function employeeGateRefusal(
  gate:
    | { kind: 'deny'; reason: string; reasonFromPerson?: boolean; byPerson?: boolean }
    | { kind: 'interrupted'; message: string }
): EmployeeActionAnswer {
  if (gate.kind === 'interrupted') {
    return { kind: 'refuse', reason: gate.message, interrupted: true }
  }
  return {
    kind: 'refuse',
    reason: gate.reason,
    ...(gate.byPerson ? { byPerson: true } : {}),
    ...(gate.reasonFromPerson ? { reasonFromPerson: true } : {})
  }
}

export type EmployeeActionResult = Pick<
  EmployeeActionRequest,
  'sessionId' | 'callId' | 'folder' | 'action'
> & {
  /** The running turn when known, so unasked external reads taint the right turn. */
  turnId?: string | null
  failed: boolean
  /** The engine ran it where nothing can be written, unless it asked first. */
  isReadOnlyUnlessAsked?: boolean
  /** When a command began that the engine, unless it asked, told of only afterwards and ran with nothing to hold it. */
  unaskedSince?: number
  /** Per-file diffs reported by the engine for this completed call, used to recover before-content. */
  fileChanges?: readonly EmployeeFileChangeEvidence[]
  /** Lets the engine's model know what was seen after the call ended. */
  tell?: (notice: string) => void
}

export type EmployeeTypedInput = Pick<EmployeeActionRequest, 'sessionId' | 'callId' | 'folder'> & {
  program: string
  text: string
}

export type EmployeeActionDesk = {
  /** Whether a request of this chat is judged here at all. */
  covers: (sessionId: string) => boolean
  answer: (request: EmployeeActionRequest) => Promise<EmployeeActionAnswer>
  /** A call has ended; what it changed goes into the employee's record. */
  ended: (result: EmployeeActionResult) => void
  /** Text went into a program that runs already; the engine asked nobody about it. */
  typed?: (input: EmployeeTypedInput) => void
  /** The engine could not start a tool server it was given. */
  toolServerFailed?: (server: string) => void
  /** The folders a look-around run of `sessionId` may read; null falls back to its own folder. */
  readScope?: (input: {
    sessionId: string
    folder: string
    signal: AbortSignal
  }) => Promise<DirectReadScope | null>
  /** What a chat whose engine keeps its first instructions has to be told since; null when there is nothing new. */
  toolNews?: (sessionId: string, isNewChat: boolean) => Promise<{ text: string; told: () => Promise<void> } | null>
  /** Routes a built-in engine ask-user prompt to the delegator/owner during an active delegation or workflow step. */
  askDelegator?: (input: {
    sessionId: string
    question: string
    options?: readonly string[]
    signal: AbortSignal
  }) => Promise<BuiltInEmployeeQuestionOutcome>
}

/** The parts a request is made of. */
export function partsOf(action: EmployeeAction): readonly EmployeeAction[] {
  return action.kind === 'several' ? action.actions.flatMap(partsOf) : [action]
}
