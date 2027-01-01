// An employee's permission requests from Codex, answered by the company's rules instead of a card in the chat,
// and what its commands and patches changed, for the employee's record.
import type { AgentChatPermissionChoice } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { BoundedMap } from '../../../../shared/collections/bounded-map'
import { readCodexStdioToolNames } from '../../../bots/bot-tools-codex'
import type {
  EmployeeAction,
  EmployeeActionAnswer,
  EmployeeActionDesk
} from '../../../employee-actions/employee-action'
import type { CodexAppServerServerRequest } from '../../app-server/codex-app-server-connection-types'
import { readRecord, readString } from '../../app-server/codex-item-field-readers'
import { readCodexTurnId } from '../../app-server/codex-structured-thread-facts'
import type {
  CodexSession,
  CodexStructuredSessionAdapterDeps
} from '../session-lifecycle/codex-structured-session-state'
import {
  AFTER_REFUSAL_LINES,
  refusedStepLine,
  type RefusedStep
} from '../../../employee-actions/employee-refusal-words'
import { markTurnReadExternalContent } from '../../../pelago-direct/pelago-direct-turn-external-reads'
import {
  codexFileChanges,
  codexItemAction,
  readCodexEmployeeAction
} from './codex-employee-action-reader'
import { onlyForThisTime, replyTo } from './codex-employee-card'
import { readCodexTyping } from './codex-employee-typing'
import { CodexCommandSandboxes } from './codex-command-sandbox'
import { routeCodexEmployeeUserInput } from './codex-employee-question-bridge'
import { CODEX_USER_INPUT_METHOD } from './codex-prompt-registry'

type Review = { sessionId: string; requestId: number | string; turnId: string | null; controller: AbortController }
type SessionWork = {
  /** Announced items that have not ended. */
  running: BoundedMap<string, Record<string, unknown>>
  /** Completed item ids already reported to the desk, so duplicate completions record once. */
  finished: BoundedMap<string, true>
}

export class CodexEmployeeActions {
  private readonly bySession = new WeakMap<CodexSession, SessionWork>()
  private readonly reviews = new Set<Review>()

  constructor(
    private readonly desk: () => EmployeeActionDesk | undefined,
    private readonly sandboxes = new CodexCommandSandboxes()
  ) {}

  private workOf(session: CodexSession): SessionWork {
    let work = this.bySession.get(session)
    if (!work) {
      work = {
        running: new BoundedMap({ maxEntries: 128 }),
        finished: new BoundedMap({ maxEntries: 512 })
      }
      this.bySession.set(session, work)
    }
    return work
  }

  /** The chat's Codex is gone: a sheet nobody waits for closes. */
  end(sessionId: string): void {
    for (const review of this.reviews) {
      if (review.sessionId === sessionId) {
        review.controller.abort()
      }
    }
  }

  /** The adapter's own report of an ending, on whichever path it ends, also ends what waits here. */
  withEndings(deps: CodexStructuredSessionAdapterDeps): CodexStructuredSessionAdapterDeps {
    return {
      ...deps,
      onEvent: (event) => {
        if (event.type === 'ended') {
          this.end(event.sessionId)
        }
        deps.onEvent?.(event)
      }
    }
  }

  observe(sessionId: string, session: CodexSession, method: string, params: unknown): void {
    const desk = this.desk()
    if (!desk) {
      return
    }
    const record = readRecord(params)
    if (method === 'turn/completed' || method === 'serverRequest/resolved') {
      const ended = method === 'turn/completed' ? readCodexTurnId(params) : null
      for (const review of this.reviews) {
        if (
          review.sessionId === sessionId &&
          (ended === null ? review.requestId === record.requestId : review.turnId === ended)
        ) {
          review.controller.abort()
        }
      }
      return
    }
    if (method === 'turn/started' && desk.covers(sessionId)) {
      this.sandboxes.learn(session)
      return
    }
    if (method === 'mcpServer/startupStatus/updated') {
      const server = readString(record, 'name')
      if (server && record.status === 'failed' && desk.covers(sessionId)) {
        desk.toolServerFailed?.(server)
      }
      return
    }
    if (method === 'item/fileChange/patchUpdated') {
      const itemId = readString(record, 'itemId')
      const known = itemId ? this.bySession.get(session)?.running.get(itemId) : undefined
      if (itemId && known) {
        this.workOf(session).running.set(itemId, { ...known, changes: record.changes })
      }
      return
    }
    const typing = readCodexTyping(method, record, this.workOf(session).running)
    if (typing !== 'other') {
      if (typing !== 'nothing' && desk.covers(sessionId)) {
        desk.typed?.({ sessionId, folder: folderOf(session), ...typing })
      }
      return
    }
    if (method !== 'item/started' && method !== 'item/completed') {
      return
    }
    const item = readRecord(record.item)
    const id = readString(item, 'id')
    if (
      method === 'item/completed' &&
      String(item.type) === 'webSearch' &&
      item.status !== 'failed' &&
      desk.covers(sessionId)
    ) {
      markTurnReadExternalContent(sessionId, [...(session.activeTurnIds ?? [])].at(-1) ?? null)
      return
    }
    if (!id || !/^(?:commandExecution|fileChange|mcpToolCall)$/.test(String(item.type))) {
      return
    }
    const { running, finished } = this.workOf(session)
    if (method === 'item/started') {
      running.set(id, { ...item, announcedAt: Date.now() })
      return
    }
    if (finished.get(id)) {
      return
    }
    const known = running.get(id)
    running.delete(id)
    const mergedItem =
      item.type === 'fileChange' &&
      (!Array.isArray(item.changes) || item.changes.length === 0) &&
      Array.isArray(known?.changes)
        ? { ...item, changes: known.changes }
        : item
    const action = codexItemAction(mergedItem)
    if (known !== undefined && action && desk.covers(sessionId)) {
      finished.set(id, true)
      const fileChanges =
        mergedItem.type === 'fileChange' ? codexFileChanges(mergedItem.changes) : []
      desk.ended({
        sessionId,
        turnId: [...(session.activeTurnIds ?? [])].at(-1) ?? null,
        callId: id,
        folder: folderOf(session),
        action,
        ...this.sandboxes.ofUnasked(session, permissionOf(session), mergedItem, known.announcedAt),
        failed:
          mergedItem.status !== 'completed' ||
          (typeof mergedItem.exitCode === 'number' && mergedItem.exitCode !== 0),
        tell: (notice) => void inject(session, session.threadId, notice),
        ...(fileChanges.length > 0 ? { fileChanges } : {})
      })
    }
  }

  /** Hands a request to the rules, or to `askInChat` when they do not take it. */
  deliver(
    sessionId: string,
    session: CodexSession | undefined,
    request: CodexAppServerServerRequest,
    askInChat: (session: CodexSession | undefined, request: CodexAppServerServerRequest) => void
  ): void {
    const asked = this.desk()?.covers(sessionId) ? onlyForThisTime(request) : request
    if (!session || !this.takes(sessionId, session, request, () => askInChat(session, asked))) {
      askInChat(session, asked)
    }
  }

  /** Whether the rules take this request. When they leave it to the person, `askInChat` runs as before. */
  takes(
    sessionId: string,
    session: CodexSession,
    request: CodexAppServerServerRequest,
    askInChat: () => void
  ): boolean {
    const desk = this.desk()
    const decisions = readRecord(request.params).availableDecisions
    if (
      !desk ||
      session.readOnly ||
      (Array.isArray(decisions) && !decisions.includes('accept')) ||
      !desk.covers(sessionId)
    ) {
      return false
    }
    if (request.method === CODEX_USER_INPUT_METHOD && desk.askDelegator) {
      const turnId = [...(session.activeTurnIds ?? [])].at(-1) ?? null
      const review: Review = { sessionId, requestId: request.id, turnId, controller: new AbortController() }
      this.reviews.add(review)
      const taken = routeCodexEmployeeUserInput({
        sessionId, session, request, askDelegator: desk.askDelegator,
        signal: review.controller.signal, askInChat, onDone: () => this.reviews.delete(review)
      })
      if (!taken) { this.reviews.delete(review) }
      return taken
    }
    const read = readCodexEmployeeAction(request, new Map(this.workOf(session).running.entries()))
    if (!read) {
      return false
    }
    const turnId = [...(session.activeTurnIds ?? [])].at(-1) ?? null
    const review: Review = {
      sessionId,
      requestId: request.id,
      turnId,
      controller: new AbortController()
    }
    this.reviews.add(review)
    const isLive = (): boolean => !session.ended && !session.connection.closed
    void withOwnerServersMarked(read.action, session.codexHome)
      .then((action) =>
        desk.answer({
        sessionId,
        turnId,
        engine: 'Codex',
        generation: session.acquisitionGeneration,
        callId: read.itemId || String(request.id),
        folder: folderOf(session),
        permission: permissionOf(session),
        action,
        signal: review.controller.signal
        })
      )
      .catch((error: unknown): EmployeeActionAnswer => {
        console.warn('[employee-actions] a request could not be judged; the chat asks', error)
        return { kind: 'ask-in-chat' }
      })
      .then(async (answer) => {
        if (answer.kind === 'refuse' && !answer.interrupted && isLive()) {
          await tellWhy(session, request, { ...answer, action: read.action })
        }
        // Codex withdrew it, or is gone.
        if (review.controller.signal.aborted || !isLive()) {
          return
        }
        if (answer.kind === 'ask-in-chat') {
          askInChat()
          return
        }
        session.connection.respond(request.id, replyTo(request.method, answer.kind === 'allow'))
      })
      .catch((error: unknown) =>
        console.warn('[employee-actions] could not answer a request of Codex', error)
      )
      .finally(() => this.reviews.delete(review))
    return true
  }
}

/** Codex only tells its model "rejected by user". The reason is laid beside that answer, where the model reads it at
 *  its next step; an older Codex does not know the request and goes on without it. */
async function tellWhy(
  session: CodexSession,
  request: CodexAppServerServerRequest,
  step: RefusedStep
): Promise<void> {
  await inject(
    session,
    readString(readRecord(request.params), 'threadId') ?? session.threadId,
    ['[Pelago: this step was not run]', refusedStepLine(step), '', ...AFTER_REFUSAL_LINES].join('\n')
  )
}

async function inject(session: CodexSession, threadId: string, text: string): Promise<void> {
  try {
    await session.connection.request(
      'thread/inject_items',
      {
        threadId,
        items: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }]
      },
      { timeoutMs: 3_000 }
    )
  } catch (error) {
    console.warn('[employee-actions] Codex could not be told about a step', error)
  }
}

/** Under a name the owner also uses in Codex's own settings, Codex runs the owner's server, not Pelago's. */
async function withOwnerServersMarked(
  action: EmployeeAction,
  codexHome: string | null | undefined
): Promise<EmployeeAction> {
  if (action.kind !== 'tool') {
    return action
  }
  const taken = codexHome ? await readCodexStdioToolNames(codexHome).catch(() => null) : null
  return taken && !taken.has(action.server) ? action : { ...action, isMaybeOther: true }
}

function permissionOf(session: CodexSession): AgentChatPermissionChoice {
  return session.permissions?.appliedMode ?? session.permissions?.acquiredMode ?? 'ask'
}

function folderOf(session: CodexSession): string {
  return session.permissions?.cwd ?? ''
}
