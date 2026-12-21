// RPC handler for `bots.org.configureBot` (subordinate SOUL.md, shared inheritance, pause control).
import { join } from 'node:path'
import { PelagoConfigureBotParams } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { botHomeFolder, localBotHomeFilesystem } from '../../../bots/bot-home'
import { linkBotOwnSkills } from '../../../bots/bot-own-skills'
import { releaseHeldBotMail } from '../../../bots/bot-paused-mail'
import { syncBotActiveSessionsAfterModelUpdate } from '../../../bots/pelago-bot-provider-switch'
import { syncZtcSharedSkillsForBot } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { ztcBotSharedSkillsEnabled } from '../../../../shared/ztc-bots/ztc-shared-bot-contract'
import { assertBotConfiguredModelAllowed } from '../../../bots/pelago-org/pelago-department-policy-guard'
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
    const touchesDefaultModel =
      (params.agent !== undefined && params.agent !== target.agent) || params.launch !== undefined
    const touchesSoul = params.soulText !== undefined || params.appendSoul !== undefined
    const touchesPaused = params.paused !== undefined
    const touchesSharedInheritance =
      params.inheritSharedSoul !== undefined ||
      params.inheritSharedMemory !== undefined ||
      params.inheritSharedSkills !== undefined
    const gate = await authorizePelagoGovernance(context, params, {
      action: 'bot.configure',
      targetBotId: target.id,
      touchesDefaultModel,
      touchesSoul,
      touchesPaused,
      touchesSharedInheritance
    })

    const soulPath = join(botHomeFolder(target), 'SOUL.md')
    const prevSoul = (await localBotHomeFilesystem.readText(soulPath)) ?? ''
    const nextSoul =
      params.soulText !== undefined
        ? params.soulText
        : params.appendSoul !== undefined
          ? `${prevSoul.trimEnd()}\n\n${params.appendSoul.trim()}\n`
          : undefined

    const changeParts: string[] = []
    if (touchesDefaultModel) {
      const nextAgent = params.agent ?? target.agent
      const keepsFull =
        params.agent !== undefined &&
        params.agent !== target.agent &&
        target.permissionMode === 'full-access'
          ? ' [keeps full-access]'
          : ''
      changeParts.push(
        `default model -> ${nextAgent}${params.launch?.model ? `/${params.launch.model}` : ''}${keepsFull}`
      )
    }
    if (nextSoul !== undefined) {
      changeParts.push('SOUL.md')
    }
    if (params.paused !== undefined) {
      changeParts.push(params.paused ? 'pause' : 'resume')
    }
    if (params.inheritSharedSoul !== undefined) {
      changeParts.push(`inheritSharedSoul=${String(params.inheritSharedSoul)}`)
    }
    if (params.inheritSharedMemory !== undefined) {
      changeParts.push(`inheritSharedMemory=${String(params.inheritSharedMemory)}`)
    }
    if (params.inheritSharedSkills !== undefined) {
      changeParts.push(`inheritSharedSkills=${String(params.inheritSharedSkills)}`)
    }
    const summarySuffix = changeParts.length > 0 ? ` (${changeParts.join(', ')})` : ''

    if (gate.verdict === 'propose') {
      const proposal = await context.runtime.pelagoOrg.createProposal({
        actorBotId: gate.actorBot.id,
        actorBotName: gate.actorBot.name,
        authorizedByBotId: gate.authorizedByBotId,
        delegationId: gate.delegationId,
        action: 'bot.configure',
        targetId: target.id,
        summary: `Configure ${target.name}${summarySuffix}`,
        reason: params.reason ?? null,
        payloadJson: JSON.stringify({
          botId: target.id,
          ...(params.agent !== undefined ? { agent: params.agent } : {}),
          ...(params.launch !== undefined ? { launch: params.launch } : {}),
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

    if (gate.actorKind === 'bot' && touchesDefaultModel) {
      const nextAgent = params.agent ?? target.agent
      const nextModel =
        params.launch === null
          ? undefined
          : (params.launch?.model ??
            (nextAgent === target.agent
              ? target.launch?.model
              : target.launchByAgent?.[nextAgent]?.model))
      await assertBotConfiguredModelAllowed(context.runtime, target, nextAgent, nextModel)
    }
    const updates = {
      ...(params.agent !== undefined ? { agent: params.agent } : {}),
      ...(params.launch !== undefined ? { launch: params.launch } : {}),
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
    if (params.agent !== undefined && params.agent !== target.agent) {
      void linkBotOwnSkills(botHomeFolder(bot)).catch(() => {})
    }
    if (
      (params.agent !== undefined && params.agent !== target.agent) ||
      params.inheritSharedSkills !== undefined
    ) {
      await syncZtcSharedSkillsForBot(botHomeFolder(bot), ztcBotSharedSkillsEnabled(bot)).catch(
        () => {}
      )
    }
    if (touchesDefaultModel) {
      await syncBotActiveSessionsAfterModelUpdate(context.runtime, bot, {
        routingSource: gate.actorKind === 'owner' ? 'user' : 'policy',
        routingReason: params.reason,
        preservePermissionMode: gate.actorKind === 'owner',
        syncGroups: true
      }).catch(() => undefined)
    }
    if (nextSoul !== undefined) {
      await localBotHomeFilesystem.writeText(soulPath, nextSoul)
    }
    if (params.paused === true) {
      await dropUnreadBotRequests(context.runtime, target.id, 'paused')
      await context.runtime.pelagoOrg.onBotUnavailable(
        target.id,
        `Subordinate ${target.name} was paused.`
      )
      context.runtime.pelagoPipelines.onBotUnavailable(
        target.id,
        `Subordinate ${target.name} was paused.`
      )
      void import('../../../bots/bot-group-runtime')
        .then(({ settleBotGroupPausedBot }) => settleBotGroupPausedBot(context.runtime, target.id))
        .catch(() => undefined)
    } else if (params.paused === false && !bot.paused) {
      releaseHeldBotMail(context.runtime, bot)
    }

    await context.runtime.pelagoOrg.recordAudit({
      actorKind: gate.actorKind,
      actorBotId: gate.actorBot?.id ?? null,
      actorBotName: gate.actorBot?.name ?? null,
      authorizedByBotId: gate.authorizedByBotId,
      delegationId: gate.delegationId,
      action: 'bot.configure',
      targetId: target.id,
      summary: `Configured ${target.name}${summarySuffix}`,
      reason: params.reason ?? null,
      beforeJson: JSON.stringify({
        agent: target.agent,
        launch: target.launch ?? null,
        launchByAgent: target.launchByAgent ?? null,
        modelFabric: target.modelFabric ?? null,
        soulText: prevSoul,
        paused: target.paused ?? false,
        inheritSharedSoul: target.inheritSharedSoul ?? true,
        inheritSharedMemory: target.inheritSharedMemory ?? true,
        inheritSharedSkills: target.inheritSharedSkills ?? true
      }),
      afterJson: JSON.stringify({
        agent: bot.agent,
        launch: bot.launch ?? null,
        launchByAgent: bot.launchByAgent ?? null,
        modelFabric: bot.modelFabric ?? null,
        soulText: nextSoul ?? prevSoul,
        paused: bot.paused ?? false,
        inheritSharedSoul: bot.inheritSharedSoul ?? true,
        inheritSharedMemory: bot.inheritSharedMemory ?? true,
        inheritSharedSkills: bot.inheritSharedSkills ?? true
      })
    })
    return { bot, soulUpdated: nextSoul !== undefined }
  }
})
