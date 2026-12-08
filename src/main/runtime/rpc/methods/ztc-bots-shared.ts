// RPC methods for ~/.orca/bots/_shared (global shared instructions, shared memory, and topics).
import {
  ZTC_SHARED_MEMORY_BOT_ID,
  ZtcSharedEmptyParams,
  ZtcSharedGetParams,
  ZtcSharedMemoryAddParams,
  ZtcSharedMemoryEditParams,
  ZtcSharedMemoryForgetParams,
  ZtcSharedMemorySearchParams,
  ZtcSharedMemoryUndoParams,
  ZtcSharedSaveSoulParams,
  ZtcSharedTopicReadParams,
  ZtcSharedTopicWriteParams
} from '../../../../shared/ztc-bots/ztc-shared-bot-contract'
import { ZtcSharedSaveDefaultsParams } from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { botOfCaller } from '../../../bots/bot-of-caller'
import {
  defaultsPatchTouchesPrivilegePolicy,
  listZtcSharedSkills,
  mergeZtcSharedDefaultsPatch,
  readZtcSharedDefaults,
  writeZtcSharedDefaults
} from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import {
  addZtcSharedMemoryFact,
  editZtcSharedMemoryFact,
  ensureZtcSharedBotFolder,
  readZtcSharedSnapshot,
  readZtcSharedTopic,
  searchZtcSharedMemory,
  writeZtcSharedSoul,
  writeZtcSharedTopic
} from '../../../bots/ztc-shared/ztc-shared-bot-store'
import { defineMethod, InvalidArgumentError } from '../core'
import {
  authorizePelagoGovernance,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'

const topicWriteChains = new Map<string, Promise<void>>()

async function serializedTopicWrite(name: string, content: string): Promise<void> {
  const prev = topicWriteChains.get(name) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(() => writeZtcSharedTopic(name, content))
  topicWriteChains.set(name, next)
  try {
    await next
  } finally {
    if (topicWriteChains.get(name) === next) {
      topicWriteChains.delete(name)
    }
  }
}

export const ZTC_BOTS_SHARED_METHODS = [
  defineMethod({
    name: 'bots.shared.get',
    permission: 'workspace',
    params: ZtcSharedGetParams,
    handler: async (params) => {
      const [snapshot, defaults, sharedSkills] = await Promise.all([
        readZtcSharedSnapshot(undefined, undefined, params.locale),
        readZtcSharedDefaults(),
        listZtcSharedSkills()
      ])
      return {
        ...snapshot,
        defaults,
        sharedSkills: sharedSkills.map(({ name, description, folder }) => ({
          name,
          description,
          folder
        }))
      }
    }
  }),
  defineMethod({
    name: 'bots.shared.saveDefaults',
    permission: 'workspace',
    params: ZtcSharedSaveDefaultsParams,
    handler: async (params, context) => {
      const before = await readZtcSharedDefaults()
      const touchesPrivilegePolicy = defaultsPatchTouchesPrivilegePolicy(before, params.defaults)
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'shared_defaults.set',
        touchesPrivilegePolicy
      })
      if (gate.verdict === 'propose') {
        const proposal = await context.runtime.pelagoOrg.createProposal({
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'shared_defaults.set',
          targetId: '_shared/defaults.json',
          summary: 'Update shared global bot defaults',
          reason: params.reason ?? null,
          payloadJson: JSON.stringify({ defaults: params.defaults })
        })
        return { defaults: before, pendingApproval: true, proposal }
      }
      const next = await writeZtcSharedDefaults(
        mergeZtcSharedDefaultsPatch(before, params.defaults)
      )
      if (gate.actorKind === 'bot') {
        await context.runtime.pelagoOrg.recordAudit({
          actorKind: 'bot',
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'shared_defaults.set',
          targetId: '_shared/defaults.json',
          summary: 'Updated shared global bot defaults',
          reason: params.reason ?? null,
          beforeJson: JSON.stringify({ defaults: before }),
          afterJson: JSON.stringify({ defaults: next })
        })
      }
      return { defaults: next }
    }
  }),
  defineMethod({
    name: 'bots.shared.saveSoul',
    permission: 'workspace',
    params: ZtcSharedSaveSoulParams,
    handler: async (params, context) => {
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'shared_soul.set'
      })
      const before = await readZtcSharedSnapshot()
      if (gate.verdict === 'propose') {
        const proposal = await context.runtime.pelagoOrg.createProposal({
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'shared_soul.set',
          targetId: '_shared/SOUL.md',
          summary: 'Update shared global bot instructions (SOUL.md)',
          reason: params.reason ?? null,
          payloadJson: JSON.stringify({ text: params.text })
        })
        return {
          soul: before.soul,
          soulSignature: before.soulSignature,
          pendingApproval: true,
          proposal
        }
      }
      const result = await writeZtcSharedSoul(params.text, params.expectedSignature)
      if (result.ok && gate.actorKind === 'bot') {
        await context.runtime.pelagoOrg.recordAudit({
          actorKind: 'bot',
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'shared_soul.set',
          targetId: '_shared/SOUL.md',
          summary: 'Updated shared global bot instructions (SOUL.md)',
          reason: params.reason ?? null,
          beforeJson: JSON.stringify({ text: before.soul }),
          afterJson: JSON.stringify({ text: params.text })
        })
      }
      return result
    }
  }),
  defineMethod({
    name: 'bots.shared.memory.add',
    permission: 'workspace',
    params: ZtcSharedMemoryAddParams,
    handler: async (params, context) => {
      context.runtime.bots.assertEnabled()
      const resolved = resolveCallerBotFromRpc(context, params)
      // Agent callers never get to forge another bot's attribution via untrusted `params.botId`.
      const callerBot = resolved.isAgent
        ? resolved.callerBot
        : params.botId
          ? (context.runtime.bots.list().find((entry) => entry.id === params.botId) ?? null)
          : botOfCaller(context.runtime, params.callerSessionId, context.pairedDeviceId)
      const isBot = callerBot !== null && (resolved.isAgent || Boolean(params.callerSessionId))
      return addZtcSharedMemoryFact(context.runtime.bots.memory, {
        text: params.text,
        sourceLabel: isBot ? callerBot.name : undefined,
        by:
          isBot && resolved.verifiedSessionId
            ? { kind: 'bot', sessionId: resolved.verifiedSessionId }
            : { kind: 'owner' }
      })
    }
  }),
  defineMethod({
    name: 'bots.shared.memory.edit',
    permission: 'workspace',
    params: ZtcSharedMemoryEditParams,
    handler: async (params, context) => {
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'shared_memory.edit'
      })
      if (gate.verdict === 'propose') {
        throw new InvalidArgumentError(
          'Approval mode is active; ask your owner to approve shared memory rewrites or use `orca bot shared-memory add`.'
        )
      }
      context.runtime.bots.assertEnabled()
      if (params.fact === undefined && params.text.trim() === '') {
        throw new InvalidArgumentError('Missing text')
      }
      return editZtcSharedMemoryFact(context.runtime.bots.memory, {
        fact: params.fact,
        text: params.text
      })
    }
  }),
  defineMethod({
    name: 'bots.shared.memory.forget',
    permission: 'workspace',
    params: ZtcSharedMemoryForgetParams,
    handler: async (params, context) => {
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'shared_memory.edit'
      })
      if (gate.verdict === 'propose') {
        throw new InvalidArgumentError(
          'Approval mode is active; ask your owner to forget shared memory facts.'
        )
      }
      context.runtime.bots.assertEnabled()
      const folder = await ensureZtcSharedBotFolder()
      const by =
        gate.actorKind === 'bot' && params.callerSessionId
          ? { kind: 'bot' as const, sessionId: params.callerSessionId }
          : { kind: 'owner' as const }
      return {
        forgot: await context.runtime.bots.memory.forget(
          ZTC_SHARED_MEMORY_BOT_ID,
          folder,
          params.fact,
          by
        )
      }
    }
  }),
  defineMethod({
    name: 'bots.shared.memory.history',
    permission: 'workspace',
    params: ZtcSharedEmptyParams,
    handler: async (_params, context) => {
      context.runtime.bots.assertEnabled()
      return { rows: await context.runtime.bots.memory.history(ZTC_SHARED_MEMORY_BOT_ID) }
    }
  }),
  defineMethod({
    name: 'bots.shared.memory.undo',
    permission: 'workspace',
    params: ZtcSharedMemoryUndoParams,
    handler: async (params, context) => {
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'shared_memory.undo'
      })
      if (gate.verdict === 'propose') {
        throw new InvalidArgumentError(
          'Approval mode is active; ask your owner to undo shared memory edits.'
        )
      }
      context.runtime.bots.assertEnabled()
      const folder = await ensureZtcSharedBotFolder()
      return {
        undone: await context.runtime.bots.memory.undo(ZTC_SHARED_MEMORY_BOT_ID, folder, params.id)
      }
    }
  }),
  defineMethod({
    name: 'bots.shared.memory.search',
    permission: 'workspace',
    params: ZtcSharedMemorySearchParams,
    handler: async (params) => ({ matches: await searchZtcSharedMemory(params.query) })
  }),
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
      const gate = await authorizePelagoGovernance(context, params, { action: 'shared_soul.set' })
      if (gate.verdict === 'propose') {
        throw new InvalidArgumentError(
          'Approval mode is active; ask your owner to update shared topic documents.'
        )
      }
      await serializedTopicWrite(params.name, params.content)
      return { saved: params.name }
    }
  })
] as const
