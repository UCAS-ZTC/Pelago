// RPC methods for Pelago Org Tree, Bot self-configuration of subordinates, Approval Proposals, and Audit Rollback.
import { buildDepartmentTreeNodes } from '../../../../shared/ztc-bots/pelago-department-tree'
import {
  PelagoAuditRollbackParams,
  PelagoOrgAssignParams,
  PelagoOrgStateParams,
  PelagoProposalDecideParams
} from '../../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoBotOrg } from '../../../../shared/ztc-bots/pelago-org-schema'
import {
  buildOrgTreeNodes,
  findChiefBot,
  normalizeBotOrg
} from '../../../../shared/ztc-bots/pelago-org-tree'
import { validateBotOrgAssignment } from '../../../../shared/ztc-bots/pelago-org-tree-validation'
import { syncAffectedPelagoDepartmentChannels } from '../../../bots/pelago-org/pelago-department-channel-sync'
import { buildBotOrgRecord } from '../../../bots/pelago-org/pelago-department-mutations'
import {
  effectiveDepartmentIdForBot,
  hasInheritBreakInDepartmentLineage,
  hasPolicyInDepartmentLineage
} from '../../../bots/pelago-org/pelago-department-policy-guard'
import { rollbackPelagoAuditRecordWithDetail } from '../../../bots/pelago-org/pelago-governance-rollback'
import { decideAndApplyPelagoProposal } from '../../../bots/pelago-org/pelago-proposal-decision'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { readZtcSharedDefaults } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { ownerOnly } from './bots-caller-gates'
import { PELAGO_DEPARTMENT_METHODS } from './pelago-department-methods'
import { isPelagoExecutionGovernanceAction } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import { PELAGO_CONFIGURE_BOT_METHOD } from './pelago-org-configure-method'
import { defineMethod, InvalidArgumentError } from '../core'

function stripLegacyInlineSnapshot(rawBefore: string | null): string | null {
  if (!rawBefore || !rawBefore.includes('"inlineText"')) {
    return rawBefore
  }
  try {
    const parsed: unknown = JSON.parse(rawBefore)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'inlineText' in parsed) {
      const { inlineText: _omitted, ...rest } = parsed as Record<string, unknown>
      return JSON.stringify(rest)
    }
  } catch {
    // Preserve unparseable snapshot as-is.
  }
  return rawBefore
}

function assertHumanOwnerCaller(
  context: { caller?: Parameters<typeof isAgentRpcCaller>[0]; plugin?: unknown },
  message: string
): void {
  if (
    !context.caller ||
    Boolean(context.plugin) ||
    getContextBotCliAuth(context as never) !== null ||
    isAgentRpcCaller(context.caller)
  ) {
    throw new InvalidArgumentError(message)
  }
}

export const PELAGO_ORG_METHODS = [
  defineMethod({
    name: 'bots.org.state',
    permission: 'workspace',
    params: PelagoOrgStateParams,
    handler: async (params, context) => {
      const bots = context.runtime.bots.list()
      const [defaults, pendingProposals, recentAudits, delegations, departments, groupMeta] =
        await Promise.all([
          readZtcSharedDefaults(),
          context.runtime.pelagoOrg.listProposals('pending', 50),
          context.runtime.pelagoOrg.listAudits(params.auditLimit ?? 40),
          context.runtime.pelagoOrg.listDelegations({
            activeOnly: params.includeSettledDelegations ? false : undefined,
            limit: params.delegationLimit ?? 60
          }),
          context.runtime.pelagoOrg.listDepartments(),
          context.runtime.pelagoOrg.listGroupMeta()
        ])
      const isRestrictedCaller =
        !context.caller ||
        Boolean(context.plugin) ||
        getContextBotCliAuth(context) !== null ||
        isAgentRpcCaller(context.caller)
      const sanitizedAudits = isRestrictedCaller
        ? recentAudits.map((entry) => ({ ...entry, beforeJson: null, afterJson: null }))
        : recentAudits.map((entry) => ({
            ...entry,
            beforeJson: stripLegacyInlineSnapshot(entry.beforeJson)
          }))
      const sanitizedProposals = isRestrictedCaller ? [] : pendingProposals
      return {
        tree: buildOrgTreeNodes(bots, departments),
        departments,
        departmentTree: buildDepartmentTreeNodes(departments, bots),
        groupMeta,
        orgTerminology: defaults.orgTerminology,
        governancePolicy: defaults.governancePolicy,
        defaultDelegationTimeoutMinutes: defaults.defaultDelegationTimeoutMinutes,
        chiefGroupTriage: defaults.chiefGroupTriage,
        operatingDigestMode: defaults.operatingDigestMode,
        operatingDigestSchedule: defaults.operatingDigestSchedule,
        combatMemoryAutoEnabled: defaults.combatMemoryAutoEnabled,
        combatMemoryDaytimeCatchup: defaults.combatMemoryDaytimeCatchup,
        pendingProposals: sanitizedProposals,
        recentAudits: sanitizedAudits,
        delegations
      }
    }
  }),

  defineMethod({
    name: 'bots.org.assign',
    permission: 'workspace',
    params: PelagoOrgAssignParams,
    handler: async (params, context) => {
      const bots = context.runtime.bots.list()
      const target = bots.find((entry) => entry.id === params.botId)
      if (!target) {
        throw new InvalidArgumentError(`Bot not found: ${params.botId}`)
      }
      const departments = await context.runtime.pelagoOrg.listDepartments()
      let resolvedDeptName = params.department
      if (params.departmentId !== undefined) {
        if (params.departmentId === null) {
          resolvedDeptName = null
        } else {
          const foundDept = departments.find((entry) => entry.deptId === params.departmentId)
          if (!foundDept) {
            throw new InvalidArgumentError(`Department not found: ${params.departmentId}`)
          }
          resolvedDeptName = foundDept.name
        }
      }
      const prevOrg = normalizeBotOrg(target)
      const nextRole = params.role ?? prevOrg.role
      const nextManagerBotId =
        nextRole === 'chief'
          ? null
          : params.managerBotId !== undefined
            ? params.managerBotId
            : prevOrg.managerBotId
      const nextOrg: PelagoBotOrg = buildBotOrgRecord(prevOrg, {
        role: nextRole,
        ...(params.title !== undefined ? { title: params.title || null } : {}),
        ...(params.level !== undefined ? { level: params.level || null } : {}),
        ...(resolvedDeptName !== undefined ? { department: resolvedDeptName || null } : {}),
        ...(params.departmentId !== undefined ? { departmentId: params.departmentId } : {}),
        managerBotId: nextManagerBotId,
        ...(params.authority !== undefined ? { authority: params.authority } : {})
      })

      const check = validateBotOrgAssignment(bots, target.id, nextOrg, departments)
      if (!check.ok) {
        throw new InvalidArgumentError(check.message)
      }

      // Promoting to chief, altering explicit authority, or crossing a policy-governed dept boundary is Owner-only.
      const currentEffectiveDept = effectiveDepartmentIdForBot(departments, target)
      const deptPolicyBoundaryCrossed =
        currentEffectiveDept !== nextOrg.departmentId &&
        (hasPolicyInDepartmentLineage(departments, currentEffectiveDept) ||
          hasInheritBreakInDepartmentLineage(departments, nextOrg.departmentId))
      const touchesPrivilegePolicy =
        params.role === 'chief' || params.authority !== undefined || deptPolicyBoundaryCrossed
      const touchesDepartment =
        (params.departmentId !== undefined && params.departmentId !== prevOrg.departmentId) ||
        (params.department !== undefined && (params.department || null) !== prevOrg.department)
      const targetIsLeadOrDeptHead =
        prevOrg.role === 'lead' || departments.some((entry) => entry.headBotId === target.id)

      const gate = await authorizePelagoGovernance(context, params, {
        action: 'bot.org.assign',
        targetBotId: target.id,
        touchesPrivilegePolicy,
        touchesDepartment,
        targetIsLeadOrDeptHead,
        ...(params.role !== undefined ? { proposedRole: nextRole } : {}),
        ...(params.managerBotId !== undefined ? { proposedManagerBotId: nextManagerBotId } : {})
      })

      if (gate.verdict === 'propose') {
        const proposal = await context.runtime.pelagoOrg.createProposal({
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'bot.org.assign',
          targetId: target.id,
          summary: `Update org assignment for ${target.name} (${nextOrg.role})`,
          reason: params.reason ?? null,
          payloadJson: JSON.stringify({
            botId: target.id,
            org: nextOrg,
            demoteExistingChief: params.demoteExistingChief !== false
          })
        })
        return { pendingApproval: true, proposal }
      }

      // Detach/promote target FIRST so demoting previous chief under target never trips cycle validation.
      const prevChief =
        nextOrg.role === 'chief' && params.demoteExistingChief !== false ? findChiefBot(bots) : null
      const bot = await context.runtime.bots.update(target.id, { org: nextOrg })
      let demotedChiefSnapshot: { botId: string; org: PelagoBotOrg | null } | null = null
      if (prevChief && prevChief.id !== target.id) {
        demotedChiefSnapshot = { botId: prevChief.id, org: prevChief.org ?? null }
        await context.runtime.bots.update(prevChief.id, {
          org: buildBotOrgRecord(normalizeBotOrg(prevChief), {
            role: 'lead',
            managerBotId: target.id
          })
        })
      }
      await syncAffectedPelagoDepartmentChannels(context.runtime, [
        prevOrg.departmentId,
        bot.org?.departmentId
      ])
      await context.runtime.pelagoOrg.recordAudit({
        actorKind: gate.actorKind,
        actorBotId: gate.actorBot?.id ?? null,
        actorBotName: gate.actorBot?.name ?? null,
        authorizedByBotId: gate.authorizedByBotId,
        delegationId: gate.delegationId,
        action: 'bot.org.assign',
        targetId: target.id,
        summary: `Assigned ${target.name}: role=${nextOrg.role}, manager=${nextOrg.managerBotId ?? 'owner'}`,
        reason: params.reason ?? null,
        beforeJson: JSON.stringify({
          org: target.org ?? null,
          ...(demotedChiefSnapshot ? { prevChief: demotedChiefSnapshot } : {})
        }),
        afterJson: JSON.stringify({ org: bot.org ?? null })
      })
      return { bot }
    }
  }),

  PELAGO_CONFIGURE_BOT_METHOD,
  ...PELAGO_DEPARTMENT_METHODS,

  defineMethod({
    name: 'bots.org.proposals.decide',
    permission: 'workspace',
    params: PelagoProposalDecideParams,
    handler: async (params, context) => {
      ownerOnly(context, 'Only the human owner can approve or reject governance proposals.')
      assertHumanOwnerCaller(
        context,
        'Only the human owner can approve or reject governance proposals.'
      )
      const outcome = await decideAndApplyPelagoProposal(context.runtime, {
        proposalId: params.proposalId,
        decision: params.decision,
        note: params.note ?? null,
        origin: context.pairedDeviceId !== undefined ? 'paired-device' : 'desktop'
      })
      if (!outcome.ok) {
        throw new InvalidArgumentError(outcome.message)
      }
      return { proposal: outcome.proposal, audit: outcome.audit }
    }
  }),

  defineMethod({
    name: 'bots.org.audit.rollback',
    permission: 'workspace',
    params: PelagoAuditRollbackParams,
    handler: async (params, context) => {
      ownerOnly(context, 'Only the human owner can roll back governance audit records.')
      assertHumanOwnerCaller(
        context,
        'Only the human owner can roll back governance audit records.'
      )
      const existing = await context.runtime.pelagoOrg.getAudit(params.auditId)
      if (!existing) {
        throw new InvalidArgumentError(`Audit entry not found: ${params.auditId}`)
      }
      if (
        context.pairedDeviceId !== undefined &&
        (existing.action === 'pipeline.upsert' ||
          existing.action === 'pipeline.toggle' ||
          existing.action === 'pipeline.delete' ||
          existing.action === 'event_rule.upsert' ||
          existing.action === 'event_rule.toggle' ||
          existing.action === 'event_rule.delete' ||
          isPelagoExecutionGovernanceAction(existing.action))
      ) {
        throw new InvalidArgumentError(
          'Execution, pipeline, and event-rule audit rollbacks must be performed directly on the desktop host.'
        )
      }
      const { audit: rolledBack, rollbackDetail } = await rollbackPelagoAuditRecordWithDetail(
        context.runtime,
        existing
      )
      return { audit: rolledBack, rollbackDetail }
    }
  })
] as const
