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
import { defineMethod, InvalidArgumentError } from '../core'
import {
  assertHostDesktopOwner,
  assertHumanOwner,
  isHostDesktopOwner
} from './bots-caller-gates'

function isDesktopOnlyAuditAction(action: PelagoGovernanceAuditRecord['action']): boolean {
  return (
    action === 'pipeline.upsert' ||
    action === 'pipeline.toggle' ||
    action === 'pipeline.delete' ||
    action === 'event_rule.upsert' ||
    action === 'event_rule.toggle' ||
    action === 'event_rule.delete' ||
    action === 'company_tool.save' ||
    isPelagoExecutionGovernanceAction(action)
  )
}

export const PELAGO_ORG_AUDIT_METHODS = [
  defineMethod({
    name: 'bots.org.audit.rollbackPreview',
    permission: 'workspace',
    params: PelagoAuditRollbackPreviewParams,
    handler: async (params, context) => {
      // File rollback conflict previews read workspace file diffs -> host desktop owner only (prevents existence oracle too).
      assertHostDesktopOwner(
        context,
        'Execution audit rollback previews must be performed by the human desktop owner.'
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
      assertHumanOwner(
        context,
        'Only the human owner can roll back governance audit records.'
      )
      const existing = await context.runtime.pelagoOrg.getAudit(params.auditId)
      if (!existing) {
        if (!isHostDesktopOwner(context)) {
          throw new InvalidArgumentError(
            'Audit rollback unavailable or requires direct desktop host access.'
          )
        }
        throw new InvalidArgumentError(`Audit entry not found: ${params.auditId}`)
      }
      if (isDesktopOnlyAuditAction(existing.action)) {
        assertHostDesktopOwner(
          context,
          'Execution, pipeline, and event-rule audit rollbacks must be performed by the desktop owner.'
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
