// RPC methods for Pelago Org Tree, Bot self-configuration of subordinates, Approval Proposals, and Audit Rollback.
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
  normalizeBotOrg,
  validateBotOrgAssignment
} from '../../../../shared/ztc-bots/pelago-org-tree'
import {
  applyApprovedPelagoProposal,
  rollbackPelagoAuditRecord
} from '../../../bots/pelago-org/pelago-governance-executor'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { readZtcSharedDefaults } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { ownerOnly } from './bots-caller-gates'
import { PELAGO_CONFIGURE_BOT_METHOD } from './pelago-org-configure-method'
import { defineMethod, InvalidArgumentError } from '../core'

export const PELAGO_ORG_METHODS = [
  defineMethod({
    name: 'bots.org.state',
    permission: 'workspace',
    params: PelagoOrgStateParams,
    handler: async (params, context) => {
      const bots = context.runtime.bots.list()
      const [defaults, pendingProposals, recentAudits, delegations] = await Promise.all([
        readZtcSharedDefaults(),
        context.runtime.pelagoOrg.listProposals('pending', 50),
        context.runtime.pelagoOrg.listAudits(params.auditLimit ?? 40),
        context.runtime.pelagoOrg.listDelegations({
          activeOnly: params.includeSettledDelegations ? false : undefined,
          limit: params.delegationLimit ?? 60
        })
      ])
      return {
        tree: buildOrgTreeNodes(bots),
        governancePolicy: defaults.governancePolicy,
        defaultDelegationTimeoutMinutes: defaults.defaultDelegationTimeoutMinutes,
        chiefGroupTriage: defaults.chiefGroupTriage,
        pendingProposals,
        recentAudits,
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
      const prevOrg = normalizeBotOrg(target)
      const nextRole = params.role ?? prevOrg.role
      const nextManagerBotId =
        nextRole === 'chief'
          ? null
          : params.managerBotId !== undefined
            ? params.managerBotId
            : prevOrg.managerBotId
      const nextOrg: PelagoBotOrg = {
        role: nextRole,
        ...(params.title !== undefined
          ? params.title
            ? { title: params.title }
            : {}
          : prevOrg.title
            ? { title: prevOrg.title }
            : {}),
        ...(params.department !== undefined
          ? params.department
            ? { department: params.department }
            : {}
          : prevOrg.department
            ? { department: prevOrg.department }
            : {}),
        managerBotId: nextManagerBotId,
        ...(params.authority !== undefined
          ? params.authority
            ? { authority: params.authority }
            : {}
          : Object.keys(prevOrg.authority).length > 0
            ? { authority: prevOrg.authority }
            : {})
      }

      const check = validateBotOrgAssignment(bots, target.id, nextOrg)
      if (!check.ok) {
        throw new InvalidArgumentError(check.message)
      }

      // Promoting to chief or changing any explicit per-bot authority override is strictly Owner-only.
      const touchesPrivilegePolicy = params.role === 'chief' || params.authority !== undefined

      const gate = await authorizePelagoGovernance(context, params, {
        action: 'bot.org.assign',
        targetBotId: target.id,
        touchesPrivilegePolicy,
        proposedRole: nextRole,
        proposedManagerBotId: nextManagerBotId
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

      // Single-Chief convention: when promoting a new chief, demote previous chief to lead (default true).
      let demotedChiefSnapshot: { botId: string; org: PelagoBotOrg | null } | null = null
      if (nextOrg.role === 'chief' && params.demoteExistingChief !== false) {
        const prevChief = findChiefBot(bots)
        if (prevChief && prevChief.id !== target.id) {
          demotedChiefSnapshot = { botId: prevChief.id, org: prevChief.org ?? null }
          const prevChiefOrg = normalizeBotOrg(prevChief)
          await context.runtime.bots.update(prevChief.id, {
            org: {
              role: 'lead',
              ...(prevChiefOrg.title ? { title: prevChiefOrg.title } : {}),
              ...(prevChiefOrg.department ? { department: prevChiefOrg.department } : {}),
              ...(Object.keys(prevChiefOrg.authority).length > 0
                ? { authority: prevChiefOrg.authority }
                : {}),
              managerBotId: target.id
            }
          })
        }
      }

      const bot = await context.runtime.bots.update(target.id, { org: nextOrg })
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

  defineMethod({
    name: 'bots.org.proposals.decide',
    permission: 'workspace',
    params: PelagoProposalDecideParams,
    handler: async (params, context) => {
      ownerOnly(context, 'Only the human owner can approve or reject governance proposals.')
      const existing = await context.runtime.pelagoOrg.getProposal(params.proposalId)
      if (!existing) {
        throw new InvalidArgumentError(`Governance proposal not found: ${params.proposalId}`)
      }
      if (existing.status !== 'pending') {
        throw new InvalidArgumentError(
          `Proposal ${params.proposalId} was already ${existing.status}.`
        )
      }
      const decided = await context.runtime.pelagoOrg.decideProposal(
        params.proposalId,
        params.decision,
        params.note ?? null
      )
      if (!decided) {
        throw new InvalidArgumentError(`Proposal ${params.proposalId} is no longer pending.`)
      }
      if (params.decision === 'approved') {
        try {
          const audit = await applyApprovedPelagoProposal(context.runtime, decided)
          return { proposal: decided, audit }
        } catch (error) {
          await context.runtime.pelagoOrg.revertProposalToPending(params.proposalId)
          throw error
        }
      }
      return { proposal: decided, audit: null }
    }
  }),

  defineMethod({
    name: 'bots.org.audit.rollback',
    permission: 'workspace',
    params: PelagoAuditRollbackParams,
    handler: async (params, context) => {
      ownerOnly(context, 'Only the human owner can roll back governance audit records.')
      const existing = await context.runtime.pelagoOrg.getAudit(params.auditId)
      if (!existing) {
        throw new InvalidArgumentError(`Audit entry not found: ${params.auditId}`)
      }
      const rolledBack = await rollbackPelagoAuditRecord(context.runtime, existing)
      return { audit: rolledBack }
    }
  })
] as const
