import type { LegacyBotGroup } from '../../shared/bots/bot-group-schema'
import type Database from '../sqlite/sync-database'
import {
  botGroupRoom,
  type BotGroup,
  type BotGroupLatest,
  type BotGroupMember,
  type BotGroupMessage,
  type BotGroupTurn
} from '../../shared/bots/bot-group'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type {
  BotGroupLatestOrder,
  PendingGroupTurn
} from '../runtime/orchestration/db/bot-groups/bot-group-store-db'
import {
  patchBotGroupMessageTurn,
  pruneBotGroupMessages
} from '../runtime/orchestration/db/bot-groups/bot-group-messages-db'
import {
  cloneGroupForCaller,
  createRawDatabaseBackend,
  extractRawDatabase,
  isBotGroupStoreBackend,
  type BotGroupStoreBackend
} from './bot-group-store-backend'

export type { BotGroupLatestOrder, PendingGroupTurn }

type SessionRoomEntry = { groupId: string; threadId: string | undefined; member: BotGroupMember }

export class BotGroupStore {
  readonly remoteAsksIndexed: boolean
  private readonly backend: BotGroupStoreBackend
  private readonly db: Database | null
  private lastReplyOrder: number | undefined
  private sessionIndexHydrated = false
  private sessionIndexStamp: string | null = null
  private stampQuery: ReturnType<Database['prepare']> | null = null
  private readonly groupCache = new Map<string, BotGroup>()
  private readonly sessionToRoomIndex = new Map<string, SessionRoomEntry>()
  private readonly groupSessionKeys = new Map<string, Set<string>>()

  constructor(source: OrchestrationDb | Database | BotGroupStoreBackend) {
    this.db = extractRawDatabase(source)
    this.backend = isBotGroupStoreBackend(source) ? source : createRawDatabaseBackend(this.db!)
    this.remoteAsksIndexed = this.backend.ensureBotGroupTables()
  }

  rawDatabase(): Database | null {
    return this.db
  }

  private invalidateSessionIndex(): void {
    this.sessionIndexHydrated = false
    this.sessionIndexStamp = null
    this.groupCache.clear()
    this.sessionToRoomIndex.clear()
    this.groupSessionKeys.clear()
  }

  private readDbStamp(): string | null {
    if (!this.db || this.db.isTransaction) {
      return null
    }
    this.stampQuery ??= this.db.prepare(
      'SELECT total_changes() AS c, (SELECT data_version FROM pragma_data_version) AS dv'
    )
    const row = this.stampQuery.get() as { c?: number; dv?: number } | undefined
    return row ? `${String(row.c ?? 0)}:${String(row.dv ?? 0)}` : null
  }

  private indexGroupSessions(group: BotGroup): void {
    const prev = this.groupSessionKeys.get(group.id)
    if (prev) { for (const sid of prev) { this.sessionToRoomIndex.delete(sid) } }
    const keys = new Set<string>()
    for (const threadId of [undefined, ...(group.threads ?? []).map((t) => t.id)]) {
      const room = botGroupRoom(group, threadId)
      for (const member of room.members) {
        keys.add(member.sessionId)
        this.sessionToRoomIndex.set(member.sessionId, { groupId: group.id, threadId, member })
      }
    }
    this.groupSessionKeys.set(group.id, keys)
    this.groupCache.set(group.id, group)
  }

  private removeGroupFromIndex(groupId: string): void {
    const prev = this.groupSessionKeys.get(groupId)
    if (prev) {
      for (const sid of prev) { this.sessionToRoomIndex.delete(sid) }
      this.groupSessionKeys.delete(groupId)
    }
    this.groupCache.delete(groupId)
  }

  private ensureSessionIndex(stamp: string): void {
    if (this.sessionIndexHydrated && this.sessionIndexStamp === stamp) { return }
    this.invalidateSessionIndex()
    for (const group of this.backend.listBotGroups()) { this.indexGroupSessions(group) }
    this.sessionIndexHydrated = true
    this.sessionIndexStamp = stamp
  }

  list(): BotGroup[] { return this.backend.listBotGroups() }
  listing(): BotGroup[] { return this.backend.listBotGroupListing() }
  setSidebarOrder(groupId: string, sidebarOrder: number): void { this.backend.setBotGroupSidebarOrder(groupId, sidebarOrder) }
  reserveReplyOrder(): number {
    const previous = this.lastReplyOrder ?? this.backend.storedBotGroupReplyOrder()
    this.lastReplyOrder = Math.max(Date.now(), previous + 1)
    return this.lastReplyOrder
  }
  pendingReplyIntents(afterOrder: number) { return this.backend.listBotGroupReplyIntents(afterOrder) }
  deleteReplyIntent(order: number): void { this.backend.deleteBotGroupReplyIntent(order) }
  setLatest(groupId: string, latest: BotGroupLatest, order: BotGroupLatestOrder): boolean {
    return this.backend.setBotGroupLatest(groupId, latest, order)
  }
  legacy(): LegacyBotGroup[] { return this.backend.listLegacyBotGroups() }
  get(id: string): BotGroup {
    const group = this.backend.getBotGroup(id)
    if (this.db && !this.db.isTransaction && this.sessionIndexHydrated) {
      const stamp = this.readDbStamp()
      if (stamp && stamp === this.sessionIndexStamp) { this.indexGroupSessions(group) }
    }
    return group
  }

  /** Rollback-safe, cross-instance-fresh reverse lookup of the group room owning `sessionId`. */
  memberOf(sessionId: string): { group: BotGroup; member: BotGroupMember; threadId: string | undefined } | null {
    const stamp = this.readDbStamp()
    if (!stamp) {
      // Inside a transaction or mock backend: read live SQLite state directly so rollbacks never poison cache.
      for (const group of this.backend.listBotGroups()) {
        for (const threadId of [undefined, ...(group.threads ?? []).map((t) => t.id)]) {
          const room = botGroupRoom(group, threadId)
          const member = room.members.find((m) => m.sessionId === sessionId)
          if (member) {
            return { group: cloneGroupForCaller(room), member: { ...member }, threadId }
          }
        }
      }
      return null
    }
    this.ensureSessionIndex(stamp)
    const hit = this.sessionToRoomIndex.get(sessionId)
    if (!hit) { return null }
    const cached = this.groupCache.get(hit.groupId)
    if (!cached) { return null }
    return {
      group: cloneGroupForCaller(botGroupRoom(cached, hit.threadId)),
      member: { ...hit.member },
      threadId: hit.threadId
    }
  }

  room(groupId: string, threadId: string | undefined): BotGroup { return botGroupRoom(this.get(groupId), threadId) }
  put(group: BotGroup): void {
    this.backend.putBotGroup(group)
    if (!this.db || this.db.isTransaction) {
      this.invalidateSessionIndex()
      return
    }
    if (this.sessionIndexHydrated) {
      this.indexGroupSessions(group)
      this.sessionIndexStamp = this.readDbStamp()
    }
  }
  deleteGroup(groupId: string): void {
    this.backend.deleteBotGroup(groupId)
    if (!this.db || this.db.isTransaction) {
      this.invalidateSessionIndex()
      return
    }
    if (this.sessionIndexHydrated) {
      this.removeGroupFromIndex(groupId)
      this.sessionIndexStamp = this.readDbStamp()
    }
  }
  messages(groupId: string, limit = 40, beforeSequence = Number.MAX_SAFE_INTEGER): BotGroupMessage[] {
    return this.backend.listBotGroupMessages(groupId, limit, beforeSequence)
  }
  roomMessages(groupId: string, threadId: string | undefined, limit = 40, beforeSequence = Number.MAX_SAFE_INTEGER): BotGroupMessage[] {
    return this.backend.listBotGroupRoomMessages(groupId, threadId, limit, beforeSequence)
  }
  rootMessages(groupId: string, threadId: string | undefined, rootRequestId: string): BotGroupMessage[] {
    return this.backend.listBotGroupRootMessages(groupId, threadId, rootRequestId)
  }
  message(id: string): BotGroupMessage | null { return this.backend.getBotGroupMessage(id) }
  remoteAskMessage(requestId: string): BotGroupMessage | null { return this.backend.getBotGroupRemoteAskMessage(requestId) }
  operationMessage(operationId: string): BotGroupMessage | null { return this.backend.getBotGroupOperationMessage(operationId) }
  append(message: Omit<BotGroupMessage, 'sequence'>, contexts = new Map<string, string>()) {
    return this.backend.appendBotGroupMessage(message, contexts)
  }
  retarget(messageId: string, operationId: string): void { this.backend.retargetBotGroupMessage(messageId, operationId) }
  bindWorker(dispatchId: string, operationId: string): void { this.backend.bindBotGroupWorker(dispatchId, operationId) }
  workerOperation(dispatchId: string): string | null { return this.backend.getBotGroupWorkerOperation(dispatchId) }
  pending(): PendingGroupTurn[] { return this.backend.listPendingBotGroupTurns() }
  pendingContext(operationId: string): string | null { return this.backend.getBotGroupPendingContext(operationId) }
  delivered(operationIds: readonly string[]): void { this.backend.markBotGroupOperationsDelivered(operationIds) }
  transaction(work: () => void): void {
    this.invalidateSessionIndex()
    try {
      this.backend.runBotGroupTransaction(work)
    } finally {
      this.invalidateSessionIndex()
    }
  }
  update(message: BotGroupMessage): void { this.backend.updateBotGroupMessage(message) }

  /** Atomically re-reads `messageId` in a transaction and patches only the single `operationId` turn. */
  patchTurn(
    messageId: string,
    operationId: string,
    updater: (turn: BotGroupTurn, message: BotGroupMessage) => BotGroupTurn | null,
    messagePatch?: (message: BotGroupMessage) => Partial<Omit<BotGroupMessage, 'sequence' | 'turns'>> | null
  ): BotGroupMessage | null {
    if (this.db) {
      return patchBotGroupMessageTurn.call({ db: this.db }, messageId, operationId, updater, messagePatch)
    }
    let result: BotGroupMessage | null = null
    this.backend.runBotGroupTransaction(() => {
      const current = this.backend.getBotGroupMessage(messageId)
      if (!current) { return }
      let matched = false
      let changed = false
      const turns = current.turns.map((turn) => {
        if (turn.operationId !== operationId) { return turn }
        matched = true
        const next = updater(turn, current)
        if (!next) { return turn }
        changed = true
        return next
      })
      if (!matched) { result = current; return }
      const extra = messagePatch?.(current) ?? null
      if (!changed && !extra) { result = current; return }
      const nextMessage: BotGroupMessage = { ...current, ...extra, turns }
      this.backend.updateBotGroupMessage(nextMessage)
      result = nextMessage
    })
    return result
  }

  pruneRoomMessages(groupId: string, threadId: string | undefined, maxMessages = 5_000): number {
    return this.db ? pruneBotGroupMessages.call({ db: this.db }, groupId, threadId, maxMessages) : 0
  }

  mailLine(sessionId: string, mailId: string): BotGroupMessage | null {
    return this.backend.findBotGroupMailLine(sessionId, mailId)
  }
}
