// RPC handler for `bots.org.configureBot` (subordinate SOUL.md, shared inheritance, pause control).
import { join } from 'node:path'
import { PelagoConfigureBotParams } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { botHomeFolder, localBotHomeFilesystem } from '../../../bots/bot-home'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { defineMethod, InvalidArgumentError } from '../core'
import { dropUnreadBotRequests } from './orchestration/messaging/bot-request-outcome'

export const PELAGO_CONFIGURE_BOT_METHOD = defineMethod({
  name: 'bots.org.configureBot',
  permission: 'workspace',
  params: PelagoConfigureBotParams,
  handler: async (params, context) => {
    const target = context.runtime.bots.list().find((entry) => entry.id === params.botId)
    if (!target) {
      throw new InvalidArgumentError(`Bot not found: ${params.botId}`)
    }
    const gate = await authorizePelagoGovernance(context, params, {
      action: 'bot.configure',
      targetBotId: target.id
    })

    const soulPath = join(botHomeFolder(target), 'SOUL.md')
    const prevSoul = (await localBotHomeFilesystem.readText(soulPath)) ?? ''
    const nextSoul =
      params.soulText !== undefined
        ? params.soulText
        : params.appendSoul !== undefined
          ? `${prevSoul.trimEnd()}\n\n${params.appendSoul.trim()}\n`
          : undefined

    if (gate.verdict === 'propose') {
      const proposal = await context.runtime.pelagoOrg.createProposal({
        actorBotId: gate.actorBot.id,
        actorBotName: gate.actorBot.name,
        authorizedByBotId: gate.authorizedByBotId,
        delegationId: gate.delegationId,
        action: 'bot.configure',
        targetId: target.id,
        summary: `Configure subordinate ${target.name}`,
        reason: params.reason ?? null,
        payloadJson: JSON.stringify({
          botId: target.id,
          ...(nextSoul !== undefined ? { soulText: nextSoul } : {}),
          ...(params.paused !== undefined ? { paused: params.paused } : {}),
          ...(params.inheritSharedSoul !== undefined
            ? { inheritSharedSoul: params.inheritSharedSoul }
            : {}),
          ...(params.inheritSharedMemory !== undefined
            ? { inheritSharedMemory: params.inheritSharedMemory }
            : {}),
          ...(params.inheritSharedSkills !== undefined
            ? { inheritSharedSkills: params.inheritSharedSkills }
            : {})
        })
      })
      return { pendingApproval: true, proposal }
    }

    const updates = {
      ...(params.paused !== undefined ? { paused: params.paused } : {}),
      ...(params.inheritSharedSoul !== undefined
        ? { inheritSharedSoul: params.inheritSharedSoul }
        : {}),
      ...(params.inheritSharedMemory !== undefined
        ? { inheritSharedMemory: params.inheritSharedMemory }
        : {}),
      ...(params.inheritSharedSkills !== undefined
        ? { inheritSharedSkills: params.inheritSharedSkills }
        : {})
    }
    const bot =
      Object.keys(updates).length > 0
        ? await context.runtime.bots.update(target.id, updates)
        : target
    if (nextSoul !== undefined) {
      await localBotHomeFilesystem.writeText(soulPath, nextSoul)
    }
    if (params.paused === true) {
      await dropUnreadBotRequests(context.runtime, target.id, 'paused')
      await context.runtime.pelagoOrg.onBotUnavailable(
        target.id,
        `Subordinate ${target.name} was paused.`
      )
    }

    await context.runtime.pelagoOrg.recordAudit({
      actorKind: gate.actorKind,
      actorBotId: gate.actorBot?.id ?? null,
      actorBotName: gate.actorBot?.name ?? null,
      authorizedByBotId: gate.authorizedByBotId,
      delegationId: gate.delegationId,
      action: 'bot.configure',
      targetId: target.id,
      summary: `Configured ${target.name}${nextSoul !== undefined ? ' (updated SOUL.md)' : ''}`,
      reason: params.reason ?? null,
      beforeJson: JSON.stringify({
        soulText: prevSoul,
        paused: target.paused ?? false,
        inheritSharedSoul: target.inheritSharedSoul,
        inheritSharedMemory: target.inheritSharedMemory,
        inheritSharedSkills: target.inheritSharedSkills
      }),
      afterJson: JSON.stringify({
        soulText: nextSoul ?? prevSoul,
        paused: bot.paused ?? false,
        inheritSharedSoul: bot.inheritSharedSoul,
        inheritSharedMemory: bot.inheritSharedMemory,
        inheritSharedSkills: bot.inheritSharedSkills
      })
    })
    return { bot, soulUpdated: nextSoul !== undefined }
  }
})
