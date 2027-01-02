// RPC methods for ~/.orca/bots/_shared (global shared instructions, defaults, memory, and topics).
import { parseBotMemoryFacts } from '../../../../shared/bot-memory-lines'
import { runKeyedSerializedOperation } from '../../../../shared/concurrency/keyed-serialized-operations'
import {
  ZtcSharedGetParams,
  ZtcSharedMemoryConsolidateParams,
  ZtcSharedMemoryStatusParams,
  ZtcSharedSaveSoulParams
} from '../../../../shared/ztc-bots/ztc-shared-bot-contract'
import { ZtcSharedSaveDefaultsParams } from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { hashMemoryFactText } from '../../../bots/pelago-artifacts/pelago-artifacts-rows'
import {
  getCombatMemoryConsolidationStatus,
  runCombatMemoryConsolidation
} from '../../../bots/pelago-org/pelago-combat-memory-consolidator'
import { resolveHostDigestLocale } from '../../../bots/pelago-org/pelago-operating-digest-labels'
import {
  authorizePelagoGovernance,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import {
  buildSharedDefaultsStagedPayload,
  buildSharedSoulStagedPayload,
  serializeScrubbedAuditSnapshot
} from '../../../bots/pelago-org/pelago-shared-hub-governance'
import {
  assertNoSecretsInStagedWrite,
  formatStagedWriteQueuedMessage,
  sha256Utf8
} from '../../../bots/pelago-org/pelago-subordinate-fs-safe'
import {
  readZtcSharedSnapshot,
  writeZtcSharedSoul
} from '../../../bots/ztc-shared/ztc-shared-bot-store'
import {
  describeSkillAudiences,
  readTidySharedDefaults,
  saveSharedDefaultsPatch,
  shownSharedDefaults,
  tidySkillAudiences
} from '../../../bots/ztc-shared/ztc-company-skill-audience-saving'
import {
  defaultsPatchTouchesPrivilegePolicy,
  listZtcSharedSkills
} from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { defineMethod } from '../core'
import { assertHostDesktopOwner } from './bots-caller-gates'
import { ZTC_BOTS_SHARED_MEMORY_METHODS } from './ztc-bots-shared-memory'
import { ZTC_BOTS_SHARED_TOPIC_METHODS } from './ztc-bots-shared-topics'

const sharedDefaultsQueues = new Map<string, Promise<void>>()

export const ZTC_BOTS_SHARED_METHODS = [
  defineMethod({
    name: 'bots.shared.get',
    permission: 'workspace',
    params: ZtcSharedGetParams,
    handler: async (params, context) => {
      const [snapshot, defaults, sharedSkills, memoryProvenance] = await Promise.all([
        readZtcSharedSnapshot(undefined, undefined, params.locale),
        shownSharedDefaults(),
        listZtcSharedSkills(),
        context.runtime.pelagoArtifacts.listMemoryProvenance('shared').catch(() => [])
      ])
      // Somebody may have removed a skill by hand; what was said for it goes too.
      void runKeyedSerializedOperation(sharedDefaultsQueues, 'shared-defaults', tidySkillAudiences).catch(
        () => false
      )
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
        sharedSkills: sharedSkills.map(({ entry, name, description, folder }) => ({
          entry,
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
      return runKeyedSerializedOperation(sharedDefaultsQueues, 'shared-defaults', async () => {
        const before = await readTidySharedDefaults()
        const touchesPrivilegePolicy = defaultsPatchTouchesPrivilegePolicy(before, params.defaults)
        const resolved = resolveCallerBotFromRpc(context, params)
        const touchesMemorySchedulePolicy =
          params.defaults.combatMemoryAutoEnabled !== undefined ||
          params.defaults.combatMemoryDaytimeCatchup !== undefined
        if ((touchesPrivilegePolicy || touchesMemorySchedulePolicy) && !resolved.isAgent) {
          assertHostDesktopOwner(
            context,
            'Privilege, schedule, and memory policy defaults must be updated by the desktop owner.'
          )
        }
        const gate = await authorizePelagoGovernance(context, params, {
          action: 'shared_defaults.set',
          touchesPrivilegePolicy
        })
        const { skillAudiences, ...otherDefaults } = params.defaults
        const skillsSummary =
          skillAudiences?.length &&
          (await describeSkillAudiences(skillAudiences, {
            bots: context.runtime.bots.list(),
            departments: await context.runtime.pelagoOrg.listDepartments()
          }))
        const isOnlySkills = skillsSummary && Object.keys(otherDefaults).length === 0
        const staged = buildSharedDefaultsStagedPayload(before, params.defaults)
        if (gate.actorKind === 'bot') {
          await assertNoSecretsInStagedWrite(staged.diff.afterContent, '_shared/defaults.json')
        }
        if (gate.verdict === 'propose') {
          const proposal = await context.runtime.pelagoOrg.createProposal({
            actorBotId: gate.actorBot.id,
            actorBotName: gate.actorBot.name,
            authorizedByBotId: gate.authorizedByBotId,
            delegationId: gate.delegationId,
            action: 'shared_defaults.set',
            targetId: '_shared/defaults.json',
            summary: isOnlySkills
              ? skillsSummary
              : `Update shared global bot defaults (${staged.diff.diffSummary})`,
            reason: params.reason ?? null,
            payloadJson: JSON.stringify(staged.payload)
          })
          return {
            defaults: await shownSharedDefaults(before),
            pendingApproval: true,
            staged: true,
            proposal,
            diffSummary: staged.diff.diffSummary,
            baseSha256: staged.diff.baseSha256,
            message: formatStagedWriteQueuedMessage(proposal.proposalId)
          }
        }
        const next = await saveSharedDefaultsPatch(before, params.defaults)
        context.runtime.pelagoDesktopBriefing?.syncFromDefaults()
        context.runtime.notifyBotsChanged({ kinds: ['settings'] })
        if (typeof context.runtime.pelagoOrg?.recordAudit === 'function') {
          await context.runtime.pelagoOrg.recordAudit({
            actorKind: gate.actorKind,
            actorBotId: gate.actorBot?.id ?? null,
            actorBotName: gate.actorBot?.name ?? null,
            authorizedByBotId: gate.authorizedByBotId,
            delegationId: gate.delegationId,
            action: 'shared_defaults.set',
            targetId: '_shared/defaults.json',
            summary: isOnlySkills ? skillsSummary : 'Updated shared global bot defaults',
            reason: params.reason ?? null,
            beforeJson: await serializeScrubbedAuditSnapshot({ defaults: before }),
            afterJson: await serializeScrubbedAuditSnapshot({ defaults: next })
          })
        }
        return { defaults: await shownSharedDefaults(next) }
      })
    }
  }),
  defineMethod({
    name: 'bots.shared.saveSoul',
    permission: 'workspace',
    params: ZtcSharedSaveSoulParams,
    handler: async (params, context) => {
      const resolved = resolveCallerBotFromRpc(context, params)
      if (!resolved.isAgent) {
        assertHostDesktopOwner(
          context,
          'Shared global instructions (SOUL.md) must be updated by the desktop owner.'
        )
      }
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'shared_soul.set'
      })
      const before = await readZtcSharedSnapshot()
      if (gate.actorKind === 'bot') {
        await assertNoSecretsInStagedWrite(params.text, '_shared/SOUL.md')
      }
      if (gate.verdict === 'propose') {
        if (
          params.expectedSignature !== undefined &&
          params.expectedSignature !== before.soulSignature
        ) {
          return {
            ok: false as const,
            conflict: true as const,
            soul: before.soul,
            soulSignature: before.soulSignature
          }
        }
        const staged = buildSharedSoulStagedPayload(before.soul, params.text)
        const proposal = await context.runtime.pelagoOrg.createProposal({
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'shared_soul.set',
          targetId: '_shared/SOUL.md',
          summary: `Update shared global bot instructions (${staged.diff.diffSummary})`,
          reason: params.reason ?? null,
          payloadJson: JSON.stringify(staged.payload)
        })
        return {
          soul: before.soul,
          soulSignature: before.soulSignature,
          pendingApproval: true,
          staged: true,
          proposal,
          diffSummary: staged.diff.diffSummary,
          baseSha256: staged.diff.baseSha256,
          message: formatStagedWriteQueuedMessage(proposal.proposalId)
        }
      }
      const result = await writeZtcSharedSoul(params.text, params.expectedSignature)
      if (result.ok) {
        context.runtime.notifyBotsChanged({ kinds: ['settings'] })
      }
      if (result.ok && typeof context.runtime.pelagoOrg?.recordAudit === 'function') {
        await context.runtime.pelagoOrg.recordAudit({
          actorKind: gate.actorKind,
          actorBotId: gate.actorBot?.id ?? null,
          actorBotName: gate.actorBot?.name ?? null,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'shared_soul.set',
          targetId: '_shared/SOUL.md',
          summary: 'Updated shared global bot instructions (SOUL.md)',
          reason: params.reason ?? null,
          beforeJson: await serializeScrubbedAuditSnapshot({
            text: before.soul,
            baseSha256: sha256Utf8(before.soul)
          }),
          afterJson: await serializeScrubbedAuditSnapshot({
            text: params.text,
            afterSha256: sha256Utf8(params.text)
          })
        })
      }
      return result
    }
  }),
  ...ZTC_BOTS_SHARED_MEMORY_METHODS,
  defineMethod({
    name: 'bots.shared.memory.consolidate',
    permission: 'host-admin',
    params: ZtcSharedMemoryConsolidateParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(
        context,
        'Combat memory consolidation must be accessed by the desktop owner.'
      )
      const locale = params.locale ?? resolveHostDigestLocale(context.runtime)
      const lookbackMs =
        typeof params.lookbackHours === 'number' ? params.lookbackHours * 60 * 60 * 1000 : undefined
      return runCombatMemoryConsolidation(context.runtime, {
        mode: 'manual',
        ...(lookbackMs ? { lookbackMs } : {}),
        locale
      })
    }
  }),
  defineMethod({
    name: 'bots.shared.memory.status',
    permission: 'workspace',
    params: ZtcSharedMemoryStatusParams,
    handler: async (_params, context) => {
      assertHostDesktopOwner(
        context,
        'Combat memory consolidation status must be accessed by the desktop owner.'
      )
      return getCombatMemoryConsolidationStatus()
    }
  }),
  ...ZTC_BOTS_SHARED_TOPIC_METHODS
] as const
