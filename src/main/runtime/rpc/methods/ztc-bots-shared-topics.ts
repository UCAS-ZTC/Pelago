// Shared topic document RPC methods (`bots.shared.topic.read`, `bots.shared.topic.write`, `bots.shared.topic.delete`).
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import {
  ZtcSharedTopicDeleteParams,
  ZtcSharedTopicReadParams,
  ZtcSharedTopicWriteParams
} from '../../../../shared/ztc-bots/ztc-shared-bot-contract'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import {
  scrubAuditText,
  serializeScrubbedAuditSnapshot
} from '../../../bots/pelago-org/pelago-shared-hub-governance'
import { assertNoSecretsInStagedWrite } from '../../../bots/pelago-org/pelago-subordinate-fs-safe'
import { syncSharedBrainDerivedMemoryIndex } from '../../../bots/memory-index/shared-memory-derived-index'
import {
  deleteZtcSharedTopic,
  readZtcSharedTopic,
  serializedZtcTopicOp,
  writeZtcSharedTopicChecked
} from '../../../bots/ztc-shared/ztc-shared-bot-store'
import { defineMethod } from '../core'

export const ZTC_BOTS_SHARED_TOPIC_METHODS = [
  defineMethod({
    name: 'bots.shared.topic.read',
    permission: 'workspace',
    params: ZtcSharedTopicReadParams,
    handler: async (params) => {
      const content = await readZtcSharedTopic(params.name)
      return {
        name: params.name,
        content,
        signature: getDiskBaselineSignature(content ?? '')
      }
    }
  }),
  defineMethod({
    name: 'bots.shared.topic.write',
    permission: 'workspace',
    params: ZtcSharedTopicWriteParams,
    handler: async (params, context) => {
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'shared_memory.edit'
      })
      const reason = params.reason ? await scrubAuditText(params.reason) : null
      await assertNoSecretsInStagedWrite(params.content, `_shared/memory/${params.name}`)
      if (gate.verdict === 'propose') {
        const proposal = await context.runtime.pelagoOrg.createProposal({
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'shared_memory.edit',
          targetId: `_shared/memory/${params.name}`,
          summary: `Update shared topic memory/${params.name}`,
          reason,
          payloadJson: JSON.stringify({
            op: 'topic_write',
            name: params.name,
            content: params.content
          })
        })
        return { saved: params.name, pendingApproval: true, proposal }
      }
      const outcome = await serializedZtcTopicOp(params.name, async () => {
        const before = gate.actorKind === 'bot' ? await readZtcSharedTopic(params.name) : null
        const writeResult = await writeZtcSharedTopicChecked(
          params.name,
          params.content,
          params.expectedSignature
        )
        return { before, writeResult }
      })
      if (!outcome.writeResult.ok) {
        return outcome.writeResult
      }
      if (gate.actorKind === 'bot' && outcome.before !== params.content) {
        await context.runtime.pelagoOrg.recordAudit({
          actorKind: 'bot',
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'shared_memory.edit',
          targetId: `_shared/memory/${params.name}`,
          summary: `Updated shared topic memory/${params.name}`,
          reason,
          beforeJson: await serializeScrubbedAuditSnapshot({ name: params.name, content: outcome.before }),
          afterJson: await serializeScrubbedAuditSnapshot({ name: params.name, content: params.content })
        })
      }
      void syncSharedBrainDerivedMemoryIndex().catch(() => undefined)
      return { ok: true as const, saved: params.name, signature: outcome.writeResult.signature }
    }
  }),
  defineMethod({
    name: 'bots.shared.topic.delete',
    permission: 'workspace',
    params: ZtcSharedTopicDeleteParams,
    handler: async (params, context) => {
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'shared_memory.edit',
        removesSharedMemory: true
      })
      const reason = params.reason ? await scrubAuditText(params.reason) : null
      if (gate.verdict === 'propose') {
        const proposal = await context.runtime.pelagoOrg.createProposal({
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'shared_memory.edit',
          targetId: `_shared/memory/${params.name}`,
          summary: `Delete shared topic memory/${params.name}`,
          reason,
          payloadJson: JSON.stringify({ op: 'topic_delete', name: params.name })
        })
        return { deleted: false, pendingApproval: true, proposal }
      }
      const { prev, res } = await serializedZtcTopicOp(params.name, async () => {
        const before = gate.actorKind === 'bot' ? await readZtcSharedTopic(params.name) : null
        const deletedRes = await deleteZtcSharedTopic(params.name)
        return { prev: before, res: deletedRes }
      })
      if (gate.actorKind === 'bot' && res.deleted) {
        await context.runtime.pelagoOrg.recordAudit({
          actorKind: 'bot',
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'shared_memory.edit',
          targetId: `_shared/memory/${params.name}`,
          summary: `Deleted shared topic memory/${params.name}`,
          reason,
          beforeJson: await serializeScrubbedAuditSnapshot({ name: params.name, content: prev }),
          afterJson: await serializeScrubbedAuditSnapshot({ name: params.name, deleted: res.deleted })
        })
      }
      if (res.deleted) {
        void syncSharedBrainDerivedMemoryIndex().catch(() => undefined)
      }
      return res
    }
  })
] as const
