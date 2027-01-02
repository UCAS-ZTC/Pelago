// RPC methods for the shared skills pool: `bots.shared.skills.list|show|add|remove` (commands and the window card).
import {
  PelagoSharedSkillsAddParams,
  PelagoSharedSkillsListParams,
  PelagoSharedSkillsRemoveParams,
  PelagoSharedSkillsShowParams,
  type PelagoSharedSkillChangeResult,
  type PelagoSharedSkillShowResult
} from '../../../../shared/ztc-bots/pelago-shared-skill-contract'
import { ztcBotSharedSkillsEnabled } from '../../../../shared/ztc-bots/ztc-shared-bot-contract'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { resolveRuntimeIssuerSharedFileReadScope } from '../../../bots/pelago-org/pelago-delegation-shared-files-scope'
import type { PelagoGovernanceDecision } from '../../../bots/pelago-org/pelago-governance-gate'
import {
  authorizePelagoGovernance,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { scrubAuditText } from '../../../bots/pelago-org/pelago-shared-hub-governance'
import {
  applySharedSkillChange,
  assertNoSecretsInSharedSkill,
  buildSharedSkillStagedPayload,
  sharedSkillTargetId,
  type SharedSkillChange,
  type SharedSkillStagedPayload
} from '../../../bots/pelago-org/pelago-shared-skill-governance'
import { formatStagedWriteQueuedMessage } from '../../../bots/pelago-org/pelago-subordinate-fs-safe'
import {
  listSharedSkillPool,
  readSharedSkill,
  serializedSharedSkillOp,
  type LiveSharedSkill
} from '../../../bots/ztc-shared/pelago-shared-skill-pool'
import { readSharedSkillSource } from '../../../bots/ztc-shared/pelago-shared-skill-source'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { assertHostDesktopOwner, assertNonBrowserNonPluginCaller } from './bots-caller-gates'

const MAX_PREVIEW_CHARS = 20_000

type Gate = Exclude<PelagoGovernanceDecision, { verdict: 'deny' }>

const VERB = { create: 'Create', replace: 'Update', remove: 'Remove' } as const
const VERB_DONE = { create: 'Created', replace: 'Updated', remove: 'Removed' } as const

function previewText(staged: SharedSkillStagedPayload): string {
  const text = staged.stagedArtifacts
    .map((file) => file.diffPreview ?? file.diffSummary)
    .join('\n\n')
  return text.length > MAX_PREVIEW_CHARS
    ? `${text.slice(0, MAX_PREVIEW_CHARS)}\n(shortened: the whole change has ${text.length} characters)`
    : text
}

/** Previews, puts on a sheet, or makes one change, whatever the caller's rights allow. */
async function settleSharedSkillChange(
  context: RpcContext,
  gate: Gate,
  change: SharedSkillChange,
  live: LiveSharedSkill | null,
  params: { dryRun?: boolean; reason?: string }
): Promise<PelagoSharedSkillChangeResult> {
  const staged = await buildSharedSkillStagedPayload(change, live)
  const kind = change.op === 'remove' ? 'remove' : live ? 'replace' : 'create'
  const files =
    change.op === 'add'
      ? change.files.map(({ path, content }) => ({ path, bytes: Buffer.byteLength(content, 'utf8') }))
      : (live?.files ?? []).map(({ path, bytes }) => ({ path, bytes }))
  const base = { skill: change.entry, files, diffSummary: staged.diffSummary }
  if (params.dryRun) {
    return {
      ...base,
      dryRun: true,
      predictedEffect: gate.verdict === 'propose' ? 'staged_approval' : 'direct',
      targetBotName: 'company',
      targetLabel: sharedSkillTargetId(change.entry),
      diffPreview: previewText(staged)
    }
  }
  const count = `(${files.length} ${files.length === 1 ? 'file' : 'files'})`
  const reason = params.reason ? await scrubAuditText(params.reason) : null
  if (gate.verdict === 'propose') {
    const proposal = await context.runtime.pelagoOrg.createProposal({
      actorBotId: gate.actorBot.id,
      actorBotName: gate.actorBot.name,
      authorizedByBotId: gate.authorizedByBotId,
      delegationId: gate.delegationId,
      action: 'shared_skill.edit',
      targetId: sharedSkillTargetId(change.entry),
      summary: `${VERB[kind]} shared skill "${change.entry}" ${count}`,
      reason,
      payloadJson: JSON.stringify(staged)
    })
    return {
      ...base,
      pendingApproval: true,
      staged: true,
      proposal,
      message: formatStagedWriteQueuedMessage(proposal.proposalId)
    }
  }
  const applied = await applySharedSkillChange(context.runtime, change, live)
  const audit = await context.runtime.pelagoOrg.recordAudit({
    actorKind: gate.actorKind,
    actorBotId: gate.actorBot?.id ?? null,
    actorBotName: gate.actorBot?.name ?? null,
    authorizedByBotId: gate.authorizedByBotId,
    delegationId: gate.delegationId,
    action: 'shared_skill.edit',
    targetId: applied.auditTargetId,
    summary: `${VERB_DONE[kind]} shared skill "${change.entry}" ${count}`,
    reason,
    beforeJson: applied.beforeJson,
    afterJson: applied.afterJson
  })
  return { ...base, applied: true, auditId: audit?.auditId ?? null }
}

export const PELAGO_SHARED_SKILLS_METHODS = [
  defineMethod({
    name: 'bots.shared.skills.list',
    permission: 'workspace',
    params: PelagoSharedSkillsListParams,
    handler: async (_params, context) => {
      assertNonBrowserNonPluginCaller(context, 'Shared skills are listed for the owner and employees.')
      return { skills: await listSharedSkillPool() }
    }
  }),
  defineMethod({
    name: 'bots.shared.skills.show',
    permission: 'workspace',
    params: PelagoSharedSkillsShowParams,
    handler: async (params, context): Promise<PelagoSharedSkillShowResult> => {
      assertNonBrowserNonPluginCaller(context, 'Shared skills are shown to the owner and employees.')
      const { callerBot } = resolveCallerBotFromRpc(context, params)
      if (
        callerBot &&
        normalizeBotOrg(callerBot).role !== 'chief' &&
        !ztcBotSharedSkillsEnabled(callerBot)
      ) {
        throw new InvalidArgumentError('Shared skills are turned off for this employee.')
      }
      const live = await readSharedSkill(params.name)
      if (!live) {
        throw new InvalidArgumentError(`There is no shared skill "${params.name}".`)
      }
      if (live.problem === 'link') {
        throw new InvalidArgumentError(
          `The shared skill "${live.entry}" is a link to another folder, so its files are not shown here.`
        )
      }
      const path = params.path ?? 'SKILL.md'
      const file = live.files.find((entry) => entry.path === path)
      if (!file || file.text === null) {
        throw new InvalidArgumentError(
          file
            ? `The file "${path}" of the shared skill "${live.entry}" is not text that can be shown.`
            : `The shared skill "${live.entry}" has no file "${path}".`
        )
      }
      return {
        entry: live.entry,
        name: live.name,
        description: live.description,
        ...(live.problem ? { problem: live.problem } : {}),
        files: live.files.map(({ path: filePath, bytes }) => ({ path: filePath, bytes })),
        path,
        content: file.text
      }
    }
  }),
  defineMethod({
    name: 'bots.shared.skills.add',
    permission: 'workspace',
    params: PelagoSharedSkillsAddParams,
    handler: async (params, context): Promise<PelagoSharedSkillChangeResult> => {
      const gate = await authorizePelagoGovernance(context, params, { action: 'shared_skill.edit' })
      if (gate.actorKind !== 'bot') {
        throw new InvalidArgumentError('In the window, the owner adds a shared skill with New Skill.')
      }
      const { verifiedSessionId } = resolveCallerBotFromRpc(context, params)
      const scope = await resolveRuntimeIssuerSharedFileReadScope(
        context.runtime,
        gate.actorBot,
        verifiedSessionId
      )
      const source = await readSharedSkillSource({ source: params.source, name: params.name, scope })
      await assertNoSecretsInSharedSkill(source.files)
      return serializedSharedSkillOp(async () => {
        const live = await readSharedSkill(source.entry)
        if (live && params.replace !== true) {
          throw new InvalidArgumentError(
            `There is already a shared skill "${live.entry}". Pass --replace to put the new one in its place, or --name for another name.`
          )
        }
        const result = await settleSharedSkillChange(
          context,
          gate,
          { op: 'add', entry: live?.entry ?? source.entry, files: source.files },
          live,
          params
        )
        return source.leftOut.length > 0 ? { ...result, leftOut: source.leftOut } : result
      })
    }
  }),
  defineMethod({
    name: 'bots.shared.skills.remove',
    permission: 'workspace',
    params: PelagoSharedSkillsRemoveParams,
    handler: async (params, context): Promise<PelagoSharedSkillChangeResult> => {
      if (!resolveCallerBotFromRpc(context, params).isAgent) {
        assertHostDesktopOwner(context, 'Shared skills are removed by the desktop owner.')
      }
      const gate = await authorizePelagoGovernance(context, params, { action: 'shared_skill.edit' })
      return serializedSharedSkillOp(async () => {
        const live = await readSharedSkill(params.name)
        if (!live) {
          throw new InvalidArgumentError(`There is no shared skill "${params.name}".`)
        }
        return settleSharedSkillChange(context, gate, { op: 'remove', entry: live.entry }, live, params)
      })
    }
  })
] as const
