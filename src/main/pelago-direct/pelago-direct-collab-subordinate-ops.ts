// Runtime collaboration ops for Pelago Direct subordinate_inspect, subordinate_write, and governance_matrix.
import type { Bot } from '../../shared/bot-types'
import { buildPelagoGovernanceMatrix } from '../../shared/ztc-bots/pelago-governance-matrix'
import { resolveDynamicOrgBotTarget } from '../../shared/ztc-bots/pelago-org-tree'
import type { PelagoStagedArtifactDiff } from '../../shared/ztc-bots/pelago-subordinate-rw-contract'
import { botHomeFolder } from '../bots/bot-home'
import { evaluatePelagoGovernanceAccess } from '../bots/pelago-org/pelago-governance-gate'
import {
  isLookAroundOrTidyUpSession,
  resolveGovernanceTurnContext
} from '../bots/pelago-org/pelago-governance-turn-context'
import {
  assertCanReadSubordinate,
  inspectSubordinateBot,
  readBotHomeRegularFileSafe,
  resolveEffectiveBotDescription
} from '../bots/pelago-org/pelago-subordinate-read'
import {
  assertNoSecretsInStagedWrite,
  buildStagedWriteArtifactDiff,
  executeSubordinateMemoryWrite,
  executeSubordinateSkillWrite,
  formatStagedWriteQueuedMessage,
  verifyStagedArtifactCas,
  writeBotHomeRegularFileSafe
} from '../bots/pelago-org/pelago-subordinate-staged-write'
import { readZtcSharedDefaults } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

function resolveTargetBot(
  runtime: OrcaRuntimeService,
  selector: string,
  callerBotId: string,
  departments: Awaited<ReturnType<OrcaRuntimeService['pelagoOrg']['listDepartments']>>
): Bot {
  const bots = runtime.bots.list()
  const found = resolveDynamicOrgBotTarget(bots, selector, callerBotId, departments)
  if (!found) {
    throw new Error(`Subordinate bot not found: ${selector}`)
  }
  return found
}

export async function inspectCollabSubordinate(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  input: {
    bot: string
    includeMemory?: boolean
    includeSkills?: boolean
    skillName?: string
    topicName?: string
  }
): Promise<Record<string, unknown>> {
  const [departments, defaults] = await Promise.all([
    runtime.pelagoOrg.listDepartments(),
    readZtcSharedDefaults()
  ])
  const targetBot = resolveTargetBot(runtime, input.bot, callerBot.id, departments)
  const bots = runtime.bots.list()
  assertCanReadSubordinate({
    isOwnerCaller: false,
    callerBot,
    targetBot,
    bots,
    departments,
    policy: defaults.governancePolicy
  })
  return inspectSubordinateBot({
    targetBot,
    bots,
    departments,
    includeMemory: input.includeMemory,
    includeSkills: input.includeSkills,
    skillName: input.skillName,
    topicName: input.topicName
  })
}

export async function writeCollabSubordinate(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: {
    bot: string
    target: 'soul' | 'description' | 'private_memory' | 'private_skill'
    mode?: 'replace' | 'append'
    content: string
    topic?: string
    skill?: string
    reason?: string
    dryRun?: boolean
    expectedBaseSha256?: string
  }
): Promise<Record<string, unknown>> {
  if (isLookAroundOrTidyUpSession(runtime, sessionId)) {
    throw new Error('Look-around sessions are read-only and cannot change company settings.')
  }
  const [departments, defaults, rawDelegation] = await Promise.all([
    runtime.pelagoOrg.listDepartments(),
    readZtcSharedDefaults(),
    runtime.pelagoOrg.findActiveDelegationForSession(sessionId)
  ])
  const targetBot = resolveTargetBot(runtime, input.bot, callerBot.id, departments)
  const activeDelegation =
    rawDelegation && rawDelegation.assigneeBotId === callerBot.id ? rawDelegation : null
  const action =
    input.target === 'private_memory'
      ? 'bot.private_memory.write'
      : input.target === 'private_skill'
        ? 'bot.private_skill.write'
        : 'bot.configure'
  const gate = evaluatePelagoGovernanceAccess({
    isOwnerCaller: false,
    callerBot,
    turnActsForOwner: true,
    ...resolveGovernanceTurnContext(runtime, sessionId, activeDelegation),
    bots: runtime.bots.list(),
    departments,
    policy: defaults.governancePolicy,
    activeDelegation,
    request: {
      action,
      targetBotId: targetBot.id,
      ...(input.target === 'soul' ? { touchesSoul: true } : {}),
      ...(input.target === 'description' ? { touchesDescription: true } : {})
    }
  })
  if (gate.verdict === 'deny') {
    throw new Error(gate.message)
  }

  if (input.target === 'private_memory') {
    return executeSubordinateMemoryWrite({
      runtime,
      gate,
      targetBot,
      ...(input.mode === 'append' ? { append: input.content } : { text: input.content }),
      topic: input.topic,
      expectedBaseSha256: input.expectedBaseSha256,
      reason: input.reason,
      dryRun: input.dryRun
    })
  }
  if (input.target === 'private_skill') {
    if (!input.skill?.trim()) {
      throw new Error('Argument "skill" is required when target is "private_skill".')
    }
    return executeSubordinateSkillWrite({
      runtime,
      gate,
      targetBot,
      skill: input.skill,
      text: input.content,
      expectedBaseSha256: input.expectedBaseSha256,
      reason: input.reason,
      dryRun: input.dryRun
    })
  }

  const isSoul = input.target === 'soul'
  const home = botHomeFolder(targetBot)
  const liveSoul = await readBotHomeRegularFileSafe(home, ['SOUL.md'])
  const beforeContent = isSoul
    ? liveSoul.text
    : resolveEffectiveBotDescription(targetBot, liveSoul.text)
  const afterContent = isSoul
    ? input.mode === 'append'
      ? `${beforeContent.trimEnd()}\n\n${input.content.trim()}\n`
      : input.content
    : input.content.trim()
  const targetLabel = isSoul ? 'SOUL.md' : 'description'
  if (input.expectedBaseSha256) {
    verifyStagedArtifactCas(beforeContent, input.expectedBaseSha256, targetLabel)
  }
  if (afterContent) {
    await assertNoSecretsInStagedWrite(afterContent, targetLabel)
  }
  const diff: PelagoStagedArtifactDiff = buildStagedWriteArtifactDiff({
    artifactKind: isSoul ? 'soul' : 'description',
    targetLabel,
    beforeContent,
    afterContent,
    existedBefore: isSoul ? liveSoul.exists : beforeContent.length > 0
  })

  if (input.dryRun) {
    return {
      dryRun: true,
      predictedEffect: gate.verdict === 'propose' ? 'staged_approval' : 'direct',
      targetBotId: targetBot.id,
      targetBotName: targetBot.name,
      ...diff
    }
  }

  if (gate.verdict === 'allow') {
    const nextDesc = afterContent || null
    await (isSoul
      ? writeBotHomeRegularFileSafe(home, ['SOUL.md'], afterContent)
      : runtime.bots.update(targetBot.id, { description: nextDesc }))
    const snapBot = (soulText: string | null, description: string | null) =>
      JSON.stringify({
        agent: targetBot.agent,
        launch: targetBot.launch ?? null,
        launchByAgent: targetBot.launchByAgent ?? null,
        modelFabric: targetBot.modelFabric ?? null,
        soulText,
        description,
        paused: targetBot.paused ?? false,
        inheritSharedSoul: targetBot.inheritSharedSoul ?? true,
        inheritSharedMemory: targetBot.inheritSharedMemory ?? true,
        inheritSharedSkills: targetBot.inheritSharedSkills ?? true
      })
    const baseSoul = liveSoul.exists ? liveSoul.text : null
    const baseDesc = targetBot.description ?? null
    await runtime.pelagoOrg.recordAudit({
      actorKind: gate.actorKind,
      actorBotId: gate.actorBot?.id ?? null,
      actorBotName: gate.actorBot?.name ?? null,
      authorizedByBotId: gate.authorizedByBotId,
      delegationId: gate.delegationId,
      action: 'bot.configure',
      targetId: targetBot.id,
      summary: `Configured ${targetBot.name} (${targetLabel})`,
      reason: input.reason ?? null,
      beforeJson: snapBot(baseSoul, baseDesc),
      afterJson: snapBot(isSoul ? afterContent : baseSoul, isSoul ? baseDesc : nextDesc)
    })
    return {
      applied: true,
      targetBotId: targetBot.id,
      targetBotName: targetBot.name,
      targetLabel,
      sha256: diff.afterSha256,
      diffSummary: diff.diffSummary
    }
  }

  const proposal = await runtime.pelagoOrg.createProposal({
    actorBotId: gate.actorBot!.id,
    actorBotName: gate.actorBot!.name,
    authorizedByBotId: gate.authorizedByBotId,
    delegationId: gate.delegationId,
    action: 'bot.configure',
    targetId: targetBot.id,
    summary: `Configure ${targetBot.name} (${targetLabel})`,
    reason: input.reason ?? null,
    payloadJson: JSON.stringify({
      kind: 'subordinate_staged_write',
      targetBotId: targetBot.id,
      targetBotName: targetBot.name,
      ...diff,
      stagedArtifacts: [diff],
      botId: targetBot.id,
      ...(isSoul ? { soulText: afterContent } : { description: afterContent || null })
    })
  })
  return {
    pendingApproval: true,
    staged: true,
    proposal,
    diffSummary: diff.diffSummary,
    baseSha256: diff.baseSha256,
    message: formatStagedWriteQueuedMessage(proposal.proposalId)
  }
}

export async function getCollabGovernanceMatrix(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  input: { bot?: string }
): Promise<Record<string, unknown>> {
  const [departments, defaults] = await Promise.all([
    runtime.pelagoOrg.listDepartments(),
    readZtcSharedDefaults()
  ])
  let targetBot = callerBot
  if (input.bot?.trim()) {
    const found = resolveTargetBot(runtime, input.bot, callerBot.id, departments)
    if (found.id !== callerBot.id) {
      assertCanReadSubordinate({
        isOwnerCaller: false,
        callerBot,
        targetBot: found,
        bots: runtime.bots.list(),
        departments,
        policy: defaults.governancePolicy
      })
    }
    targetBot = found
  }
  return buildPelagoGovernanceMatrix(targetBot, defaults.governancePolicy, departments)
}
