// Raw SQLite backend adapter and defensive caller-cloning helpers for BotGroupStore.
import type { BotGroup } from '../../shared/bots/bot-group'
import Database from '../sqlite/sync-database'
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
  type BotGroupStoreDbMethods
} from '../runtime/orchestration/db/bot-groups/bot-group-store-db'
import {
  appendBotGroupMessage,
  bindBotGroupWorker,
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
  retargetBotGroupMessage,
  updateBotGroupMessage
} from '../runtime/orchestration/db/bot-groups/bot-group-messages-db'
import {
  deleteBotGroupReplyIntent,
  listBotGroupReplyIntents,
  storedBotGroupReplyOrder
} from '../runtime/orchestration/db/bot-groups/bot-group-reply-intents-db'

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

export type BotGroupStoreBackend = {
  [K in BotGroupStoreBackendKeys]: OmitThisParameter<BotGroupStoreDbMethods[K]>
}

export function isBotGroupStoreBackend(
  source: OrchestrationDb | Database | BotGroupStoreBackend
): source is BotGroupStoreBackend {
  return 'ensureBotGroupTables' in source && typeof source.ensureBotGroupTables === 'function'
}

export function createRawDatabaseBackend(db: Database): BotGroupStoreBackend {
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

export function extractRawDatabase(
  source: OrchestrationDb | Database | BotGroupStoreBackend
): Database | null {
  if (source instanceof Database) {
    return source
  }
  return 'db' in source && source.db instanceof Database ? source.db : null
}

export function cloneGroupForCaller(group: BotGroup): BotGroup {
  return {
    ...group,
    replyMode: { ...group.replyMode },
    members: group.members.map((member) => ({ ...member })),
    ...(group.formerSessionIds ? { formerSessionIds: [...group.formerSessionIds] } : {}),
    ...(group.remoteMembers ? { remoteMembers: group.remoteMembers.map((m) => ({ ...m })) } : {}),
    ...(group.threads
      ? {
          threads: group.threads.map((thread) => ({
            ...thread,
            members: thread.members.map((member) => ({ ...member })),
            ...(thread.formerSessionIds ? { formerSessionIds: [...thread.formerSessionIds] } : {})
          }))
        }
      : {})
  }
}
