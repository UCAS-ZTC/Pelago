// Staged hierarchical write -> founder approval -> atomic CAS activation & rollback for subordinates.
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoStagedWritePayload } from '../../../shared/ztc-bots/pelago-subordinate-rw-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { botHomeFolder } from '../bot-home'
import { linkBotOwnSkills, unlinkBotOwnSkillLinks } from '../bot-own-skills'
import type { PelagoGovernanceDecision } from './pelago-governance-types'
import { scrubAuditText, serializeScrubbedAuditSnapshot } from './pelago-shared-hub-governance'
import {
  assertNoSecretsInStagedWrite,
  buildStagedWriteArtifactDiff,
  formatStagedWriteQueuedMessage,
  readBotHomeRegularFileSafe,
  removeBotHomeRegularFileSafe,
  removeEmptyBotHomeDirSafe,
  sha256Utf8,
  validateSubordinateSlug,
  verifyStagedArtifactCas,
  writeBotHomeRegularFileSafe
} from './pelago-subordinate-fs-safe'

export {
  assertNoSecretsInStagedWrite,
  buildStagedWriteArtifactDiff,
  formatStagedWriteQueuedMessage,
  verifyStagedArtifactCas,
  writeBotHomeRegularFileSafe
}

type AuthorizedGate = Exclude<PelagoGovernanceDecision, { verdict: 'deny' }>

async function stageOrApplySingleFileWrite(input: {
  runtime: OrcaRuntimeService
  gate: AuthorizedGate
  targetBot: Bot
  action: 'bot.private_memory.write' | 'bot.private_skill.write'
  artifactKind: 'private_memory' | 'private_skill'
  relSegments: readonly string[]
  targetLabel: string
  afterContent: string
  beforeContent: string
  existedBefore: boolean
  topicName?: string
  skillName?: string
  expectedBaseSha256?: string
  reason?: string
  dryRun?: boolean
  botsRoot?: string
  onActivated?: () => Promise<void>
}): Promise<Record<string, unknown>> {
  const { runtime, gate, targetBot } = input
  if (input.expectedBaseSha256) {
    verifyStagedArtifactCas(input.beforeContent, input.expectedBaseSha256, input.targetLabel)
  }
  await assertNoSecretsInStagedWrite(input.afterContent, input.targetLabel)
  const diff = buildStagedWriteArtifactDiff({
    artifactKind: input.artifactKind,
    targetLabel: input.targetLabel,
    beforeContent: input.beforeContent,
    afterContent: input.afterContent,
    topicName: input.topicName,
    skillName: input.skillName,
    existedBefore: input.existedBefore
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

  if (gate.verdict === 'propose') {
    const stagedPayload: PelagoStagedWritePayload = {
      kind: 'subordinate_staged_write',
      targetBotId: targetBot.id,
      targetBotName: targetBot.name,
      ...diff,
      // The old text may hold a secret; the new one was checked above and is written as it stands.
      beforeContent: await scrubAuditText(diff.beforeContent),
      ...(diff.diffPreview ? { diffPreview: await scrubAuditText(diff.diffPreview) } : {})
    }
    const proposal = await runtime.pelagoOrg.createProposal({
      actorBotId: gate.actorBot.id,
      actorBotName: gate.actorBot.name,
      authorizedByBotId: gate.authorizedByBotId,
      delegationId: gate.delegationId,
      action: input.action,
      targetId: targetBot.id,
      summary: `Write ${targetBot.name} ${input.targetLabel} (${diff.diffSummary})`,
      reason: input.reason ?? null,
      payloadJson: JSON.stringify(stagedPayload)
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

  const home = botHomeFolder(targetBot, input.botsRoot)
  await writeBotHomeRegularFileSafe(home, input.relSegments, input.afterContent)
  await input.onActivated?.()
  const meta = {
    artifactKind: input.artifactKind,
    targetLabel: input.targetLabel,
    ...(input.topicName ? { topicName: input.topicName } : {}),
    ...(input.skillName ? { skillName: input.skillName } : {})
  }
  await runtime.pelagoOrg.recordAudit({
    actorKind: gate.actorKind,
    actorBotId: gate.actorBot?.id ?? null,
    actorBotName: gate.actorBot?.name ?? null,
    authorizedByBotId: gate.authorizedByBotId,
    delegationId: gate.delegationId,
    action: input.action,
    targetId: targetBot.id,
    summary: `Updated ${targetBot.name} ${input.targetLabel}`,
    reason: input.reason ?? null,
    beforeJson: await serializeScrubbedAuditSnapshot({
      ...meta,
      beforeContent: input.beforeContent,
      existedBefore: input.existedBefore,
      baseSha256: diff.baseSha256
    }),
    afterJson: JSON.stringify({
      ...meta,
      afterContent: input.afterContent,
      afterSha256: diff.afterSha256
    })
  })
  return {
    applied: true,
    targetBotId: targetBot.id,
    targetBotName: targetBot.name,
    targetLabel: input.targetLabel,
    sha256: diff.afterSha256,
    diffSummary: diff.diffSummary
  }
}

export async function executeSubordinateMemoryWrite(input: {
  runtime: OrcaRuntimeService
  gate: AuthorizedGate
  targetBot: Bot
  text?: string
  append?: string
  topic?: string
  expectedBaseSha256?: string
  reason?: string
  dryRun?: boolean
  botsRoot?: string
}): Promise<Record<string, unknown>> {
  if (input.text === undefined && input.append === undefined) {
    throw new InvalidArgumentError('Provide either text or append content for private memory write.')
  }
  const topicSlug = input.topic ? validateSubordinateSlug(input.topic, 'topic') : undefined
  const relSegments = topicSlug ? ['memory', `${topicSlug}.md`] : ['MEMORY.md']
  const targetLabel = topicSlug ? `memory/${topicSlug}.md` : 'MEMORY.md'
  const current = await readBotHomeRegularFileSafe(botHomeFolder(input.targetBot, input.botsRoot), relSegments)
  const afterContent =
    input.text !== undefined
      ? input.text
      : current.text.trimEnd()
        ? `${current.text.trimEnd()}\n\n${input.append!.trim()}\n`
        : `${input.append!.trim()}\n`
  return stageOrApplySingleFileWrite({
    ...input,
    action: 'bot.private_memory.write',
    artifactKind: 'private_memory',
    relSegments,
    targetLabel,
    beforeContent: current.text,
    afterContent,
    existedBefore: current.exists,
    topicName: topicSlug
  })
}

export async function executeSubordinateSkillWrite(input: {
  runtime: OrcaRuntimeService
  gate: AuthorizedGate
  targetBot: Bot
  skill: string
  text: string
  expectedBaseSha256?: string
  reason?: string
  dryRun?: boolean
  botsRoot?: string
}): Promise<Record<string, unknown>> {
  const skillSlug = validateSubordinateSlug(input.skill, 'skill')
  const relSegments = ['skills', skillSlug, 'SKILL.md']
  const home = botHomeFolder(input.targetBot, input.botsRoot)
  const current = await readBotHomeRegularFileSafe(home, relSegments)
  return stageOrApplySingleFileWrite({
    ...input,
    action: 'bot.private_skill.write',
    artifactKind: 'private_skill',
    relSegments,
    targetLabel: `skills/${skillSlug}/SKILL.md`,
    beforeContent: current.text,
    afterContent: input.text,
    existedBefore: current.exists,
    skillName: skillSlug,
    onActivated: async () => {
      await linkBotOwnSkills(home).catch(() => {})
    }
  })
}

function resolveArtifactTarget(
  action: 'bot.private_memory.write' | 'bot.private_skill.write',
  record: Record<string, unknown>
): { isSkill: boolean; slug?: string; relSegments: string[]; targetLabel: string } {
  const isSkill = action === 'bot.private_skill.write'
  const slug = isSkill
    ? validateSubordinateSlug(String(record.skillName ?? ''), 'skill')
    : typeof record.topicName === 'string' && record.topicName.trim()
      ? validateSubordinateSlug(record.topicName, 'topic')
      : undefined
  const relSegments = isSkill ? ['skills', slug!, 'SKILL.md'] : slug ? ['memory', `${slug}.md`] : ['MEMORY.md']
  const targetLabel = isSkill ? `skills/${slug!}/SKILL.md` : slug ? `memory/${slug}.md` : 'MEMORY.md'
  return { isSkill, slug, relSegments, targetLabel }
}

/** Atomically activates an approved staged private memory or private skill proposal with CAS verification. */
export async function applyApprovedSubordinateStagedWriteProposal(
  runtime: OrcaRuntimeService,
  proposal: PelagoGovernanceProposalRecord,
  payload: Record<string, unknown>,
  botsRoot?: string
): Promise<{ beforeJson: string; afterJson: string; auditTargetId: string }> {
  const botId = String(payload.targetBotId ?? proposal.targetId)
  const targetBot = runtime.bots.list().find((entry) => entry.id === botId)
  if (!targetBot) {
    throw new InvalidArgumentError(`Target subordinate bot no longer exists: ${botId}`)
  }
  const afterContent = typeof payload.afterContent === 'string' ? payload.afterContent : null
  const baseSha256 = typeof payload.baseSha256 === 'string' ? payload.baseSha256 : null
  if (afterContent === null || !baseSha256) {
    throw new InvalidArgumentError('Invalid staged write proposal payload: missing afterContent or baseSha256.')
  }
  const action =
    proposal.action === 'bot.private_skill.write' ? 'bot.private_skill.write' : 'bot.private_memory.write'
  const { isSkill, slug, relSegments, targetLabel } = resolveArtifactTarget(action, payload)
  const home = botHomeFolder(targetBot, botsRoot)
  const live = await readBotHomeRegularFileSafe(home, relSegments)
  verifyStagedArtifactCas(live.text, baseSha256, targetLabel)
  await assertNoSecretsInStagedWrite(afterContent, targetLabel)
  await writeBotHomeRegularFileSafe(home, relSegments, afterContent)
  if (isSkill) {
    await linkBotOwnSkills(home).catch(() => {})
  }
  const meta = {
    artifactKind: isSkill ? 'private_skill' : 'private_memory',
    targetLabel,
    ...(isSkill ? { skillName: slug } : slug ? { topicName: slug } : {})
  }
  return {
    auditTargetId: targetBot.id,
    beforeJson: await serializeScrubbedAuditSnapshot({
      ...meta,
      beforeContent: live.text,
      existedBefore: live.exists,
      baseSha256: live.sha256
    }),
    afterJson: JSON.stringify({ ...meta, afterContent, afterSha256: sha256Utf8(afterContent) })
  }
}

/** 1-click rollback for approved/direct `bot.private_memory.write` and `bot.private_skill.write` audits. */
export async function rollbackSubordinateStagedWriteAudit(
  runtime: OrcaRuntimeService,
  audit: PelagoGovernanceAuditRecord,
  before: Record<string, unknown>,
  botsRoot?: string
): Promise<void> {
  const targetBot = runtime.bots.list().find((entry) => entry.id === audit.targetId)
  if (!targetBot) {
    throw new InvalidArgumentError(`Target bot no longer exists: ${audit.targetId}`)
  }
  const action =
    audit.action === 'bot.private_skill.write' ? 'bot.private_skill.write' : 'bot.private_memory.write'
  const { isSkill, slug, relSegments } = resolveArtifactTarget(action, before)
  const home = botHomeFolder(targetBot, botsRoot)
  if (before.existedBefore === false) {
    await removeBotHomeRegularFileSafe(home, relSegments)
    if (isSkill && slug) {
      await removeEmptyBotHomeDirSafe(home, ['skills', slug])
      await unlinkBotOwnSkillLinks(home, slug).catch(() => {})
    }
    return
  }
  if (typeof before.beforeContent !== 'string') {
    throw new InvalidArgumentError('Cannot roll back subordinate write: missing beforeContent snapshot.')
  }
  await writeBotHomeRegularFileSafe(home, relSegments, before.beforeContent)
}
