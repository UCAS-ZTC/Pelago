// Renderer-side helpers for host-inferred approval boundaries, 4-line sheets, and boundary matter copy.
import type { Translate } from '@/i18n/use-translate'
import { proposalActorWords } from '@/lib/pelago-memory-source'
import {
  PELAGO_BOUNDARY_HEADLINE_COPY,
  readPelagoApprovalBoundary,
  readPelagoApprovalBoundaryDetail,
  readPelagoApprovalBoundaryTarget
} from '../../../../shared/ztc-bots/pelago-approval-boundary'
import {
  formatApprovalFourLines,
  type PelagoApprovalSheetLines
} from '../../../../shared/ztc-bots/pelago-approval-boundary-copy'
import { isAutomationLimitsPayload } from '../../../../shared/ztc-bots/pelago-automation-limits-approval-copy'
import {
  parsePelagoApprovalPayload,
  type PelagoApprovalRequestInput
} from '../../../../shared/ztc-bots/pelago-approval-request-kind'
import { formatPelagoModelChange, readPelagoModelChange } from '../../../../shared/ztc-bots/pelago-model-change'
import type { PelagoMatterScopeKind } from '../../../../shared/ztc-bots/pelago-governance-contract'

export type BoundaryMatterScopeKind = Extract<
  PelagoMatterScopeKind,
  'outward' | 'lasting_delete' | 'outside_folder' | 'outside_tool' | 'system' | 'script'
>

export const BOUNDARY_MATTER_EFFECT_COPY: Record<BoundaryMatterScopeKind, string> = {
  outward:
    'More sends or pushes to this same destination in this matter run without asking. A different destination still asks.',
  lasting_delete:
    'Deleting this same path again in this matter runs without asking. A different path still asks.',
  outside_folder:
    'More access to this same folder outside the workspace in this matter runs without asking. A different folder still asks.',
  outside_tool:
    'More calls to this same external tool in this matter run without asking. A different tool still asks.',
  system:
    'Installing this same package or repeating this same system change in this matter runs without asking. Anything else still asks.',
  script:
    'Running this exact script again in this matter will not ask. If the script changes, it will ask again.'
}

const BOUNDARY_MATTER_TARGET_COPY: Record<BoundaryMatterScopeKind, string> = {
  outward:
    'More sends or pushes to {{target}} in this matter run without asking. A different destination still asks.',
  lasting_delete:
    'Deleting {{target}} again in this matter runs without asking. A different path still asks.',
  outside_folder:
    'More access to {{target}} in this matter runs without asking. A different folder still asks.',
  outside_tool:
    'More calls to {{target}} in this matter run without asking. A different tool still asks.',
  system:
    'Installing or changing {{target}} again in this matter runs without asking. Anything else still asks.',
  script:
    'Running {{target}} again with the same contents in this matter will not ask. If it changes, it will ask again.'
}

export function isBoundaryMatterScopeKind(kind: PelagoMatterScopeKind): kind is BoundaryMatterScopeKind {
  return Object.hasOwn(BOUNDARY_MATTER_EFFECT_COPY, kind)
}

/** Returns a boundary-named headline when the host attached a boundary, or null to fall back to request kind. */
export function approvalBoundaryHeadline(
  proposal: PelagoApprovalRequestInput & { actorBotName: string },
  actor: string,
  t: Translate
): string | null {
  const payload = parsePelagoApprovalPayload(proposal.payloadJson)
  if (payload && isAutomationLimitsPayload(payload)) {
    const task = typeof payload.automationName === 'string' ? payload.automationName.trim() : ''
    if (task) {
      return t(
        'ztc.org.approvalLimits.headline',
        '{{actor}} asks to relax limits on "{{task}}"',
        { actor, task }
      )
    }
  }
  const boundary = readPelagoApprovalBoundary(payload)
  if (boundary) {
    return t(`ztc.org.boundaryAsk.${boundary}`, PELAGO_BOUNDARY_HEADLINE_COPY[boundary], { actor })
  }
  const detail = readPelagoApprovalBoundaryDetail(payload)
  if (detail?.actionKind === 'server_change') {
    return t('ztc.org.boundaryAsk.serverChange', '{{actor}} wants to make changes on a server', {
      actor
    })
  }
  return null
}

/** Returns the fixed 4-line sheet for proposals with host-inferred boundary metadata, or null for legacy proposals. */
export function approvalFourLines(
  proposal: PelagoApprovalRequestInput & { actorBotName: string },
  taskTitle: string | null,
  t: Translate
): PelagoApprovalSheetLines | null {
  const payload = parsePelagoApprovalPayload(proposal.payloadJson)
  return formatApprovalFourLines(
    {
      actorName: proposalActorWords(proposal.actorBotName),
      payload,
      taskTitle
    },
    t
  )
}

/** Target-aware matter-effect sentence for the 5 host-inferred boundary scope kinds. */
export function formatBoundaryMatterEffect(
  kind: BoundaryMatterScopeKind,
  payload: Record<string, unknown> | null,
  t: Translate
): string {
  const target = readPelagoApprovalBoundaryTarget(payload)
  const detail = readPelagoApprovalBoundaryDetail(payload)
  if (kind === 'outward' && detail?.actionKind === 'git_push' && target && detail.branch) {
    return t(
      'ztc.org.matter.gitPushBranch',
      'Once approved, pushing to {{target}} ({{branch}}) again in this matter will not ask. Another branch or repo still asks.',
      { target, branch: detail.branch }
    )
  }
  if (target) {
    return t(`ztc.org.matter.${kind}Target`, BOUNDARY_MATTER_TARGET_COPY[kind], { target })
  }
  return t(`ztc.org.matter.${kind}`, BOUNDARY_MATTER_EFFECT_COPY[kind])
}

/** "old model -> new model" when the request changes an employee's default model. */
export function approvalModelChange(
  proposal: Pick<PelagoApprovalRequestInput, 'payloadJson'>,
  t: Translate
): string | null {
  const change = readPelagoModelChange(parsePelagoApprovalPayload(proposal.payloadJson)?.modelChange)
  return change
    ? formatPelagoModelChange(change, {
        noModel: t('ztc.org.modelChange.noModel', 'no model chosen'),
        notSet: t('ztc.org.modelChange.notSet', 'not set'),
        tier: (tier) => t(`ztc.modelRegistry.tier.${tier}`, tier),
        effort: (effort) => t('ztc.modelSwitch.effortDetail', 'Effort: {{effort}}', { effort })
      })
    : null
}
