// ZTC shared bot defaults schema (~/.orca/bots/_shared/defaults.json) and RPC params.
import { TOOL_ENTRANCE_ON_BY_DEFAULT } from './pelago-tool-entrance-choice'
import * as z from 'zod'
import { AGENT_CHAT_PERMISSION_MODES } from '../agent-launch/permissions/agent-chat-permission-mode'
import { BOT_AGENTS, BOT_MAX_SKILL_PROJECTS } from '../bots/bot-record-schemas'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES,
  PELAGO_GOVERNANCE_POLICIES
} from './pelago-org-schema'
import { pelagoBotCallerFields } from './pelago-governance-contract'
import {
  DEFAULT_PELAGO_ORG_TERMINOLOGY_PRESET,
  PelagoOrgTerminologyInputSchema,
  PelagoOrgTerminologySchema,
  type PelagoOrgTerminology
} from './pelago-org-terminology'
import { readSkillAudiences, SkillAudiencePatchSchema } from './pelago-skill-audience'
import { PELAGO_WEB_ACCESS_MAX_DOMAINS } from './pelago-web-access-policy'

export const PELAGO_OPERATING_DIGEST_MODES = ['ai', 'zero_token'] as const
export type PelagoOperatingDigestMode = (typeof PELAGO_OPERATING_DIGEST_MODES)[number]

const BRIEFING_TIME_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/

export const PelagoOperatingDigestScheduleSchema = lazyZodSchema(() =>
  z.object({
    dailyEnabled: z.boolean().optional().catch(undefined),
    dailyTime: z.string().regex(BRIEFING_TIME_HHMM_RE).optional().catch(undefined),
    weeklyEnabled: z.boolean().optional().catch(undefined),
    weeklyDay: z.number().int().min(0).max(6).optional().catch(undefined),
    weeklyTime: z.string().regex(BRIEFING_TIME_HHMM_RE).optional().catch(undefined),
    catchUpMissed: z.boolean().optional().catch(undefined),
    pinGenerated: z.boolean().optional().catch(undefined)
  })
)

export const PelagoOperatingDigestScheduleInputSchema = lazyZodSchema(() =>
  z.strictObject({
    dailyEnabled: z.boolean().optional(),
    dailyTime: z.string().regex(BRIEFING_TIME_HHMM_RE).optional(),
    weeklyEnabled: z.boolean().optional(),
    weeklyDay: z.number().int().min(0).max(6).optional(),
    weeklyTime: z.string().regex(BRIEFING_TIME_HHMM_RE).optional(),
    catchUpMissed: z.boolean().optional(),
    pinGenerated: z.boolean().optional()
  })
)

export type PelagoOperatingDigestSchedule = {
  dailyEnabled: boolean
  dailyTime: string
  weeklyEnabled: boolean
  weeklyDay: number
  weeklyTime: string
  catchUpMissed: boolean
  pinGenerated: boolean
}

export type PelagoOperatingDigestScheduleInput = Partial<PelagoOperatingDigestSchedule>

export const DEFAULT_PELAGO_OPERATING_DIGEST_SCHEDULE: PelagoOperatingDigestSchedule = {
  dailyEnabled: false,
  dailyTime: '09:00',
  weeklyEnabled: false,
  weeklyDay: 1,
  weeklyTime: '09:00',
  catchUpMissed: true,
  pinGenerated: true
}

export const ZtcSharedBotDefaultsSchema = lazyZodSchema(() =>
  z.object({
    defaultAgent: z.enum(BOT_AGENTS).nullable().optional().catch(undefined),
    defaultPermissionMode: z
      .enum(AGENT_CHAT_PERMISSION_MODES)
      .nullable()
      .optional()
      .catch(undefined),
    defaultSkillProjects: z
      .array(z.string().min(1))
      .max(BOT_MAX_SKILL_PROJECTS)
      .optional()
      .catch(undefined),
    linkAllLocalProjects: z.boolean().optional().catch(undefined),
    defaultGoogleEnabled: z.boolean().optional().catch(undefined),
    defaultHostMcpEnabled: z.boolean().optional().catch(undefined),
    defaultWebAccessEnabled: z.boolean().optional().catch(undefined),
    webAccessAllowedDomains: z
      .array(z.string().min(1).max(255))
      .max(PELAGO_WEB_ACCESS_MAX_DOMAINS)
      .optional()
      .catch(undefined),
    webAccessBlockedDomains: z
      .array(z.string().min(1).max(255))
      .max(PELAGO_WEB_ACCESS_MAX_DOMAINS)
      .optional()
      .catch(undefined),
    defaultInheritSharedSoul: z.boolean().optional().catch(undefined),
    defaultInheritSharedMemory: z.boolean().optional().catch(undefined),
    defaultInheritSharedSkills: z.boolean().optional().catch(undefined),
    injectTeamRoster: z.boolean().optional().catch(undefined),
    governancePolicy: z.enum(PELAGO_GOVERNANCE_POLICIES).optional().catch(undefined),
    defaultDelegationTimeoutMinutes: z.number().int().min(1).max(1440).optional().catch(undefined),
    chiefGroupTriage: z.boolean().optional().catch(undefined),
    operatingDigestMode: z.enum(PELAGO_OPERATING_DIGEST_MODES).optional().catch(undefined),
    operatingDigestSchedule: PelagoOperatingDigestScheduleSchema.optional().catch(undefined),
    combatMemoryAutoEnabled: z.boolean().optional().catch(undefined),
    combatMemoryDaytimeCatchup: z.boolean().optional().catch(undefined),
    /** Pelago's own tools as real tools for Antigravity and Codex; off: as commands only. */
    toolEntranceEnabled: z.boolean().optional().catch(undefined),
    /** The line above was set by hand, so a new default leaves it alone; never sent, only saved. */
    toolEntranceChosen: z.boolean().optional().catch(undefined),
    /** Company skills that are not meant for everybody; a skill without an entry is for the whole company. */
    skillAudiences: z.unknown().transform(readSkillAudiences).optional(),
    orgTerminology: PelagoOrgTerminologySchema.optional().catch(undefined)
  })
)

export type ZtcSharedBotDefaults = z.infer<typeof ZtcSharedBotDefaultsSchema>

export const DEFAULT_ZTC_SHARED_BOT_DEFAULTS: Required<
  Pick<
    ZtcSharedBotDefaults,
    | 'linkAllLocalProjects'
    | 'defaultGoogleEnabled'
    | 'defaultHostMcpEnabled'
    | 'defaultWebAccessEnabled'
    | 'webAccessAllowedDomains'
    | 'webAccessBlockedDomains'
    | 'defaultInheritSharedSoul'
    | 'defaultInheritSharedMemory'
    | 'defaultInheritSharedSkills'
    | 'injectTeamRoster'
    | 'governancePolicy'
    | 'defaultDelegationTimeoutMinutes'
    | 'chiefGroupTriage'
    | 'operatingDigestMode'
    | 'combatMemoryAutoEnabled'
    | 'combatMemoryDaytimeCatchup'
    | 'toolEntranceEnabled'
  >
> &
  Pick<
    ZtcSharedBotDefaults,
    | 'defaultAgent'
    | 'defaultPermissionMode'
    | 'defaultSkillProjects'
    | 'toolEntranceChosen'
    | 'skillAudiences'
  > & {
    operatingDigestSchedule: PelagoOperatingDigestSchedule
    orgTerminology: PelagoOrgTerminology
  } = {
  defaultAgent: null,
  defaultPermissionMode: null,
  defaultSkillProjects: [],
  linkAllLocalProjects: false,
  defaultGoogleEnabled: true,
  defaultHostMcpEnabled: true,
  defaultWebAccessEnabled: true,
  webAccessAllowedDomains: [],
  webAccessBlockedDomains: [],
  defaultInheritSharedSoul: true,
  defaultInheritSharedMemory: true,
  defaultInheritSharedSkills: true,
  injectTeamRoster: true,
  governancePolicy: 'balanced',
  defaultDelegationTimeoutMinutes: PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES,
  chiefGroupTriage: true,
  operatingDigestMode: 'ai',
  operatingDigestSchedule: { ...DEFAULT_PELAGO_OPERATING_DIGEST_SCHEDULE },
  combatMemoryAutoEnabled: true,
  combatMemoryDaytimeCatchup: true,
  toolEntranceEnabled: TOOL_ENTRANCE_ON_BY_DEFAULT,
  orgTerminology: { preset: DEFAULT_PELAGO_ORG_TERMINOLOGY_PRESET }
}

export type ZtcSharedSkillSummary = {
  /** The name of its folder; absent from a host older than this field. */
  entry?: string
  name: string
  description: string
  folder: string
}

/** Strict RPC input variant so invalid values fail validation instead of being silently dropped. */
export const ZtcSharedBotDefaultsInputSchema = lazyZodSchema(() =>
  z.strictObject({
    defaultAgent: z.enum(BOT_AGENTS).nullable().optional(),
    defaultPermissionMode: z.enum(AGENT_CHAT_PERMISSION_MODES).nullable().optional(),
    defaultSkillProjects: z.array(z.string().min(1)).max(BOT_MAX_SKILL_PROJECTS).optional(),
    linkAllLocalProjects: z.boolean().optional(),
    defaultGoogleEnabled: z.boolean().optional(),
    defaultHostMcpEnabled: z.boolean().optional(),
    toolEntranceEnabled: z.boolean().optional(),
    defaultWebAccessEnabled: z.boolean().optional(),
    webAccessAllowedDomains: z
      .array(z.string().min(1).max(255))
      .max(PELAGO_WEB_ACCESS_MAX_DOMAINS)
      .optional(),
    webAccessBlockedDomains: z
      .array(z.string().min(1).max(255))
      .max(PELAGO_WEB_ACCESS_MAX_DOMAINS)
      .optional(),
    defaultInheritSharedSoul: z.boolean().optional(),
    defaultInheritSharedMemory: z.boolean().optional(),
    defaultInheritSharedSkills: z.boolean().optional(),
    injectTeamRoster: z.boolean().optional(),
    governancePolicy: z.enum(PELAGO_GOVERNANCE_POLICIES).optional(),
    defaultDelegationTimeoutMinutes: z.number().int().min(1).max(1440).optional(),
    chiefGroupTriage: z.boolean().optional(),
    operatingDigestMode: z.enum(PELAGO_OPERATING_DIGEST_MODES).optional(),
    operatingDigestSchedule: PelagoOperatingDigestScheduleInputSchema.optional(),
    combatMemoryAutoEnabled: z.boolean().optional(),
    combatMemoryDaytimeCatchup: z.boolean().optional(),
    skillAudiences: SkillAudiencePatchSchema.optional(),
    orgTerminology: PelagoOrgTerminologyInputSchema.optional()
  })
)

export const ZtcSharedSaveDefaultsParams = lazyZodSchema(() =>
  z.strictObject({
    defaults: ZtcSharedBotDefaultsInputSchema,
    ...pelagoBotCallerFields()
  })
)
