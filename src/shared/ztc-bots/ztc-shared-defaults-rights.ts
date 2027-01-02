// Who may change which field of the shared defaults by command. Every field is in exactly one of these lists or
// belongs to the ordinary ones, which follow the Shared Hub rights.
import type { ZtcSharedBotDefaults } from './ztc-shared-defaults-schema'

/** Changed by the owner only, in the window. */
export const ZTC_SHARED_DEFAULTS_OWNER_FIELDS = [
  'toolEntranceEnabled',
  'governancePolicy',
  'defaultPermissionMode',
  'defaultGoogleEnabled',
  'defaultHostMcpEnabled',
  'defaultWebAccessEnabled',
  'linkAllLocalProjects'
] as const satisfies readonly (keyof ZtcSharedBotDefaults)[]

/** Changed by the owner, or by the chief when the owner asks for it. */
export const ZTC_SHARED_DEFAULTS_CHIEF_FIELDS = [
  'webAccessAllowedDomains',
  'webAccessBlockedDomains',
  'combatMemoryAutoEnabled',
  'combatMemoryDaytimeCatchup',
  'orgTerminology',
  'operatingDigestMode',
  'operatingDigestSchedule'
] as const satisfies readonly (keyof ZtcSharedBotDefaults)[]
