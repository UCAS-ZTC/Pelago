// Factory-default governance merge helper, autonomous escalation detector, and import toast formatter for `.pelago.json` snapshots.
import type { Translate } from '@/i18n/use-translate'
import type {
  PelagoCompanySnapshot,
  PelagoSnapshotImportMode
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import {
  PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES,
  type PelagoGovernancePolicy
} from '../../../../shared/ztc-bots/pelago-org-schema'
import { DEFAULT_ZTC_SHARED_BOT_DEFAULTS } from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import {
  DEFAULT_PELAGO_ORG_TERMINOLOGY_PRESET,
  type PelagoOrgTerminology,
  type PelagoOrgTerminologyFields,
  type PelagoOrgTerminologyInput
} from '../../../../shared/ztc-bots/pelago-org-terminology'
import type { PelagoOrgStateSnapshot } from './pelago-org-client'
export { restoreSnapshotDepartmentHeads } from './pelago-company-snapshot-head-restore'

const GOVERNANCE_POLICY_STRICTNESS: Record<PelagoGovernancePolicy, number> = {
  autonomous: 0,
  balanced: 1,
  approval: 2
}

const TERMINOLOGY_OVERRIDE_KEYS: readonly (keyof PelagoOrgTerminologyFields)[] = [
  'companyName',
  'ownerLabel',
  'chiefLabel',
  'chiefShortLabel',
  'leadLabel',
  'memberLabel',
  'departmentLabel',
  'squadLabel'
]

/** Returns true when `term` is absent or identical to the uncustomized factory default preset. */
export function isFactoryDefaultOrgTerminology(
  term: PelagoOrgTerminology | PelagoOrgTerminologyInput | null | undefined
): boolean {
  if (!term) {
    return true
  }
  const preset = term.preset ?? DEFAULT_PELAGO_ORG_TERMINOLOGY_PRESET
  if (preset !== DEFAULT_PELAGO_ORG_TERMINOLOGY_PRESET) {
    return false
  }
  return TERMINOLOGY_OVERRIDE_KEYS.every((key) => {
    const val = term[key]
    return typeof val !== 'string' || val.trim().length === 0
  })
}

export type PelagoAutonomousPolicyEscalation = {
  from: PelagoGovernancePolicy
  to: 'autonomous'
}

/** Detects when an incoming snapshot asks to escalate the live host into `autonomous` governance. */
export function detectAutonomousGovernanceEscalation(
  incoming: Pick<PelagoCompanySnapshot, 'governancePolicy'>,
  liveOrg: Pick<PelagoOrgStateSnapshot, 'governancePolicy'>
): PelagoAutonomousPolicyEscalation | null {
  if (incoming.governancePolicy === 'autonomous' && liveOrg.governancePolicy !== 'autonomous') {
    return { from: liveOrg.governancePolicy, to: 'autonomous' }
  }
  return null
}

export type SnapshotGovernancePatch = {
  governancePolicy?: PelagoGovernancePolicy
  defaultDelegationTimeoutMinutes?: number
  chiefGroupTriage?: boolean
  orgTerminology?: PelagoOrgTerminologyInput
}

export type SnapshotGovernancePatchOptions = {
  allowAutonomous?: boolean
}

/** Computes governance & terminology fields to save during replace or safe factory-default merge import. */
export function buildSnapshotGovernancePatch(
  incoming: Pick<
    PelagoCompanySnapshot,
    'governancePolicy' | 'defaultDelegationTimeoutMinutes' | 'chiefGroupTriage' | 'orgTerminology'
  >,
  liveOrg: Pick<
    PelagoOrgStateSnapshot,
    'governancePolicy' | 'defaultDelegationTimeoutMinutes' | 'chiefGroupTriage' | 'orgTerminology'
  >,
  mode: PelagoSnapshotImportMode,
  options?: SnapshotGovernancePatchOptions
): SnapshotGovernancePatch {
  const allowAutonomous = options?.allowAutonomous === true
  const asksAutonomousEscalation = detectAutonomousGovernanceEscalation(incoming, liveOrg) !== null

  if (mode === 'replace') {
    const includePolicy =
      incoming.governancePolicy !== undefined && (!asksAutonomousEscalation || allowAutonomous)
    return {
      ...(includePolicy ? { governancePolicy: incoming.governancePolicy } : {}),
      ...(incoming.defaultDelegationTimeoutMinutes !== undefined
        ? { defaultDelegationTimeoutMinutes: incoming.defaultDelegationTimeoutMinutes }
        : {}),
      ...(incoming.chiefGroupTriage !== undefined
        ? { chiefGroupTriage: incoming.chiefGroupTriage }
        : {}),
      ...(incoming.orgTerminology !== undefined ? { orgTerminology: incoming.orgTerminology } : {})
    }
  }

  // Merge mode never silently weakens governancePolicy, while factory-default preferences (timeout,
  // chiefGroupTriage, terminology) apply when the live host has not yet customized them.
  const canTightenFactoryDefaultPolicy =
    incoming.governancePolicy !== undefined &&
    liveOrg.governancePolicy === 'balanced' &&
    GOVERNANCE_POLICY_STRICTNESS[incoming.governancePolicy] >
      GOVERNANCE_POLICY_STRICTNESS[liveOrg.governancePolicy]
  const applyAutonomousOptIn = asksAutonomousEscalation && allowAutonomous
  const defaultChiefTriage = DEFAULT_ZTC_SHARED_BOT_DEFAULTS.chiefGroupTriage
  return {
    ...(applyAutonomousOptIn || canTightenFactoryDefaultPolicy
      ? { governancePolicy: incoming.governancePolicy }
      : {}),
    ...(incoming.defaultDelegationTimeoutMinutes !== undefined &&
    liveOrg.defaultDelegationTimeoutMinutes === PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES &&
    incoming.defaultDelegationTimeoutMinutes !== PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES
      ? { defaultDelegationTimeoutMinutes: incoming.defaultDelegationTimeoutMinutes }
      : {}),
    ...(incoming.chiefGroupTriage !== undefined &&
    liveOrg.chiefGroupTriage === defaultChiefTriage &&
    incoming.chiefGroupTriage !== defaultChiefTriage
      ? { chiefGroupTriage: incoming.chiefGroupTriage }
      : {}),
    ...(incoming.orgTerminology !== undefined &&
    isFactoryDefaultOrgTerminology(liveOrg.orgTerminology) &&
    !isFactoryDefaultOrgTerminology(incoming.orgTerminology)
      ? { orgTerminology: incoming.orgTerminology }
      : {})
  }
}

export type SnapshotImportToastSummary = {
  departmentsApplied: number
  rulesApplied: number
  factsAdded: number
  providersApplied: number
  providersSkippedLegacy: number
  botsApplied?: number
  topicsApplied?: number
  skillsApplied?: number
  pipelinesApplied?: number
  routeGroupsApplied?: number
  routeGroupsSkippedLegacy?: number
}

export function formatSnapshotImportedToast(
  t: Translate,
  summary: SnapshotImportToastSummary
): string {
  const botsApplied = summary.botsApplied ?? 0
  const topicsApplied = summary.topicsApplied ?? 0
  const skillsApplied = summary.skillsApplied ?? 0
  const pipelinesApplied = summary.pipelinesApplied ?? 0
  const routeGroupsApplied = summary.routeGroupsApplied ?? 0
  const routeGroupsSkippedLegacy = summary.routeGroupsSkippedLegacy ?? 0
  const hasExtendedCounts =
    botsApplied > 0 ||
    topicsApplied > 0 ||
    skillsApplied > 0 ||
    pipelinesApplied > 0 ||
    routeGroupsApplied > 0 ||
    routeGroupsSkippedLegacy > 0

  if (hasExtendedCounts) {
    const optionalItems: readonly [number, string, string][] = [
      [botsApplied, 'pelago.snapshot.count.bots', '{{count}} employees'],
      [topicsApplied, 'pelago.snapshot.count.topics', '{{count}} topics'],
      [skillsApplied, 'pelago.snapshot.count.skills', '{{count}} skill files'],
      [pipelinesApplied, 'pelago.snapshot.count.pipelines', '{{count}} pipelines']
    ]
    const parts: string[] = [
      t('pelago.snapshot.count.departments', '{{count}} departments', {
        count: summary.departmentsApplied
      }),
      ...optionalItems
        .filter(([count]) => count > 0)
        .map(([count, key, fallback]) => t(key, fallback, { count })),
      t('pelago.snapshot.count.rules', '{{count}} rules', { count: summary.rulesApplied }),
      t('pelago.snapshot.count.facts', '{{count}} shared facts', { count: summary.factsAdded })
    ]
    if (summary.providersApplied > 0) {
      parts.push(
        t('pelago.snapshot.count.providers', '{{count}} providers', {
          count: summary.providersApplied
        })
      )
    }
    if (routeGroupsApplied > 0) {
      parts.push(
        t('pelago.snapshot.count.routeGroups', '{{count}} route groups', {
          count: routeGroupsApplied
        })
      )
    }
    const skippedTotal = summary.providersSkippedLegacy + routeGroupsSkippedLegacy
    if (skippedTotal > 0) {
      return t(
        'pelago.snapshot.importedSummaryWithLegacyToast',
        'Imported snapshot ({{details}}; {{skipped}} Model Routing Center items skipped on older host).',
        { details: parts.join(', '), skipped: skippedTotal }
      )
    }
    return t('pelago.snapshot.importedSummaryToast', 'Imported snapshot ({{details}}).', {
      details: parts.join(', ')
    })
  }

  const counts = {
    depts: summary.departmentsApplied,
    rules: summary.rulesApplied,
    facts: summary.factsAdded
  }
  if (summary.providersApplied > 0) {
    return t(
      'pelago.snapshot.importedWithProvidersToast',
      'Imported snapshot ({{depts}} departments, {{rules}} rules, {{facts}} shared facts, {{providers}} providers).',
      { ...counts, providers: summary.providersApplied }
    )
  }
  if (summary.providersSkippedLegacy > 0) {
    return t(
      'pelago.snapshot.importedWithLegacyProvidersToast',
      'Imported snapshot ({{depts}} departments, {{rules}} rules, {{facts}} shared facts; {{providers}} providers skipped on older host).',
      { ...counts, providers: summary.providersSkippedLegacy }
    )
  }
  return t(
    'pelago.snapshot.importedToast',
    'Imported snapshot ({{depts}} departments, {{rules}} rules, {{facts}} shared facts).',
    counts
  )
}
