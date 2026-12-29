// RPC handler for `bots.org.configureBot` (subordinate SOUL.md, description, shared inheritance, pause, dry-run).
import { PelagoConfigureBotParams } from '../../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoStagedArtifactDiff } from '../../../../shared/ztc-bots/pelago-subordinate-rw-contract'
import { ztcBotSharedSkillsEnabled } from '../../../../shared/ztc-bots/ztc-shared-bot-contract'
import { botHomeFolder } from '../../../bots/bot-home'
import { linkBotOwnSkills } from '../../../bots/bot-own-skills'
import { releaseHeldBotMail } from '../../../bots/bot-paused-mail'
import { syncBotActiveSessionsAfterModelUpdate } from '../../../bots/pelago-bot-provider-switch'
import { assertBotConfiguredModelAllowed } from '../../../bots/pelago-org/pelago-department-policy-guard'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { describeBotModelChange } from '../../../bots/pelago-org/pelago-bot-model-change'
import {
  readBotHomeRegularFileSafe,
  resolveEffectiveBotDescription
} from '../../../bots/pelago-org/pelago-subordinate-read'
import {
  assertNoSecretsInStagedWrite,
  buildStagedWriteArtifactDiff,
  formatStagedWriteQueuedMessage,
  verifyStagedArtifactCas,
  writeBotHomeRegularFileSafe
} from '../../../bots/pelago-org/pelago-subordinate-staged-write'
import { syncZtcSharedSkillsForBot } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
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
    const touchesDescription = params.description !== undefined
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
      touchesDescription,
      touchesPaused,
      touchesSharedInheritance
    })

    const home = botHomeFolder(target)
    const soulFile = await readBotHomeRegularFileSafe(home, ['SOUL.md'])
    const prevSoul = soulFile.text
    const nextSoul =
      params.soulText !== undefined
        ? params.soulText
        : params.appendSoul !== undefined
          ? `${prevSoul.trimEnd()}\n\n${params.appendSoul.trim()}\n`
          : undefined
    const prevDescription = resolveEffectiveBotDescription(target, prevSoul)
    const nextDescription =
      params.description === null
        ? null
        : params.description !== undefined
          ? params.description.trim()
          : undefined

    if (params.expectedBaseSha256) {
      if (nextSoul !== undefined) {
        verifyStagedArtifactCas(prevSoul, params.expectedBaseSha256, 'SOUL.md')
      } else if (touchesDescription) {
        verifyStagedArtifactCas(prevDescription, params.expectedBaseSha256, 'description')
      }
    }
    if (nextSoul !== undefined) {
      await assertNoSecretsInStagedWrite(nextSoul, 'SOUL.md')
    }
    if (typeof nextDescription === 'string' && nextDescription) {
      await assertNoSecretsInStagedWrite(nextDescription, 'description')
    }

    const stagedArtifacts: PelagoStagedArtifactDiff[] = []
    if (nextSoul !== undefined) {
      stagedArtifacts.push(
        buildStagedWriteArtifactDiff({
          artifactKind: 'soul',
          targetLabel: 'SOUL.md',
          beforeContent: prevSoul,
          afterContent: nextSoul,
          existedBefore: soulFile.exists
        })
      )
    }
    if (touchesDescription) {
      stagedArtifacts.push(
        buildStagedWriteArtifactDiff({
          artifactKind: 'description',
          targetLabel: 'description',
          beforeContent: prevDescription,
          afterContent: nextDescription ?? '',
          existedBefore: prevDescription.length > 0
        })
      )
    }
    const primaryDiff = stagedArtifacts[0]

    const changeParts: string[] = []
    const modelChange = touchesDefaultModel
      ? await describeBotModelChange(target, {
          agent: params.agent,
          launch: params.launch,
          modelFabric: null
        })
      : null
    if (modelChange) {
      const keepsFull =
        params.agent !== undefined &&
        params.agent !== target.agent &&
        target.permissionMode === 'full-access'
          ? ' [keeps full-access]'
          : ''
      changeParts.push(`default model: ${modelChange.summary}${keepsFull}`)
    }
    if (nextSoul !== undefined) {
      changeParts.push('SOUL.md')
    }
    if (touchesDescription) {
      changeParts.push('description')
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

    if (params.dryRun) {
      return {
        dryRun: true,
        predictedEffect:
          gate.verdict === 'propose'
            ? stagedArtifacts.length > 0
              ? 'staged_approval'
              : 'approval'
            : 'direct',
        targetBotId: target.id,
        targetBotName: target.name,
        changes: changeParts,
        ...(modelChange ? { modelChange } : {}),
        ...(primaryDiff ? { ...primaryDiff } : {}),
        ...(stagedArtifacts.length > 0 ? { stagedArtifacts } : {})
      }
    }

    if (gate.verdict === 'propose') {
      const stagedMeta = primaryDiff
        ? {
            kind: 'subordinate_staged_write' as const,
            targetBotId: target.id,
            targetBotName: target.name,
            ...primaryDiff,
            stagedArtifacts
          }
        : {}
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
          ...stagedMeta,
          botId: target.id,
          ...(modelChange ? { modelChange } : {}),
          ...(params.agent !== undefined ? { agent: params.agent } : {}),
          ...(params.launch !== undefined ? { launch: params.launch } : {}),
          ...(nextSoul !== undefined ? { soulText: nextSoul } : {}),
          ...(nextDescription !== undefined ? { description: nextDescription } : {}),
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
      return {
        pendingApproval: true,
        staged: stagedArtifacts.length > 0,
        proposal,
        ...(modelChange ? { modelChange } : {}),
        ...(primaryDiff
          ? {
              diffSummary: primaryDiff.diffSummary,
              baseSha256: primaryDiff.baseSha256,
              message: formatStagedWriteQueuedMessage(proposal.proposalId)
            }
          : {})
      }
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
    const clearingModelFabric = touchesDefaultModel && Boolean(target.modelFabric)
    const updates = {
      ...(params.agent !== undefined ? { agent: params.agent } : {}),
      ...(params.launch !== undefined ? { launch: params.launch } : {}),
      ...(clearingModelFabric ? { modelFabric: null } : {}),
      ...(nextDescription !== undefined ? { description: nextDescription } : {}),
      ...(params.paused !== undefined ? { paused: params.paused } : {}),
      ...(params.inheritSharedSoul !== undefined ? { inheritSharedSoul: params.inheritSharedSoul } : {}),
      ...(params.inheritSharedMemory !== undefined ? { inheritSharedMemory: params.inheritSharedMemory } : {}),
      ...(params.inheritSharedSkills !== undefined ? { inheritSharedSkills: params.inheritSharedSkills } : {})
    }
    const bot =
      Object.keys(updates).length > 0
        ? await context.runtime.bots.update(target.id, updates)
        : target
    if (params.agent !== undefined && params.agent !== target.agent) {
      void linkBotOwnSkills(botHomeFolder(bot)).catch(() => {})
    }
    if ((params.agent !== undefined && params.agent !== target.agent) || params.inheritSharedSkills !== undefined) {
      await syncZtcSharedSkillsForBot(botHomeFolder(bot), ztcBotSharedSkillsEnabled(bot)).catch(() => {})
    }
    let modelSyncWarning
    if (touchesDefaultModel) {
      const sync = await syncBotActiveSessionsAfterModelUpdate(context.runtime, bot, {
        routingSource: gate.actorKind === 'owner' ? 'user' : 'policy',
        routingReason: params.reason,
        preservePermissionMode: gate.actorKind === 'owner',
        syncGroups: true,
        ...(clearingModelFabric ? { outgoingModelFabricActive: true, forceRestart: true } : {})
      })
      modelSyncWarning = sync?.warning
    }
    if (nextSoul !== undefined) {
      await writeBotHomeRegularFileSafe(home, ['SOUL.md'], nextSoul)
    }
    if (params.paused === true) {
      await dropUnreadBotRequests(context.runtime, target.id, 'paused')
      await context.runtime.pelagoOrg.onBotUnavailable(target.id, `Subordinate ${target.name} was paused.`)
      context.runtime.pelagoPipelines.onBotUnavailable(target.id, `Subordinate ${target.name} was paused.`)
      void import('../../../bots/bot-group-runtime')
        .then(({ settleBotGroupPausedBot }) => settleBotGroupPausedBot(context.runtime, target.id))
        .catch(() => undefined)
    } else if (params.paused === false && !bot.paused) {
      releaseHeldBotMail(context.runtime, bot)
    }

    const snap = (b: typeof target, soul: string | null) =>
      JSON.stringify({
        agent: b.agent,
        launch: b.launch ?? null,
        launchByAgent: b.launchByAgent ?? null,
        modelFabric: b.modelFabric ?? null,
        soulText: soul,
        description: b.description ?? null,
        paused: b.paused ?? false,
        inheritSharedSoul: b.inheritSharedSoul ?? true,
        inheritSharedMemory: b.inheritSharedMemory ?? true,
        inheritSharedSkills: b.inheritSharedSkills ?? true
      })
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
      beforeJson: snap(target, soulFile.exists ? prevSoul : null),
      afterJson: snap(bot, nextSoul ?? (soulFile.exists ? prevSoul : null))
    })
    return { bot, ...(modelChange ? { modelChange } : {}), ...(modelSyncWarning ? { modelSyncWarning } : {}), soulUpdated: nextSoul !== undefined, descriptionUpdated: touchesDescription }
  }
})
