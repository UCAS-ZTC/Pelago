// Shared topic document RPC methods (`bots.shared.topic.read`, `bots.shared.topic.write`, `bots.shared.topic.delete`).
import {
  ZtcSharedTopicDeleteParams,
  ZtcSharedTopicReadParams,
  ZtcSharedTopicWriteParams
} from '../../../../shared/ztc-bots/ztc-shared-bot-contract'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import {
  deleteZtcSharedTopic,
  readZtcSharedTopic,
  serializedZtcTopicOp,
  writeZtcSharedTopic
} from '../../../bots/ztc-shared/ztc-shared-bot-store'
import { defineMethod } from '../core'

export const ZTC_BOTS_SHARED_TOPIC_METHODS = [
  defineMethod({
    name: 'bots.shared.topic.read',
    permission: 'workspace',
    params: ZtcSharedTopicReadParams,
    handler: async (params) => ({
      name: params.name,
      content: await readZtcSharedTopic(params.name)
    })
  }),
  defineMethod({
    name: 'bots.shared.topic.write',
    permission: 'workspace',
    params: ZtcSharedTopicWriteParams,
    handler: async (params, context) => {
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'shared_memory.edit'
      })
      if (gate.verdict === 'propose') {
        const proposal = await context.runtime.pelagoOrg.createProposal({
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'shared_memory.edit',
          targetId: `_shared/memory/${params.name}`,
          summary: `Update shared topic memory/${params.name}`,
          reason: params.reason ?? null,
          payloadJson: JSON.stringify({
            op: 'topic_write',
            name: params.name,
            content: params.content
          })
        })
        return { saved: params.name, pendingApproval: true, proposal }
      }
      const prev = await serializedZtcTopicOp(params.name, async () => {
        const before = gate.actorKind === 'bot' ? await readZtcSharedTopic(params.name) : null
        await writeZtcSharedTopic(params.name, params.content)
        return before
      })
      if (gate.actorKind === 'bot') {
        await context.runtime.pelagoOrg.recordAudit({
          actorKind: 'bot',
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'shared_memory.edit',
          targetId: `_shared/memory/${params.name}`,
          summary: `Updated shared topic memory/${params.name}`,
          reason: params.reason ?? null,
          beforeJson: JSON.stringify({ name: params.name, content: prev }),
          afterJson: JSON.stringify({ name: params.name, content: params.content })
        })
      }
      return { saved: params.name }
    }
  }),
  defineMethod({
    name: 'bots.shared.topic.delete',
    permission: 'workspace',
    params: ZtcSharedTopicDeleteParams,
    handler: async (params, context) => {
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'shared_memory.edit'
      })
      if (gate.verdict === 'propose') {
        const proposal = await context.runtime.pelagoOrg.createProposal({
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'shared_memory.edit',
          targetId: `_shared/memory/${params.name}`,
          summary: `Delete shared topic memory/${params.name}`,
          reason: params.reason ?? null,
          payloadJson: JSON.stringify({ op: 'topic_delete', name: params.name })
        })
        return { deleted: false, pendingApproval: true, proposal }
      }
      const { prev, res } = await serializedZtcTopicOp(params.name, async () => {
        const before = gate.actorKind === 'bot' ? await readZtcSharedTopic(params.name) : null
        const deletedRes = await deleteZtcSharedTopic(params.name)
        return { prev: before, res: deletedRes }
      })
      if (gate.actorKind === 'bot') {
        await context.runtime.pelagoOrg.recordAudit({
          actorKind: 'bot',
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'shared_memory.edit',
          targetId: `_shared/memory/${params.name}`,
          summary: `Deleted shared topic memory/${params.name}`,
          reason: params.reason ?? null,
          beforeJson: JSON.stringify({ name: params.name, content: prev }),
          afterJson: JSON.stringify({ name: params.name, deleted: res.deleted })
        })
      }
      return res
    }
  })
] as const
