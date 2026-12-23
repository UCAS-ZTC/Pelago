// Zero-token local `/help` command handler & read-only department budget loader for Pelago Direct.
import { randomUUID } from 'node:crypto'
import { access } from 'node:fs/promises'
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { AgentSessionContextUsage } from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import type { AgentSessionFailureFact } from '../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../shared/agent-session/failures/agent-session-failure-words'
import type { AgentJournalTurnScope } from '../../shared/agent-session/journal/agent-session-journal-turn-scope'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../shared/agent-session/journal/agent-session-turn-notice'
import type { Bot } from '../../shared/bot-types'
import type { NativeChatBlock } from '../../shared/native-chat/native-chat-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { listDepartmentRows } from '../bots/pelago-org/pelago-department-queries'
import { pelagoOrgStoreFile } from '../bots/pelago-org/pelago-org-ops'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'
import type { StructuredAgentSessionEventSink } from '../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import SyncDatabase, { isSqliteAvailable } from '../sqlite/sync-database'
import {
  collectPelagoDirectSessionAttachmentFiles,
  type SessionUploadClaimChecker
} from './pelago-direct-attachment-files'
import { buildDirectJournalIdentity } from './pelago-direct-journal-input'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type { PelagoDirectPermissionMode } from './pelago-direct-tool-definitions'
import { normalizeDirectPermissionMode } from './pelago-direct-tool-policy'

export const PELAGO_DIRECT_HELP_TEXT = [
  '**Pelago Direct — Commands & Capabilities**',
  '',
  '- `/help` — Show this command reference locally (zero tokens).',
  '- `/pipeline [list|run <id> [key=value ...]|status [runId]|pause|resume|approve|reject|cancel]` — Control SOP pipelines directly from chat (zero tokens).',
  '- `/clear` — Clear conversation context and start fresh in this chat.',
  '- `/mcp` — Inspect connected Host & Bot-private MCP servers or reconnect them.',
  '- `@mentions` — Mention workspace files or another bot directly in your message.',
  '- **Attachments** — Attach images (PNG, JPEG, WebP, GIF) or files (`.txt`, `.md`, `.csv`, `.json`, `.log`, `.pdf`, `.docx`, `.xlsx`) for inspection.',
  '- **Modes** — Use the toolbar to switch between Default / Plan mode and Ask / Accept Edits / Full Access permissions.'
].join('\n')

export function isPelagoDirectHelpCommand(
  text: string,
  blocks: readonly NativeChatBlock[]
): boolean {
  return text.trim().toLowerCase() === '/help' && !blocks.some((b) => b.type === 'image-ref')
}

export function emitPelagoDirectLocalReplyTurn(args: {
  sessionId: string
  turnId: string
  turnIdentity: ReturnType<typeof buildDirectJournalIdentity>
  turnScope: AgentJournalTurnScope
  userItemId: string
  startedAt: number
  requestedAt: number
  sink: StructuredAgentSessionEventSink
  replyText: string
  itemPrefix?: string
}): void {
  args.sink.appendItem(
    buildDirectJournalIdentity(
      'pelago-direct',
      args.sessionId,
      `${args.itemPrefix ?? 'pd-local'}:${randomUUID()}`
    ),
    {
      kind: 'message',
      role: 'assistant',
      state: 'completed',
      blocks: [{ type: 'text', text: args.replyText }]
    },
    { turnScope: args.turnScope }
  )
  const completedAt = Date.now()
  args.sink.appendItem(
    args.turnIdentity,
    {
      kind: 'turn',
      turnId: args.turnId,
      state: 'completed',
      outcome: 'success',
      userItemId: args.userItemId,
      startedAt: args.startedAt,
      requestedAt: args.requestedAt,
      completedAt,
      durationMs: Math.max(0, completedAt - args.startedAt)
    },
    { turnScope: args.turnScope }
  )
  args.sink.publish()
}

export function emitPelagoDirectLocalHelpTurn(args: {
  sessionId: string
  turnId: string
  turnIdentity: ReturnType<typeof buildDirectJournalIdentity>
  turnScope: AgentJournalTurnScope
  userItemId: string
  startedAt: number
  requestedAt: number
  sink: StructuredAgentSessionEventSink
}): void {
  emitPelagoDirectLocalReplyTurn({
    ...args,
    replyText: PELAGO_DIRECT_HELP_TEXT,
    itemPrefix: 'pd-help'
  })
}

/**
 * Best-effort read-only load of persisted departments from `pelago-org.sqlite` when no runtime
 * `listDepartments` callback was injected. Never creates the DB if absent; treats ONLY `ENOENT`
 * as absent (`unavailable: false`) and fails closed (`unavailable: true`) on all other errors.
 */
export async function readPelagoDirectHostDepartments(options?: {
  dbPath?: string
  checkAccess?: (path: string) => Promise<void>
}): Promise<{
  departments: PelagoDepartmentRecord[]
  unavailable: boolean
}> {
  if (!options?.dbPath && !hasAppEnvironment()) {
    return { departments: [], unavailable: false }
  }
  if (!isSqliteAvailable()) {
    return { departments: [], unavailable: false }
  }
  const dbPath = options?.dbPath ?? pelagoOrgStoreFile(getProfileUserDataPath())
  const checkAccess = options?.checkAccess ?? ((p: string) => access(p))
  try {
    await checkAccess(dbPath)
  } catch (error) {
    if (isENOENT(error)) {
      return { departments: [], unavailable: false }
    }
    return { departments: [], unavailable: true }
  }
  let db: SyncDatabase | null = null
  try {
    db = new SyncDatabase(dbPath, { readonly: true, fileMustExist: true, timeout: 2_000 })
    const tableExists = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pelago_departments'")
      .get()
    if (!tableExists) {
      return { departments: [], unavailable: false }
    }
    return { departments: listDepartmentRows(db), unavailable: false }
  } catch {
    return { departments: [], unavailable: true }
  } finally {
    try {
      db?.close()
    } catch {
      // Ignore secondary close error.
    }
  }
}

export async function resolveTurnDepartments(
  hasBot: boolean,
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
): Promise<{ departments: readonly PelagoDepartmentRecord[]; unavailable: boolean }> {
  if (!hasBot) {
    return { departments: [], unavailable: false }
  }
  if (listDepartments) {
    try {
      return { departments: await listDepartments(), unavailable: false }
    } catch {
      return { departments: [], unavailable: true }
    }
  }
  return readPelagoDirectHostDepartments()
}

export type PelagoDirectAttachedFilesCache = {
  floorKey: string | null
  files: Set<string>
}

/** Clamps non-owner or paused-bot turns strictly to `'ask'` so untrusted/paused actors never auto-approve edits. */
export function resolveLiveDirectPermissionMode(input: {
  permissionChoice: AgentChatPermissionChoice
  getPermissionChoice?: () => AgentChatPermissionChoice
  readActsForOwner?: () => boolean
  readBot?: () => Bot | null
  fallbackBot: Bot | null
}): PelagoDirectPermissionMode {
  const liveBot = input.readBot ? input.readBot() : input.fallbackBot
  if (liveBot?.paused) {
    return 'ask'
  }
  const liveActsForOwner = input.readActsForOwner ? input.readActsForOwner() : liveBot === null
  if (!liveActsForOwner) {
    return 'ask'
  }
  return normalizeDirectPermissionMode(input.getPermissionChoice?.() ?? input.permissionChoice)
}

const COMPACTED_HISTORY_DIGEST_PREFIX = '[Compacted Earlier Session Context'

/** Collects and caches canonical claimed session-attached files; clears cache on `/clear` floor advance. */
export async function resolveTurnReadonlyAttachedFiles(input: {
  attachmentStoreRoot?: string | null
  actsForOwner: boolean
  isUploadClaimed?: SessionUploadClaimChecker
  contextFloorKey?: string
  blocks: readonly NativeChatBlock[]
  replayedMessages: readonly ModelFabricIrMessage[]
  postFloorUserTexts?: readonly string[]
  sessionAttachedCache?: PelagoDirectAttachedFilesCache
}): Promise<string[]> {
  if (input.sessionAttachedCache && input.contextFloorKey !== undefined) {
    if (
      input.sessionAttachedCache.floorKey !== null &&
      input.sessionAttachedCache.floorKey !== input.contextFloorKey
    ) {
      input.sessionAttachedCache.files.clear()
    }
    input.sessionAttachedCache.floorKey = input.contextFloorKey
  }
  if (!input.actsForOwner) {
    return []
  }
  // Prefer pre-compaction post-floor root user texts when available so compacted turns keep attachment access;
  // skip untrusted compacted history digests so summarized assistant/tool logs never feed attachment extraction.
  const historyUserTexts = input.postFloorUserTexts
    ? [...input.postFloorUserTexts]
    : input.replayedMessages
        .filter((msg) => msg.role === 'user')
        .flatMap((msg) =>
          msg.parts.flatMap((p) =>
            p.kind === 'text' && !p.text.trimStart().startsWith(COMPACTED_HISTORY_DIGEST_PREFIX)
              ? [p.text]
              : []
          )
        )
  const found = await collectPelagoDirectSessionAttachmentFiles({
    attachmentStoreRoot: input.attachmentStoreRoot,
    blocks: input.blocks,
    historyUserTexts,
    actsForOwner: input.actsForOwner,
    isUploadClaimed: input.isUploadClaimed
  })
  if (input.sessionAttachedCache) {
    for (const filePath of found) {
      input.sessionAttachedCache.files.add(filePath)
    }
    return [...input.sessionAttachedCache.files]
  }
  return found
}

export function createDirectTurnNoticeEmitter(args: {
  sessionId: string
  turnScope: AgentJournalTurnScope
  sink: StructuredAgentSessionEventSink
  isEnded: () => boolean
  getSecrets: () => readonly string[]
}): (text: string, presentation?: 'turn-notice' | 'compaction') => void {
  return (text, presentation = AGENT_SESSION_TURN_NOTICE_PRESENTATION) => {
    if (args.isEnded()) {
      return
    }
    args.sink.appendItem(
      buildDirectJournalIdentity('pelago-direct', args.sessionId, `pd-warn:${randomUUID()}`),
      {
        kind: 'status',
        tone: 'notice',
        presentation,
        text: scrubDirectToolText(text, args.getSecrets())
      },
      { turnScope: args.turnScope }
    )
    args.sink.publish()
  }
}

export function settlePelagoDirectTurn(args: {
  sessionId: string
  turnId: string
  turnIdentity: ReturnType<typeof buildDirectJournalIdentity>
  turnScope: AgentJournalTurnScope
  userItemId: string
  startedAt: number
  requestedAt: number
  sink: StructuredAgentSessionEventSink
  isEnded: () => boolean
  outcome: 'completed' | 'interrupted' | 'failed'
  errorMessage?: string
  failure?: AgentSessionFailureFact
  contextUsage?: AgentSessionContextUsage
}): void {
  if (args.isEnded()) {
    return
  }
  if (args.outcome === 'failed' && (args.failure || args.errorMessage)) {
    const statusBody = args.failure
      ? {
          kind: 'status' as const,
          tone: 'error' as const,
          ...agentSessionFailureWords(args.failure, {
            agentName: 'Pelago Direct',
            surface: 'row'
          })
        }
      : { kind: 'status' as const, tone: 'error' as const, text: args.errorMessage! }
    args.sink.appendItem(
      buildDirectJournalIdentity('pelago-direct', args.sessionId, `pd-err:${randomUUID()}`),
      statusBody,
      { turnScope: args.turnScope }
    )
  }
  const completedAt = Date.now()
  args.sink.appendItem(
    args.turnIdentity,
    {
      kind: 'turn',
      turnId: args.turnId,
      state: args.outcome === 'interrupted' ? 'interrupted' : 'completed',
      outcome:
        args.outcome === 'completed'
          ? 'success'
          : args.outcome === 'interrupted'
            ? 'cancellation'
            : 'failure',
      userItemId: args.userItemId,
      startedAt: args.startedAt,
      requestedAt: args.requestedAt,
      completedAt,
      durationMs: Math.max(0, completedAt - args.startedAt),
      ...(args.contextUsage ? { contextUsage: args.contextUsage } : {})
    },
    { turnScope: args.turnScope }
  )
  args.sink.publish()
}
