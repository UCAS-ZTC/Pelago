// RPC methods for hierarchical subordinate inspect, staged private memory/skill writes, and governance matrix.
import { buildPelagoGovernanceMatrix } from '../../../../shared/ztc-bots/pelago-governance-matrix'
import {
  PelagoGovernanceMatrixParams,
  PelagoSubordinateInspectParams,
  PelagoSubordinateMemoryWriteParams,
  PelagoSubordinateSkillWriteParams
} from '../../../../shared/ztc-bots/pelago-subordinate-rw-contract'
import { botTurnFor } from '../../../bots/bot-turn-for'
import {
  authorizePelagoGovernance,
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import {
  assertCanReadSubordinate,
  inspectSubordinateBot
} from '../../../bots/pelago-org/pelago-subordinate-read'
import {
  executeSubordinateMemoryWrite,
  executeSubordinateSkillWrite
} from '../../../bots/pelago-org/pelago-subordinate-staged-write'
import { readZtcSharedDefaults } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertNonBrowserNonPluginCaller } from './rpc-caller-identity-gates'

export const PELAGO_ORG_SUBORDINATE_METHODS = [
  defineMethod({
    name: 'bots.org.subordinate.inspect',
    permission: 'workspace',
    params: PelagoSubordinateInspectParams,
    handler: async (params, context) => {
      assertNonBrowserNonPluginCaller(
        context,
        'Subordinate inspection requires a verified desktop, CLI, or bot caller.'
      )
      const bots = context.runtime.bots.list()
      const targetBot = bots.find((entry) => entry.id === params.botId)
      if (!targetBot) {
        throw new InvalidArgumentError(`Bot not found: ${params.botId}`)
      }
      const resolved = resolveCallerBotFromRpc(context, params)
      const isOwnerCaller = !resolved.isAgent || isLocalHumanCliCaller(context, params, resolved)
      if (!isOwnerCaller) {
        if (!resolved.callerBot || resolved.callerBot.paused || !resolved.verifiedSessionId) {
          throw new InvalidArgumentError(
            'Access denied: subordinate inspection requires an active authenticated manager session.'
          )
        }
        if (
          context.runtime.lookAround?.botOfLook?.(resolved.verifiedSessionId) ||
          context.runtime.lookAround?.botOfTidyUp?.(resolved.verifiedSessionId)
        ) {
          throw new InvalidArgumentError(
            'Subordinate inspection is unavailable during background look-around or tidy-up runs.'
          )
        }
        const turnFor = await botTurnFor(context.runtime, resolved.verifiedSessionId, {
          verifiedSessionId: resolved.verifiedSessionId
        })
        if (turnFor !== 'owner') {
          throw new InvalidArgumentError(
            'Access denied: subordinate inspection requires verified owner turn provenance (blocked for external triggers).'
          )
        }
      }
      const [departments, defaults] = await Promise.all([
        context.runtime.pelagoOrg.listDepartments(),
        readZtcSharedDefaults()
      ])
      assertCanReadSubordinate({
        isOwnerCaller,
        callerBot: resolved.callerBot,
        targetBot,
        bots,
        departments,
        policy: defaults.governancePolicy
      })
      return inspectSubordinateBot({
        targetBot,
        bots,
        departments,
        includeMemory: params.includeMemory,
        includeSkills: params.includeSkills,
        skillName: params.skillName,
        topicName: params.topicName
      })
    }
  }),

  defineMethod({
    name: 'bots.org.subordinate.memoryWrite',
    permission: 'workspace',
    params: PelagoSubordinateMemoryWriteParams,
    handler: async (params, context) => {
      const targetBot = context.runtime.bots.list().find((entry) => entry.id === params.botId)
      if (!targetBot) {
        throw new InvalidArgumentError(`Bot not found: ${params.botId}`)
      }
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'bot.private_memory.write',
        targetBotId: targetBot.id
      })
      return executeSubordinateMemoryWrite({
        runtime: context.runtime,
        gate,
        targetBot,
        text: params.text,
        append: params.append,
        topic: params.topic,
        expectedBaseSha256: params.expectedBaseSha256,
        reason: params.reason,
        dryRun: params.dryRun
      })
    }
  }),

  defineMethod({
    name: 'bots.org.subordinate.skillWrite',
    permission: 'workspace',
    params: PelagoSubordinateSkillWriteParams,
    handler: async (params, context) => {
      const targetBot = context.runtime.bots.list().find((entry) => entry.id === params.botId)
      if (!targetBot) {
        throw new InvalidArgumentError(`Bot not found: ${params.botId}`)
      }
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'bot.private_skill.write',
        targetBotId: targetBot.id
      })
      return executeSubordinateSkillWrite({
        runtime: context.runtime,
        gate,
        targetBot,
        skill: params.skill,
        text: params.text,
        expectedBaseSha256: params.expectedBaseSha256,
        reason: params.reason,
        dryRun: params.dryRun
      })
    }
  }),

  defineMethod({
    name: 'bots.org.governance.matrix',
    permission: 'workspace',
    params: PelagoGovernanceMatrixParams,
    handler: async (params, context) => {
      assertNonBrowserNonPluginCaller(
        context,
        'Governance matrix inspection requires a verified desktop, CLI, or bot caller.'
      )
      const bots = context.runtime.bots.list()
      const resolved = resolveCallerBotFromRpc(context, params)
      const isOwnerCaller = !resolved.isAgent || isLocalHumanCliCaller(context, params, resolved)
      const [departments, defaults] = await Promise.all([
        context.runtime.pelagoOrg.listDepartments(),
        readZtcSharedDefaults()
      ])
      if (params.botId) {
        const targetBot = bots.find((entry) => entry.id === params.botId)
        if (!targetBot) {
          throw new InvalidArgumentError(`Bot not found: ${params.botId}`)
        }
        if (!isOwnerCaller && resolved.callerBot?.id !== targetBot.id) {
          assertCanReadSubordinate({
            isOwnerCaller: false,
            callerBot: resolved.callerBot,
            targetBot,
            bots,
            departments,
            policy: defaults.governancePolicy
          })
        }
        return buildPelagoGovernanceMatrix(targetBot, defaults.governancePolicy, departments)
      }
      if (!isOwnerCaller && !resolved.callerBot) {
        throw new InvalidArgumentError(
          'Unable to resolve authenticated employee for governance matrix.'
        )
      }
      return buildPelagoGovernanceMatrix(
        isOwnerCaller ? null : resolved.callerBot,
        defaults.governancePolicy,
        departments
      )
    }
  })
] as const
