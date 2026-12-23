import {
  BotGroupCreate,
  BotGroupRead,
  BotGroupSend,
  BotGroupUpdate,
  BotGroupStop,
  BotGroupDelete,
  BotGroupNewThread,
  BotGroupRenameThread,
  BotGroupReorder,
  BotGroupListFiles
} from '../../../../shared/bots/bot-group'
import { listBotGroupSharedFilesForGroup } from '../../../bots/bot-group-files'
import { runtimeBotGroups } from '../../../bots/bot-group-runtime'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { defineMethod, type RpcContext } from '../core'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'

/** Rooms are run by their human owner, on the desktop or a paired device (never agents, bots, or plugins). */
export function assertBotGroupOwner(
  context: Pick<RpcContext, 'caller' | 'plugin' | 'callerScope' | 'pairedDeviceId'>
): void {
  if (
    getContextBotCliAuth(context as RpcContext) !== null ||
    Boolean(context.plugin) ||
    isAgentRpcCaller(context.caller) ||
    (context.callerScope !== undefined && context.callerScope.kind !== 'owner')
  ) {
    throw new Error(
      'Use the group chat as its human owner. Bots use the explicit question or handoff action.'
    )
  }
  if (context.caller?.kind === 'desktop' || context.caller?.kind === 'paired-device') {
    return
  }
  throw new Error(
    'Use the group chat as its human owner. Bots use the explicit question or handoff action.'
  )
}

function isLocalDesktopOwner(context: RpcContext): boolean {
  return (
    context.caller?.kind === 'desktop' &&
    !context.plugin &&
    context.pairedDeviceId === undefined &&
    getContextBotCliAuth(context) === null &&
    (!context.callerScope || context.callerScope.kind === 'owner')
  )
}

/** Bots on other computers join or leave only from this computer's own window. */
function assertRemoteRosterCaller(
  context: Pick<RpcContext, 'caller' | 'runtime'>,
  remoteBots: readonly unknown[] | undefined
): void {
  if (remoteBots !== undefined && context.caller?.kind !== 'desktop') {
    throw new Error(
      `To add or remove bots from other computers, use ${context.runtime.readMachineName()}.`
    )
  }
}

export const BOT_GROUP_METHODS = [
  defineMethod({
    name: 'bots.groups.list',
    permission: 'workspace',
    params: null,
    handler: (_params, { runtime }) => ({
      groups: runtime.bots.enabled() ? runtimeBotGroups(runtime).store.listing() : []
    })
  }),
  defineMethod({
    name: 'bots.groups.create',
    permission: 'workspace',
    params: BotGroupCreate,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      assertRemoteRosterCaller(context, params.remoteBots)
      return { group: await runtimeBotGroups(context.runtime).create(params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.update',
    permission: 'workspace',
    params: BotGroupUpdate,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      assertRemoteRosterCaller(context, params.remoteBots)
      return { group: await runtimeBotGroups(context.runtime).update(params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.reorder',
    permission: 'workspace',
    params: BotGroupReorder,
    handler: (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = runtimeBotGroups(context.runtime)
      groups.store.get(params.groupId)
      groups.store.setSidebarOrder(params.groupId, params.sidebarOrder)
      groups.changed()
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'bots.groups.read',
    permission: 'workspace',
    params: BotGroupRead,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      return runtimeBotGroups(context.runtime).read(
        params.groupId,
        params.beforeSequence,
        params.threadId
      )
    }
  }),
  defineMethod({
    name: 'bots.groups.send',
    permission: 'workspace',
    params: BotGroupSend,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      return {
        message: await runtimeBotGroups(context.runtime).send(params, {
          local: context.caller?.kind === 'desktop'
        })
      }
    }
  }),
  defineMethod({
    name: 'bots.groups.stop',
    permission: 'workspace',
    params: BotGroupStop,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      return {
        results: await runtimeBotGroups(context.runtime).stop(
          params.groupId,
          params.botId,
          params.threadId
        )
      }
    }
  }),
  defineMethod({
    name: 'bots.groups.newThread',
    permission: 'workspace',
    params: BotGroupNewThread,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      return runtimeBotGroups(context.runtime).newThread(params.groupId)
    }
  }),
  defineMethod({
    name: 'bots.groups.renameThread',
    permission: 'workspace',
    params: BotGroupRenameThread,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      return { group: await runtimeBotGroups(context.runtime).renameThread(params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.listFiles',
    permission: 'workspace',
    params: BotGroupListFiles,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const room = runtimeBotGroups(context.runtime).store.room(params.groupId, params.threadId)
      return listBotGroupSharedFilesForGroup(context.runtime, room, {
        limit: params.limit,
        includeFullPath: isLocalDesktopOwner(context)
      })
    }
  }),
  defineMethod({
    name: 'bots.groups.delete',
    permission: 'workspace',
    params: BotGroupDelete,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      await runtimeBotGroups(context.runtime).delete(params.groupId)
      await context.runtime.pelagoOrg
        .onGroupDeleted(params.groupId)
        .catch((error: unknown) => console.warn('[pelago-org] onGroupDeleted failed', error))
      return { deleted: true }
    }
  })
]
