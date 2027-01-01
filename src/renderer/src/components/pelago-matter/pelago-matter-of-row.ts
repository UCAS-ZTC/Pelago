// Which matter stands behind a row of Home; null where the record itself says that there is none.
import type { PelagoMatterRef } from '../../../../shared/ztc-bots/pelago-matter-contract'
import type { BriefingRecentResultRow } from '../ztc-dashboard/pelago-briefing-recent-results-model'
import type { PelagoNeedsYouItem } from '../ztc-dashboard/pelago-needs-you-inbox-items'

export function matterOfDecision(item: PelagoNeedsYouItem): PelagoMatterRef | null {
  switch (item.kind) {
    case 'delegation':
      return { kind: 'task', id: item.delegation.delegationId }
    case 'delegation-question':
      return { kind: 'question', id: item.question.questionId }
    case 'automation-needs-owner':
      return { kind: 'schedule', id: item.record.runId }
    case 'approval': {
      const { proposal } = item
      // A change of the company itself (its memory, its people, its rules) was asked for by nobody's matter.
      const isOfWork =
        Boolean(proposal.delegationId) ||
        proposal.action === 'pipeline.gate_approval' ||
        proposal.payloadJson.includes('"sessionId"')
      return isOfWork ? { kind: 'sheet', id: proposal.proposalId } : null
    }
    default:
      return null
  }
}

export function matterOfResult(row: BriefingRecentResultRow): PelagoMatterRef | null {
  if (row.delegation) {
    return { kind: 'task', id: row.delegation.delegationId }
  }
  if (row.artifact) {
    return { kind: 'file', id: row.artifact.artifactId }
  }
  const target = row.unifiedRun?.openTarget
  switch (target?.kind) {
    case 'delegation':
      return { kind: 'task', id: target.delegationId }
    case 'pipeline_run':
      return { kind: 'workflow', id: target.runId }
    case 'automation_run':
      return { kind: 'schedule', id: target.runId }
    default:
      return null
  }
}
