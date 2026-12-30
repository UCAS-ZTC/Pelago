// Localized display helpers for employee file-undo audit entries and rolled-back actor badges.
import type { Translate } from '@/i18n/use-translate'
import { proposalActorWords } from '@/lib/pelago-memory-source'
import type { PelagoGovernanceAuditRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { parseGovernanceJsonObject, type GovernanceDetailInput } from './pelago-governance-detail-format'

const EMPLOYEE_UNDO_BACKUP_RE = /^Undone by (.+?) over a later change \(backup:\s*(.+)\)$/i
const EMPLOYEE_UNDO_SIMPLE_RE = /^Undone by (.+?) \((\d+) changes?\)$/i

/** True when an audit entry represents an employee-initiated file undo/restore. */
export function isEmployeeUndoAuditRecord(record: Pick<GovernanceDetailInput, 'afterJson'>): boolean {
  const after = parseGovernanceJsonObject(record.afterJson)
  return after?.isUndo === true
}

/** Localizes backend reason text written by employee file undo; returns null for unrelated reasons. */
export function formatEmployeeUndoAuditReason(trimmed: string, t: Translate): string | null {
  const backupMatch = EMPLOYEE_UNDO_BACKUP_RE.exec(trimmed)
  if (backupMatch) {
    return t(
      'ztc.org.audit.reasonEmployeeUndoBackup',
      'Undone by {{name}} over a later change (backup: {{backup}}).',
      { name: backupMatch[1]!.trim(), backup: backupMatch[2]!.trim() }
    )
  }
  const simpleMatch = EMPLOYEE_UNDO_SIMPLE_RE.exec(trimmed)
  if (simpleMatch) {
    return t(
      'ztc.org.audit.reasonEmployeeUndo',
      'Undone by {{name}} ({{count}} change(s)).',
      { name: simpleMatch[1]!.trim(), count: Number(simpleMatch[2]!) }
    )
  }
  return null
}

/** Formats the rolled-back status badge, naming the employee or owner who undid the entry when recorded. */
export function formatAuditRolledBackBadge(
  entry: PelagoGovernanceAuditRecord,
  audits: readonly PelagoGovernanceAuditRecord[],
  t: Translate
): string {
  for (const candidate of audits) {
    if (candidate.auditId === entry.auditId || !candidate.afterJson) {
      continue
    }
    const after = parseGovernanceJsonObject(candidate.afterJson)
    if (!after) {
      continue
    }
    const matchesEmployeeUndo =
      after.isUndo === true &&
      Array.isArray(after.undoOfAuditIds) &&
      after.undoOfAuditIds.includes(entry.auditId)
    const matchesOwnerRollback = after.rollbackOfAuditId === entry.auditId
    if (!matchesEmployeeUndo && !matchesOwnerRollback) {
      continue
    }
    if (candidate.actorKind === 'bot' && candidate.actorBotName) {
      return t('ztc.org.audit.undoneBy', 'Undone by {{name}}', {
        name: proposalActorWords(candidate.actorBotName)
      })
    }
    if (candidate.actorKind === 'owner') {
      return t('ztc.org.audit.undoneByOwner', 'Undone by owner')
    }
  }
  return t('ztc.org.audit.rolledBack', 'Rolled back')
}
