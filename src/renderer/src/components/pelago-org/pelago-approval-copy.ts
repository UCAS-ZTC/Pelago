// Plain-language description of one pending approval: who asks for what, on what, and what each answer does.
import type { Translate } from '@/i18n/use-translate'
import { proposalActorWords } from '@/lib/pelago-memory-source'
import {
  PELAGO_APPROVAL_ASK_COPY,
  parsePelagoApprovalPayload,
  pelagoApprovalRequestKind,
  pelagoExternalReadGrant,
  pelagoExternalWriteGrant,
  pelagoSensitiveReadPath,
  type PelagoApprovalRequestInput,
  type PelagoApprovalRequestKind
} from '../../../../shared/ztc-bots/pelago-approval-request-kind'
import type {
  PelagoGovernanceProposalRecord,
  PelagoMatterScopeKind
} from '../../../../shared/ztc-bots/pelago-governance-contract'
import { memoryNotesOf } from '../../../../shared/ztc-bots/pelago-memory-notes'
import {
  approvalBoundaryHeadline,
  approvalModelChange,
  BOUNDARY_MATTER_EFFECT_COPY,
  formatBoundaryMatterEffect,
  isBoundaryMatterScopeKind
} from './pelago-approval-boundary-ui'
export { approvalModelChange }
import {
  approvalStandingChoice,
  type ApprovalStandingChoice
} from './pelago-standing-offer'
import { companyToolAsk } from './pelago-company-tool-ask'
import {
  workflowGateAsk,
  workflowGateHeadline,
  type WorkflowGateAsk
} from './pelago-workflow-gate-ask'
import {
  describeEmergencyStopEffect,
  describeSkipStepEffect
} from './pelago-skip-step-copy'

import {
  APPROVAL_EFFECT_COPY,
  HANDWRITTEN_APPROVAL_EFFECT_COPY,
  type ApprovalEffectKey
} from './pelago-approval-effect-copy'

export { APPROVAL_EFFECT_COPY, HANDWRITTEN_APPROVAL_EFFECT_COPY, type ApprovalEffectKey }

export { otherEngineReason } from './pelago-other-engine-copy'

/** What stays approved after "approve this matter"; i18n key `ztc.org.matter.<kind>`. */
export const MATTER_EFFECT_COPY: Record<PelagoMatterScopeKind, string> = {
  work: 'More commands and file changes run without asking. Commands Pelago recognizes as deleting, publishing, installing packages, using the network or reading secrets still ask each time; a script that does this may not be recognized.',
  tool: 'This external tool can be used again without asking.',
  site: 'This website can be opened again without asking.',
  search: 'More web searches run without asking.',
  service: 'This address of the saved service can be called again without asking.',
  server: 'More commands and file copies on this server run without asking.',
  pages: 'More commands that Pelago recognizes as only reading public web pages run without asking.',
  ...BOUNDARY_MATTER_EFFECT_COPY
}

const LABEL_COPY: Partial<Record<PelagoApprovalRequestKind, string>> = {
  sensitive_read: 'Read Protected File',
  external_read: 'View Folder (Read-Only)',
  external_write: 'Edit Folder',
  im_send_file: 'Send File to IM',
  code_task: 'Start Coding Task',
  skip_step: 'Skip Step',
  outside_tool: 'Use Outside Tool'
}

const FILE_KINDS: ReadonlySet<PelagoApprovalRequestKind> = new Set([
  'sensitive_read',
  'build_script',
  'file_write',
  'file_delete'
])

export type ApprovalDescription = {
  kind: PelagoApprovalRequestKind
  headline: string
  /** Set when the request is about one file. */
  filePath: string | null
  cwd: string | null
  /** Why, in the employee's own words. */
  purpose: string | null
  /** Set for a workflow that stopped for its owner; its answers carry their own names. */
  gate: WorkflowGateAsk | null
  approveEffect: string
  /** Null when rejecting does more than cancel the request. */
  rejectEffect: string | null
  /** What approving the whole matter allows, and until when; null when this request stands alone. */
  matterEffect: string | null
  /** Unified "do not ask about this again" choice; null when it is not offered. */
  standingChoice: ApprovalStandingChoice | null
}

/** The label for requests whose governance action names something else; null keeps the action's label. */
export function approvalRequestLabel(
  record: PelagoApprovalRequestInput,
  t: Translate
): string | null {
  const kind = pelagoApprovalRequestKind(record)
  const fallback = LABEL_COPY[kind]
  return fallback ? t(`ztc.org.approvalLabel.${kind}`, fallback) : null
}

export function approvalRequestTarget(
  record: PelagoApprovalRequestInput & { actorBotName?: string | null }
): string | null {
  // A stopped workflow is known by its name; its stored target is the number of the run.
  if (record.action === 'pipeline.gate_approval') {
    return record.actorBotName?.trim() ?? ''
  }
  const kind = pelagoApprovalRequestKind(record)
  if (kind === 'external_read') {
    return pelagoExternalReadGrant(record)?.path ?? null
  }
  if (kind === 'external_write') {
    return pelagoExternalWriteGrant(record)?.path ?? null
  }
  return kind === 'sensitive_read' ? pelagoSensitiveReadPath(record) : null
}

export function approvalHeadline(
  proposal: PelagoApprovalRequestInput & { actorBotName: string },
  t: Translate
): string {
  const kind = pelagoApprovalRequestKind(proposal)
  const actor = proposalActorWords(proposal.actorBotName)
  const boundaryHeadline = approvalBoundaryHeadline(proposal, actor, t)
  if (boundaryHeadline) {
    return boundaryHeadline
  }
  if (kind === 'company_tool') {
    const tool = companyToolAsk(proposal, t)
    if (tool) {
      return tool.headline
    }
  }
  if (kind === 'pipeline_gate') {
    return workflowGateHeadline(proposal.actorBotName, t)
  }
  if (kind === 'memory_notes') {
    const payload = parsePelagoApprovalPayload(proposal.payloadJson)
    const count = memoryNotesOf(payload).length
    const place = payload?.name
    return typeof place === 'string' && place.trim()
      ? t(
          'ztc.org.memoryNotes.askDepartment',
          '{{actor}} suggests saving work experience to the memory of {{place}} ({{count}})',
          { actor, place: place.trim(), count }
        )
      : t(
          'ztc.org.memoryNotes.askCompany',
          '{{actor}} suggests saving work experience to the company memory ({{count}})',
          { actor, count }
        )
  }
  if (kind === 'external_read') {
    const path = pelagoExternalReadGrant(proposal)?.path ?? ''
    return t(`ztc.org.approvalAsk.${kind}`, PELAGO_APPROVAL_ASK_COPY[kind], { actor, path })
  }
  if (kind === 'external_write') {
    const grant = pelagoExternalWriteGrant(proposal)
    const path = grant?.path ?? ''
    return grant?.kind === 'file'
      ? t('ztc.org.proposals.askExternalWriteFile', '{{actor}} wants to edit {{path}}', { actor, path })
      : t(`ztc.org.approvalAsk.${kind}`, PELAGO_APPROVAL_ASK_COPY[kind], { actor, path })
  }
  return t(`ztc.org.approvalAsk.${kind}`, PELAGO_APPROVAL_ASK_COPY[kind], { actor })
}

/** Why the employee says it is needed; null for a request made without it. */
export function approvalPurpose(proposal: Pick<PelagoApprovalRequestInput, 'payloadJson'>): string | null {
  const purpose = parsePelagoApprovalPayload(proposal.payloadJson)?.purpose
  return typeof purpose === 'string' && purpose.trim() ? purpose.trim() : null
}

/** Null unless the host offers to approve the whole matter. */
export function approvalMatterEffect(
  proposal: PelagoApprovalRequestInput & { delegationId: string | null },
  t: Translate
): string | null {
  const payload = parsePelagoApprovalPayload(proposal.payloadJson)
  const scope = payload?.matterScope
  if (typeof scope !== 'string' || !Object.hasOwn(MATTER_EFFECT_COPY, scope)) {
    return null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: checked against the keys above.
  const kind = scope as PelagoMatterScopeKind
  const largerTask = payload?.matterTaskTitle
  const until = proposal.delegationId
    ? typeof largerTask === 'string' && largerTask.trim()
      ? t(
          'ztc.org.matter.untilLargerTaskEnds',
          'Covers everyone working on the larger task "{{task}}", which this task is part of. Ends when that task ends, after 24 hours at most.',
          { task: largerTask.trim() }
        )
      : t(
          'ztc.org.matter.untilTaskEnds',
          'Covers everyone working on this task. Ends when the task ends, after 24 hours at most.'
        )
    : t('ztc.org.matter.untilChatExpires', 'Covers this chat only. Ends after 4 hours.')
  const scopeCopy = isBoundaryMatterScopeKind(kind)
    ? formatBoundaryMatterEffect(kind, payload, t)
    : t(`ztc.org.matter.${kind}`, MATTER_EFFECT_COPY[kind])
  return `${scopeCopy} ${until}`
}

export { approvalStandingChoice } from './pelago-standing-offer'

export function describeApproval(
  proposal: PelagoGovernanceProposalRecord,
  irreversible: boolean,
  t: Translate
): ApprovalDescription {
  const kind = pelagoApprovalRequestKind(proposal)
  const actor = proposalActorWords(proposal.actorBotName)
  const payload = parsePelagoApprovalPayload(proposal.payloadJson)
  const read = (key: string): string | null => {
    const value = payload?.[key]
    return typeof value === 'string' && value.trim() ? value.trim() : null
  }
  const externalGrant =
    kind === 'external_read'
      ? pelagoExternalReadGrant(proposal)
      : kind === 'external_write'
        ? pelagoExternalWriteGrant(proposal)
        : null
  const effect: ApprovalEffectKey =
    kind === 'external_read' && externalGrant?.kind === 'file'
      ? 'external_read_file'
      : kind === 'external_write' && externalGrant?.kind === 'file'
        ? 'external_write_file'
        : irreversible && (kind === 'file_write' || kind === 'file_delete')
          ? `${kind}_final`
          : kind
  const isExec = proposal.action.startsWith('exec.')
  const gate = workflowGateAsk(proposal, t)
  return {
    kind,
    headline: approvalHeadline(proposal, t),
    filePath: !FILE_KINDS.has(kind)
      ? null
      : kind === 'sensitive_read'
        ? pelagoSensitiveReadPath(proposal)
        : (read('displayPath') ?? proposal.targetId),
    cwd: read('cwd'),
    purpose: approvalPurpose(proposal),
    gate,
    approveEffect:
      gate?.approveEffect ??
      describeSkipStepEffect(payload, t) ??
      describeEmergencyStopEffect(proposal.action, payload, t) ??
      t(`ztc.org.approvalEffect.${effect}`, APPROVAL_EFFECT_COPY[effect], {
        actor,
        ...(externalGrant ? { path: externalGrant.path } : {})
      }),
    rejectEffect: gate ? gate.rejectEffect : isExec || kind === 'skip_step' || kind === 'outside_tool'
      ? t(
          'ztc.org.approvalEffect.rejectExec',
          'Nothing runs. {{actor}} is told you rejected it, together with your note.',
          { actor }
        )
      : kind === 'memory_notes'
        ? t(
            'ztc.org.approvalEffect.rejectNotes',
            'Nothing is saved, and the same notes are not suggested again for 30 days.'
          )
        : kind === 'org_change'
          ? t('ztc.org.approvalEffect.rejectChange', 'Nothing is changed.')
          : null,
    matterEffect: approvalMatterEffect(proposal, t),
    standingChoice: approvalStandingChoice(proposal, t)
  }
}
