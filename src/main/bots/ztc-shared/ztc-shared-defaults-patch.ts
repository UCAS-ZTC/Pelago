// Patch privilege checks and merging helpers for ZTC shared bot defaults.
import { normalizeOperatingDigestSchedule } from '../../../shared/ztc-bots/pelago-operating-digest-schedule'
import { sameOperatingDigestSchedule } from '../../../shared/ztc-bots/pelago-operating-digest-schedule'
import type { PelagoOrgTerminologyInput } from '../../../shared/ztc-bots/pelago-org-terminology'
import { mergeSkillAudiences } from '../../../shared/ztc-bots/pelago-skill-audience'
import { sameNormalizedWebDomains } from '../../../shared/ztc-bots/pelago-web-access-policy'
import type {
  DEFAULT_ZTC_SHARED_BOT_DEFAULTS,
  ZtcSharedBotDefaults
} from '../../../shared/ztc-bots/ztc-shared-defaults-schema'

export function defaultsPatchTouchesPrivilegePolicy(
  before: typeof DEFAULT_ZTC_SHARED_BOT_DEFAULTS,
  patch: Partial<
    Omit<ZtcSharedBotDefaults, 'orgTerminology'> & {
      orgTerminology?: PelagoOrgTerminologyInput
    }
  >
): boolean {
  return (
    (patch.governancePolicy !== undefined && patch.governancePolicy !== before.governancePolicy) ||
    (patch.defaultPermissionMode !== undefined &&
      patch.defaultPermissionMode !== before.defaultPermissionMode) ||
    patch.orgTerminology !== undefined ||
    (patch.defaultGoogleEnabled !== undefined &&
      patch.defaultGoogleEnabled !== before.defaultGoogleEnabled) ||
    (patch.defaultHostMcpEnabled !== undefined &&
      patch.defaultHostMcpEnabled !== before.defaultHostMcpEnabled) ||
    (patch.defaultWebAccessEnabled !== undefined &&
      patch.defaultWebAccessEnabled !== before.defaultWebAccessEnabled) ||
    (patch.webAccessAllowedDomains !== undefined &&
      !sameNormalizedWebDomains(patch.webAccessAllowedDomains, before.webAccessAllowedDomains)) ||
    (patch.webAccessBlockedDomains !== undefined &&
      !sameNormalizedWebDomains(patch.webAccessBlockedDomains, before.webAccessBlockedDomains)) ||
    (patch.linkAllLocalProjects !== undefined &&
      patch.linkAllLocalProjects !== before.linkAllLocalProjects) ||
    (patch.operatingDigestMode !== undefined &&
      patch.operatingDigestMode !== before.operatingDigestMode) ||
    (patch.operatingDigestSchedule !== undefined &&
      !sameOperatingDigestSchedule(
        normalizeOperatingDigestSchedule({
          ...before.operatingDigestSchedule,
          ...patch.operatingDigestSchedule
        }),
        before.operatingDigestSchedule
      )) ||
    (patch.combatMemoryAutoEnabled !== undefined &&
      patch.combatMemoryAutoEnabled !== before.combatMemoryAutoEnabled) ||
    (patch.combatMemoryDaytimeCatchup !== undefined &&
      patch.combatMemoryDaytimeCatchup !== before.combatMemoryDaytimeCatchup)
  )
}

export function mergeZtcSharedDefaultsPatch(
  before: typeof DEFAULT_ZTC_SHARED_BOT_DEFAULTS,
  patch: Partial<
    Omit<ZtcSharedBotDefaults, 'orgTerminology'> & { orgTerminology?: PelagoOrgTerminologyInput }
  >
): Omit<ZtcSharedBotDefaults, 'orgTerminology'> & {
  orgTerminology?: ZtcSharedBotDefaults['orgTerminology'] | PelagoOrgTerminologyInput
} {
  const orgTerminology = patch.orgTerminology
    ? !patch.orgTerminology.preset || patch.orgTerminology.preset === before.orgTerminology.preset
      ? { ...before.orgTerminology, ...patch.orgTerminology }
      : patch.orgTerminology
    : before.orgTerminology
  const operatingDigestSchedule = patch.operatingDigestSchedule
    ? normalizeOperatingDigestSchedule({
        ...before.operatingDigestSchedule,
        ...patch.operatingDigestSchedule
      })
    : before.operatingDigestSchedule
  return {
    ...before,
    ...patch,
    ...(patch.toolEntranceEnabled === undefined ? {} : { toolEntranceChosen: true }),
    ...(patch.skillAudiences === undefined
      ? {}
      : { skillAudiences: mergeSkillAudiences(before.skillAudiences ?? [], patch.skillAudiences) }),
    operatingDigestSchedule,
    orgTerminology
  }
}
