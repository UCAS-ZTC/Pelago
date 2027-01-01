// RPC methods for Pelago Org Tree, Bot self-configuration of subordinates, Approval Proposals, and Audit Rollback.
import { buildDepartmentTreeNodes } from '../../../../shared/ztc-bots/pelago-department-tree'
import {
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
import { decideAndApplyPelagoProposal } from '../../../bots/pelago-org/pelago-proposal-decision'
import { listDelegationsForWindow } from '../../../bots/pelago-org/pelago-delegations-for-window'
import { enrichDelegationsWithLiveProgress } from '../../../bots/pelago-org/pelago-delegation-live-progress'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import {
  sanitizeOrgStateAuditsForRestrictedCaller,
  serializeScrubbedAuditSnapshot
} from '../../../bots/pelago-org/pelago-shared-hub-governance'
import { readZtcSharedDefaults } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { assertHumanOwner } from './bots-caller-gates'
import { departmentsReadableByCallerBot } from './pelago-department-read-access'
import { PELAGO_DEPARTMENT_METHODS } from './pelago-department-methods'
import { PELAGO_ORG_AUDIT_METHODS } from './pelago-org-audit-methods'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import { PELAGO_CONFIGURE_BOT_METHOD } from './pelago-org-configure-method'
import { PELAGO_ORG_HOTSPOT_TEAM_METHOD } from './pelago-org-hotspot-method'
import { PELAGO_ORG_SUBORDINATE_METHODS } from './pelago-org-subordinate-methods'
import { getCachedPelagoRestartCheckReport } from '../../../bots/pelago-restart-check/pelago-restart-check-host-api'
import { MAX_OWNER_PROPOSALS } from '../../../../shared/ztc-bots/pelago-owner-waiting-contract'
import { defineMethod, InvalidArgumentError } from '../core'
import { ScreenAskConflictError } from '../../../../shared/approvals/screen-ask-id'
import { agentHookServer } from '../../../agent-hooks/server/agent-hook-server'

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

export const PELAGO_ORG_METHODS = [
  defineMethod({
    name: 'bots.org.state',
    permission: 'workspace',
    params: PelagoOrgStateParams,
    handler: async (params, context) => {
      const bots = context.runtime.bots.list()
      const [
        defaults,
        pendingProposals,
        managerApprovals,
        recentAudits,
        delegations,
        departments,
        groupMeta,
        automationNeedsOwner,
        pendingDelegationQuestions
      ] = await Promise.all([
        readZtcSharedDefaults(),
        context.runtime.pelagoOrg.listOwnerProposals(MAX_OWNER_PROPOSALS),
        context.runtime.pelagoOrg.listManagerProposals(),
        context.runtime.pelagoOrg.listAudits(params.auditLimit ?? 40),
        listDelegationsForWindow(context.runtime.pelagoOrg, { limit: params.delegationLimit ?? 60 }),
        context.runtime.pelagoOrg.listDepartments(),
        context.runtime.pelagoOrg.listGroupMeta(),
        context.runtime.pelagoOrg.automationGuards?.listActiveNeedsOwner() ?? Promise.resolve([]),
        context.runtime.pelagoOrg.listDelegationQuestions?.({
          openOnly: true,
          ownerOnly: true,
          limit: 1_000
        }) ?? Promise.resolve([])
      ])
      const enrichedDelegations = await enrichDelegationsWithLiveProgress(
        context.runtime,
        delegations
      ).catch(() => delegations)
      const isUntrustedCaller = !context.caller || Boolean(context.plugin)
      const isRestrictedCaller =
        isUntrustedCaller ||
        getContextBotCliAuth(context) !== null ||
        isAgentRpcCaller(context.caller)
      const sanitizedAudits = isUntrustedCaller
        ? recentAudits.map((entry) => ({ ...entry, beforeJson: null, afterJson: null }))
        : isRestrictedCaller
          ? await sanitizeOrgStateAuditsForRestrictedCaller(
              recentAudits,
              undefined,
              departmentsReadableByCallerBot(context, departments)
            )
          : recentAudits.map((entry) => ({
              ...entry,
              beforeJson: stripLegacyInlineSnapshot(entry.beforeJson)
            }))
      const sanitizedProposals = isRestrictedCaller ? [] : pendingProposals
      const pendingExternalCliAsks = isRestrictedCaller
        ? []
        : agentHookServer.externalPreToolUseGate.listPendingAsks()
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
        /** Requests a manager is asked about; the owner may still answer them first. */
        managerApprovals: isRestrictedCaller ? [] : managerApprovals,
        pendingExternalCliAsks,
        automationNeedsOwner: isRestrictedCaller ? [] : automationNeedsOwner,
        pendingDelegationQuestions: isRestrictedCaller ? [] : pendingDelegationQuestions,
        recentAudits: sanitizedAudits,
        delegations: enrichedDelegations,
        restartCheck: isRestrictedCaller ? null : getCachedPelagoRestartCheckReport(context.runtime)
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
      let demotedChiefAfter: { botId: string; org: PelagoBotOrg | null } | null = null
      if (prevChief && prevChief.id !== target.id) {
        demotedChiefSnapshot = { botId: prevChief.id, org: prevChief.org ?? null }
        const demoted = await context.runtime.bots.update(prevChief.id, {
          org: buildBotOrgRecord(normalizeBotOrg(prevChief), {
            role: 'lead',
            managerBotId: target.id
          })
        })
        demotedChiefAfter = { botId: demoted.id, org: demoted.org ?? null }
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
        beforeJson: await serializeScrubbedAuditSnapshot({
          org: target.org ?? null,
          ...(demotedChiefSnapshot ? { prevChief: demotedChiefSnapshot } : {})
        }),
        afterJson: await serializeScrubbedAuditSnapshot({
          org: bot.org ?? null,
          ...(demotedChiefAfter ? { prevChief: demotedChiefAfter } : {})
        })
      })
      return { bot }
    }
  }),

  PELAGO_CONFIGURE_BOT_METHOD,
  ...PELAGO_ORG_SUBORDINATE_METHODS,
  PELAGO_ORG_HOTSPOT_TEAM_METHOD,
  ...PELAGO_DEPARTMENT_METHODS,

  defineMethod({
    name: 'bots.org.proposals.decide',
    permission: 'workspace',
    params: PelagoProposalDecideParams,
    handler: async (params, context) => {
      assertHumanOwner(context, 'Only the human owner can approve or reject governance proposals.')
      const outcome = await decideAndApplyPelagoProposal(context.runtime, {
        proposalId: params.proposalId,
        decision: params.decision,
        note: params.note ?? null,
        ...(params.scope ? { scope: params.scope } : {}),
        ...(params.keep ? { keep: params.keep } : {}),
        ...(params.expectedScreenAskId ? { expectedScreenAskId: params.expectedScreenAskId } : {}),
        origin: context.pairedDeviceId !== undefined ? 'paired-device' : 'desktop'
      })
      if (!outcome.ok) {
        if (outcome.code === 'screen_ask_conflict') {
          throw new ScreenAskConflictError(
            {
              expectedScreenAskId: outcome.expectedScreenAskId ?? params.expectedScreenAskId ?? '',
              actualScreenAskId: outcome.actualScreenAskId ?? null
            },
            outcome.message
          )
        }
        throw new InvalidArgumentError(outcome.message)
      }
      return { proposal: outcome.proposal, audit: outcome.audit }
    }
  }),

  ...PELAGO_ORG_AUDIT_METHODS
] as const
