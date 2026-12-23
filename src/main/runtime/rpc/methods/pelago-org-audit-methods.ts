// Desktop-owner RPC methods for auditing, conflict previewing, and rolling back governance/execution records.
import {
  isPelagoExecutionGovernanceAction,
  PelagoAuditRollbackParams,
  PelagoAuditRollbackPreviewParams,
  type PelagoGovernanceAuditRecord
} from '../../../../shared/ztc-bots/pelago-governance-contract'
import {
  previewPelagoAuditRollback,
  rollbackPelagoAuditRecordWithDetail
} from '../../../bots/pelago-org/pelago-governance-rollback'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import { localDesktopOwnerOnly, ownerOnly } from './bots-caller-gates'

/** Pre-lookup owner authentication gate (blocks plugins, missing callers, bot CLI, and agent callers before DB lookup). */
function assertIdentifiedHumanOwnerCaller(context: RpcContext, refusal: string): void {
  ownerOnly(context, refusal)
  const isHumanDesktopOrPaired =
    !context.plugin &&
    Boolean(context.caller) &&
    !isAgentRpcCaller(context.caller) &&
    getContextBotCliAuth(context) === null &&
    (!context.callerScope || context.callerScope.kind === 'owner') &&
    (context.caller?.kind === 'desktop' ||
      (context.caller?.kind === 'paired-device' && context.caller.agent !== true))
  if (!isHumanDesktopOrPaired) {
    throw new InvalidArgumentError(refusal)
  }
}

function isDesktopOnlyAuditAction(action: PelagoGovernanceAuditRecord['action']): boolean {
  return (
    action === 'pipeline.upsert' ||
    action === 'pipeline.toggle' ||
    action === 'pipeline.delete' ||
    action === 'event_rule.upsert' ||
    action === 'event_rule.toggle' ||
    action === 'event_rule.delete' ||
    isPelagoExecutionGovernanceAction(action)
  )
}

export const PELAGO_ORG_AUDIT_METHODS = [
  defineMethod({
    name: 'bots.org.audit.rollbackPreview',
    permission: 'workspace',
    params: PelagoAuditRollbackPreviewParams,
    handler: async (params, context) => {
      // File rollback conflict previews read workspace file diffs -> strictly local desktop owner only (prevents existence oracle too).
      localDesktopOwnerOnly(
        context,
        'Execution audit rollback previews must be performed directly by the human owner on the desktop host.'
      )
      const existing = await context.runtime.pelagoOrg.getAudit(params.auditId)
      if (!existing) {
        throw new InvalidArgumentError(`Audit entry not found: ${params.auditId}`)
      }
      const preview = await previewPelagoAuditRollback(context.runtime, existing)
      return { preview }
    }
  }),

  defineMethod({
    name: 'bots.org.audit.rollback',
    permission: 'workspace',
    params: PelagoAuditRollbackParams,
    handler: async (params, context) => {
      assertIdentifiedHumanOwnerCaller(
        context,
        'Only the human owner can roll back governance audit records.'
      )
      const existing = await context.runtime.pelagoOrg.getAudit(params.auditId)
      if (!existing) {
        if (context.pairedDeviceId !== undefined) {
          throw new InvalidArgumentError(
            'Audit rollback unavailable or requires direct desktop host access.'
          )
        }
        throw new InvalidArgumentError(`Audit entry not found: ${params.auditId}`)
      }
      if (isDesktopOnlyAuditAction(existing.action)) {
        localDesktopOwnerOnly(
          context,
          'Execution, pipeline, and event-rule audit rollbacks must be performed directly on the desktop host.'
        )
      }
      const { audit: rolledBack, rollbackDetail } = await rollbackPelagoAuditRecordWithDetail(
        context.runtime,
        existing,
        {
          conflictStrategy: params.conflictStrategy,
          expectedLiveSha256: params.expectedLiveSha256
        }
      )
      return { audit: rolledBack, rollbackDetail }
    }
  })
] as const
