import type { LegacyBotGroup } from '../../shared/bots/bot-group-schema'
import Database from '../sqlite/sync-database'
import {
  botGroupRoom,
  type BotGroup,
  type BotGroupLatest,
  type BotGroupMember,
  type BotGroupMessage,
  type BotGroupTurn
} from '../../shared/bots/bot-group'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import {
  deleteBotGroup,
  ensureBotGroupTables,
  getBotGroup,
  listBotGroupListing,
  listBotGroups,
  listLegacyBotGroups,
  putBotGroup,
  runBotGroupTransaction,
  setBotGroupLatest,
  setBotGroupSidebarOrder,
  type BotGroupLatestOrder,
  type BotGroupStoreDbMethods,
  type PendingGroupTurn
} from '../runtime/orchestration/db/bot-groups/bot-group-store-db'
import {
  appendBotGroupMessage,
  bindBotGroupWorker,
  ensureBotGroupMessageIndexes,
  findBotGroupMailLine,
  getBotGroupMessage,
  getBotGroupOperationMessage,
  getBotGroupPendingContext,
  getBotGroupRemoteAskMessage,
  getBotGroupWorkerOperation,
  listBotGroupMessages,
  listBotGroupRoomMessages,
  listBotGroupRootMessages,
  listPendingBotGroupTurns,
  markBotGroupOperationsDelivered,
  patchBotGroupMessageTurn,
  pruneBotGroupMessages,
  retargetBotGroupMessage,
  updateBotGroupMessage
} from '../runtime/orchestration/db/bot-groups/bot-group-messages-db'
import {
  deleteBotGroupReplyIntent,
  listBotGroupReplyIntents,
  storedBotGroupReplyOrder
} from '../runtime/orchestration/db/bot-groups/bot-group-reply-intents-db'

export type { BotGroupLatestOrder, PendingGroupTurn }

type BotGroupStoreBackendKeys =
  | 'ensureBotGroupTables' | 'listBotGroups' | 'listBotGroupListing'
  | 'setBotGroupSidebarOrder' | 'setBotGroupLatest'
  | 'storedBotGroupReplyOrder' | 'listBotGroupReplyIntents' | 'deleteBotGroupReplyIntent'
  | 'listLegacyBotGroups' | 'getBotGroup' | 'putBotGroup' | 'deleteBotGroup'
  | 'listBotGroupMessages' | 'listBotGroupRoomMessages' | 'listBotGroupRootMessages'
  | 'getBotGroupMessage' | 'getBotGroupRemoteAskMessage' | 'getBotGroupOperationMessage'
  | 'appendBotGroupMessage' | 'retargetBotGroupMessage' | 'bindBotGroupWorker'
  | 'getBotGroupWorkerOperation' | 'listPendingBotGroupTurns' | 'getBotGroupPendingContext'
  | 'markBotGroupOperationsDelivered' | 'runBotGroupTransaction' | 'updateBotGroupMessage'
  | 'findBotGroupMailLine'

type BotGroupStoreBackend = { [K in BotGroupStoreBackendKeys]: OmitThisParameter<BotGroupStoreDbMethods[K]> }

function isBotGroupStoreBackend(
  source: OrchestrationDb | Database | BotGroupStoreBackend
): source is BotGroupStoreBackend {
  return 'ensureBotGroupTables' in source && typeof source.ensureBotGroupTables === 'function'
}

function createRawDatabaseBackend(db: Database): BotGroupStoreBackend {
  const conn = { db }
  return {
    ensureBotGroupTables: () => ensureBotGroupTables.call(conn),
    listBotGroups: () => listBotGroups.call(conn),
    listBotGroupListing: () => listBotGroupListing.call(conn),
    setBotGroupSidebarOrder: (id, order) => setBotGroupSidebarOrder.call(conn, id, order),
    setBotGroupLatest: (id, latest, order) => setBotGroupLatest.call(conn, id, latest, order),
    storedBotGroupReplyOrder: () => storedBotGroupReplyOrder.call(conn),
    listBotGroupReplyIntents: (order) => listBotGroupReplyIntents.call(conn, order),
    deleteBotGroupReplyIntent: (order) => deleteBotGroupReplyIntent.call(conn, order),
    listLegacyBotGroups: () => listLegacyBotGroups.call(conn),
    getBotGroup: (id) => getBotGroup.call(conn, id),
    putBotGroup: (group) => putBotGroup.call(conn, group),
    deleteBotGroup: (groupId) => deleteBotGroup.call(conn, groupId),
    listBotGroupMessages: (g, l, b) => listBotGroupMessages.call(conn, g, l, b),
    listBotGroupRoomMessages: (g, t, l, b) => listBotGroupRoomMessages.call(conn, g, t, l, b),
    listBotGroupRootMessages: (g, t, r) => listBotGroupRootMessages.call(conn, g, t, r),
    getBotGroupMessage: (id) => getBotGroupMessage.call(conn, id),
    getBotGroupRemoteAskMessage: (reqId) => getBotGroupRemoteAskMessage.call(conn, reqId),
    getBotGroupOperationMessage: (opId) => getBotGroupOperationMessage.call(conn, opId),
    appendBotGroupMessage: (msg, ctx) => appendBotGroupMessage.call(conn, msg, ctx),
    retargetBotGroupMessage: (mid, opId) => retargetBotGroupMessage.call(conn, mid, opId),
    bindBotGroupWorker: (did, opId) => bindBotGroupWorker.call(conn, did, opId),
    getBotGroupWorkerOperation: (did) => getBotGroupWorkerOperation.call(conn, did),
    listPendingBotGroupTurns: () => listPendingBotGroupTurns.call(conn),
    getBotGroupPendingContext: (opId) => getBotGroupPendingContext.call(conn, opId),
    markBotGroupOperationsDelivered: (opIds) => markBotGroupOperationsDelivered.call(conn, opIds),
    runBotGroupTransaction: (work) => runBotGroupTransaction.call(conn, work),
    updateBotGroupMessage: (msg) => updateBotGroupMessage.call(conn, msg),
    findBotGroupMailLine: (sid, mid) => findBotGroupMailLine.call(conn, sid, mid)
  }
}

function extractRawDatabase(source: OrchestrationDb | Database | BotGroupStoreBackend): Database | null {
  if (source instanceof Database) { return source }
  return 'db' in source && source.db instanceof Database ? source.db : null
}

type SessionRoomEntry = { groupId: string; threadId: string | undefined; member: BotGroupMember }

export class BotGroupStore {
  readonly remoteAsksIndexed: boolean
  private readonly backend: BotGroupStoreBackend
  private readonly db: Database | null
  private lastReplyOrder: number | undefined
  private sessionIndexHydrated = false
  private readonly groupCache = new Map<string, BotGroup>()
  private readonly sessionToRoomIndex = new Map<string, SessionRoomEntry>()
  private readonly groupSessionKeys = new Map<string, Set<string>>()

  constructor(source: OrchestrationDb | Database | BotGroupStoreBackend) {
    this.db = extractRawDatabase(source)
    this.backend = isBotGroupStoreBackend(source) ? source : createRawDatabaseBackend(this.db!)
    this.remoteAsksIndexed = this.backend.ensureBotGroupTables()
    if (this.db) { ensureBotGroupMessageIndexes({ db: this.db }) }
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

  private ensureSessionIndex(): void {
    if (this.sessionIndexHydrated) { return }
    this.sessionIndexHydrated = true
    for (const group of this.backend.listBotGroups()) { this.indexGroupSessions(group) }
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
    if (this.sessionIndexHydrated) { this.indexGroupSessions(group) }
    return group
  }

  /** O(1) reverse lookup of the group room whose current member owns `sessionId`. */
  memberOf(sessionId: string): { group: BotGroup; member: BotGroupMember; threadId: string | undefined } | null {
    this.ensureSessionIndex()
    const hit = this.sessionToRoomIndex.get(sessionId)
    if (!hit) { return null }
    const cached = this.groupCache.get(hit.groupId)
    if (!cached) { return null }
    return { group: botGroupRoom(cached, hit.threadId), member: hit.member, threadId: hit.threadId }
  }

  room(groupId: string, threadId: string | undefined): BotGroup { return botGroupRoom(this.get(groupId), threadId) }
  put(group: BotGroup): void {
    this.backend.putBotGroup(group)
    if (this.sessionIndexHydrated) { this.indexGroupSessions(group) }
  }
  deleteGroup(groupId: string): void {
    this.backend.deleteBotGroup(groupId)
    this.removeGroupFromIndex(groupId)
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
  transaction(work: () => void): void { this.backend.runBotGroupTransaction(work) }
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
      let changed = false
      const turns = current.turns.map((turn) => {
        if (turn.operationId !== operationId) { return turn }
        const next = updater(turn, current)
        if (!next) { return turn }
        changed = true
        return next
      })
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
