// Approved proposal execution helpers for `bot.org.assign` and `bot.configure`.
import { BotLaunchSchema } from '../../../shared/bots/bot-launch'
import { BOT_AGENTS, type BotAgent } from '../../../shared/bots/bot-record-schemas'
import { isManagedModelFabricAgent } from '../../../shared/model-fabric/model-fabric-harness-capabilities'
import { ModelFabricSelectionSchema } from '../../../shared/model-fabric/model-fabric-schemas'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoBotOrg } from '../../../shared/ztc-bots/pelago-org-schema'
import { findChiefBot, normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { validateBotOrgAssignment } from '../../../shared/ztc-bots/pelago-org-tree-validation'
import { ztcBotSharedSkillsEnabled } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { dropUnreadBotRequests } from '../../runtime/rpc/methods/orchestration/messaging/bot-request-outcome'
import { botHomeFolder } from '../bot-home'
import { linkBotOwnSkills } from '../bot-own-skills'
import { releaseHeldBotMail } from '../bot-paused-mail'
import { syncBotActiveSessionsAfterModelUpdate } from '../pelago-bot-provider-switch'
import { syncZtcSharedSkillsForBot } from '../ztc-shared/ztc-shared-defaults-and-skills'
import { syncAffectedPelagoDepartmentChannels } from './pelago-department-channel-sync'
import { buildBotOrgRecord } from './pelago-department-mutations'
import {
  readBotHomeRegularFileSafe,
  resolveEffectiveBotDescription
} from './pelago-subordinate-read'
import {
  assertNoSecretsInStagedWrite,
  verifyStagedArtifactCas,
  writeBotHomeRegularFileSafe
} from './pelago-subordinate-staged-write'
import { serializeScrubbedAuditSnapshot } from './pelago-shared-hub-governance'
import { invalidatePelagoDirectMcpForBot } from '../../pelago-direct/pelago-direct-mcp-registry'

export type BotGovernanceApplyResult = {
  beforeJson: string | null
  afterJson: string | null
  auditTargetId: string
}

export async function applyApprovedBotOrgAssignProposal(
  runtime: OrcaRuntimeService,
  proposal: PelagoGovernanceProposalRecord,
  payload: Record<string, unknown>
): Promise<BotGovernanceApplyResult> {
  const botId = String(payload.botId ?? proposal.targetId)
  const bots = runtime.bots.list()
  const prev = bots.find((entry) => entry.id === botId)
  if (!prev) {
    throw new InvalidArgumentError(`Bot not found: ${botId}`)
  }
  const rawOrg = (payload.org as PelagoBotOrg | null | undefined) ?? null
  const nextOrg: PelagoBotOrg | null = rawOrg
    ? {
        ...rawOrg,
        managerBotId: rawOrg.role === 'chief' ? null : (rawOrg.managerBotId ?? null)
      }
    : null
  const departments = await runtime.pelagoOrg.listDepartments()
  if (nextOrg?.departmentId) {
    const dept = departments.find((entry) => entry.deptId === nextOrg.departmentId)
    if (!dept) {
      throw new InvalidArgumentError(`Department no longer exists: ${nextOrg.departmentId}`)
    }
    nextOrg.department = dept.name
  }
  const check = validateBotOrgAssignment(bots, botId, nextOrg, departments)
  if (!check.ok) {
    throw new InvalidArgumentError(check.message)
  }
  const prevChief =
    nextOrg?.role === 'chief' && payload.demoteExistingChief !== false ? findChiefBot(bots) : null
  const saved = await runtime.bots.update(botId, { org: nextOrg })
  let prevChiefSnap: { botId: string; org: PelagoBotOrg | null } | null = null
  let prevChiefAfter: { botId: string; org: PelagoBotOrg | null } | null = null
  if (prevChief && prevChief.id !== botId) {
    prevChiefSnap = { botId: prevChief.id, org: prevChief.org ?? null }
    const demoted = await runtime.bots.update(prevChief.id, {
      org: buildBotOrgRecord(normalizeBotOrg(prevChief), {
        role: 'lead',
        managerBotId: botId
      })
    })
    prevChiefAfter = { botId: demoted.id, org: demoted.org ?? null }
  }
  await syncAffectedPelagoDepartmentChannels(runtime, [
    prev.org?.departmentId,
    saved.org?.departmentId
  ])
  if (prev.org?.departmentId !== saved.org?.departmentId) {
    await invalidatePelagoDirectMcpForBot(saved.id).catch(() => {})
  }
  return {
    beforeJson: await serializeScrubbedAuditSnapshot({
      org: prev.org ?? null,
      ...(prevChiefSnap ? { prevChief: prevChiefSnap } : {})
    }),
    afterJson: await serializeScrubbedAuditSnapshot({
      org: saved.org ?? null,
      ...(prevChiefAfter ? { prevChief: prevChiefAfter } : {})
    }),
    auditTargetId: saved.id
  }
}

export async function applyApprovedBotConfigureProposal(
  runtime: OrcaRuntimeService,
  proposal: PelagoGovernanceProposalRecord,
  payload: Record<string, unknown>
): Promise<BotGovernanceApplyResult> {
  const botId = String(payload.botId ?? proposal.targetId)
  const prev = runtime.bots.list().find((entry) => entry.id === botId)
  if (!prev) {
    throw new InvalidArgumentError(`Bot not found: ${botId}`)
  }
  const home = botHomeFolder(prev)
  const liveSoulFile = await readBotHomeRegularFileSafe(home, ['SOUL.md'])
  const prevSoul = liveSoulFile.exists ? liveSoulFile.text : null
  const prevDescription = resolveEffectiveBotDescription(prev, liveSoulFile.text)
  const stagedArtifacts = Array.isArray(payload.stagedArtifacts)
    ? (payload.stagedArtifacts as { artifactKind?: string; baseSha256?: string; targetLabel?: string }[])
    : []
  for (const staged of stagedArtifacts) {
    if (staged.artifactKind === 'soul' && typeof staged.baseSha256 === 'string') {
      verifyStagedArtifactCas(liveSoulFile.text, staged.baseSha256, 'SOUL.md')
    } else if (staged.artifactKind === 'description' && typeof staged.baseSha256 === 'string') {
      verifyStagedArtifactCas(prevDescription, staged.baseSha256, 'description')
    }
  }
  if (stagedArtifacts.length === 0 && typeof payload.baseSha256 === 'string') {
    if (payload.artifactKind === 'description') {
      verifyStagedArtifactCas(prevDescription, payload.baseSha256, 'description')
    } else if (typeof payload.soulText === 'string') {
      verifyStagedArtifactCas(liveSoulFile.text, payload.baseSha256, 'SOUL.md')
    }
  }
  const nextDescription =
    payload.description === null
      ? null
      : typeof payload.description === 'string'
        ? payload.description.trim()
        : undefined
  if (typeof payload.soulText === 'string') {
    await assertNoSecretsInStagedWrite(payload.soulText, 'SOUL.md')
  }
  if (typeof nextDescription === 'string' && nextDescription) {
    await assertNoSecretsInStagedWrite(nextDescription, 'description')
  }
  let parsedAgent: BotAgent | undefined
  if (payload.agent !== undefined) {
    if (
      typeof payload.agent !== 'string' ||
      !(BOT_AGENTS as readonly string[]).includes(payload.agent)
    ) {
      throw new InvalidArgumentError(
        `Invalid agent in bot.configure proposal: ${String(payload.agent)}`
      )
    }
    parsedAgent = payload.agent as BotAgent
  }
  const parsedLaunch =
    payload.launch === null
      ? null
      : payload.launch !== undefined
        ? BotLaunchSchema.parse(payload.launch)
        : undefined
  const parsedFabric =
    payload.modelFabric === null
      ? null
      : payload.modelFabric !== undefined
        ? ModelFabricSelectionSchema.parse(payload.modelFabric)
        : parsedAgent !== undefined || parsedLaunch !== undefined
          ? null
          : undefined
  const effectiveAgent = parsedAgent ?? prev.agent
  if (parsedFabric && !isManagedModelFabricAgent(effectiveAgent)) {
    throw new InvalidArgumentError(
      `Agent "${effectiveAgent}" is native-only and cannot use Model Routing Center routing.`
    )
  }
  const snapBot = (b: typeof prev, soul: string | null) =>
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
  const beforeJson = snapBot(prev, prevSoul)
  const saved = await runtime.bots.update(botId, {
    ...(parsedAgent !== undefined ? { agent: parsedAgent } : {}),
    ...(parsedLaunch !== undefined ? { launch: parsedLaunch } : {}),
    ...(parsedFabric !== undefined ? { modelFabric: parsedFabric } : {}),
    ...(nextDescription !== undefined ? { description: nextDescription } : {}),
    ...(typeof payload.paused === 'boolean' ? { paused: payload.paused } : {}),
    ...(typeof payload.inheritSharedSoul === 'boolean'
      ? { inheritSharedSoul: payload.inheritSharedSoul }
      : {}),
    ...(typeof payload.inheritSharedMemory === 'boolean'
      ? { inheritSharedMemory: payload.inheritSharedMemory }
      : {}),
    ...(typeof payload.inheritSharedSkills === 'boolean'
      ? { inheritSharedSkills: payload.inheritSharedSkills }
      : {})
  })
  if (parsedAgent !== undefined && parsedAgent !== prev.agent) {
    void linkBotOwnSkills(botHomeFolder(saved)).catch(() => {})
  }
  if (
    (parsedAgent !== undefined && parsedAgent !== prev.agent) ||
    typeof payload.inheritSharedSkills === 'boolean'
  ) {
    await syncZtcSharedSkillsForBot(botHomeFolder(saved), ztcBotSharedSkillsEnabled(saved)).catch(
      () => {}
    )
  }
  if (parsedAgent !== undefined || parsedLaunch !== undefined || parsedFabric !== undefined) {
    await syncBotActiveSessionsAfterModelUpdate(runtime, saved, {
      routingSource: 'user',
      routingReason: proposal.reason ?? undefined,
      preservePermissionMode: true,
      syncGroups: true,
      ...(prev.modelFabric ? { outgoingModelFabricActive: true } : {}),
      ...(prev.modelFabric || parsedFabric ? { forceRestart: true } : {})
    }).catch(() => undefined)
  }
  if (typeof payload.soulText === 'string') {
    await writeBotHomeRegularFileSafe(home, ['SOUL.md'], payload.soulText)
  }
  if (payload.paused === true) {
    await dropUnreadBotRequests(runtime, botId, 'paused')
    await runtime.pelagoOrg.onBotUnavailable(botId, `Subordinate ${prev.name} was paused.`)
    runtime.pelagoPipelines.onBotUnavailable(botId, `Bot ${prev.name} was paused.`)
    void import('../bot-group-runtime')
      .then(({ settleBotGroupPausedBot }) => settleBotGroupPausedBot(runtime, botId))
      .catch(() => undefined)
  } else if (payload.paused === false && !saved.paused) {
    releaseHeldBotMail(runtime, saved)
  }
  return {
    beforeJson,
    afterJson: snapBot(saved, typeof payload.soulText === 'string' ? payload.soulText : prevSoul),
    auditTargetId: proposal.targetId
  }
}
