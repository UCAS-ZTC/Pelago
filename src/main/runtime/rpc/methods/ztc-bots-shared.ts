// RPC methods for ~/.orca/bots/_shared (global shared instructions, defaults, memory, and topics).
import { parseBotMemoryFacts } from '../../../../shared/bot-memory-lines'
import {
  ZtcSharedGetParams,
  ZtcSharedSaveSoulParams
} from '../../../../shared/ztc-bots/ztc-shared-bot-contract'
import { ZtcSharedSaveDefaultsParams } from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { hashMemoryFactText } from '../../../bots/pelago-artifacts/pelago-artifacts-rows'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import {
  readZtcSharedSnapshot,
  writeZtcSharedSoul
} from '../../../bots/ztc-shared/ztc-shared-bot-store'
import {
  defaultsPatchTouchesPrivilegePolicy,
  listZtcSharedSkills,
  mergeZtcSharedDefaultsPatch,
  readZtcSharedDefaults,
  writeZtcSharedDefaults
} from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { defineMethod } from '../core'
import { ZTC_BOTS_SHARED_MEMORY_METHODS } from './ztc-bots-shared-memory'
import { ZTC_BOTS_SHARED_TOPIC_METHODS } from './ztc-bots-shared-topics'

export const ZTC_BOTS_SHARED_METHODS = [
  defineMethod({
    name: 'bots.shared.get',
    permission: 'workspace',
    params: ZtcSharedGetParams,
    handler: async (params, context) => {
      const [snapshot, defaults, sharedSkills, memoryProvenance] = await Promise.all([
        readZtcSharedSnapshot(undefined, undefined, params.locale),
        readZtcSharedDefaults(),
        listZtcSharedSkills(),
        context.runtime.pelagoArtifacts.listMemoryProvenance('shared').catch(() => [])
      ])
      const provByHash = new Map<string, (typeof memoryProvenance)[number]>()
      for (const row of memoryProvenance) {
        provByHash.set(row.factHash, row)
      }
      const memoryProvenanceByFact: Record<string, (typeof memoryProvenance)[number]> = {}
      for (const fact of parseBotMemoryFacts(snapshot.memory)) {
        const hit = provByHash.get(hashMemoryFactText(fact.text))
        if (hit) {
          memoryProvenanceByFact[fact.text] = hit
        }
      }
      return {
        ...snapshot,
        defaults,
        memoryProvenance,
        memoryProvenanceByFact,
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
      context.runtime.notifyBotsChanged({ kinds: ['settings'] })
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
      if (result.ok) {
        context.runtime.notifyBotsChanged({ kinds: ['settings'] })
      }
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
  ...ZTC_BOTS_SHARED_MEMORY_METHODS,
  ...ZTC_BOTS_SHARED_TOPIC_METHODS
] as const
