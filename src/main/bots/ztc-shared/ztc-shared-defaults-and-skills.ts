// ZTC shared defaults (~/.orca/bots/_shared/defaults.json) and compact team roster builder.
import { join } from 'node:path'
import { isBotAgent, BOT_MAX_SKILL_PROJECTS, type Bot, type BotAgent } from '../../../shared/bot-types'
import { getRepoRoutingConnectionId } from '../../../shared/execution-host/execution-host'
import type { Repo } from '../../../shared/repository/repo-types'
import type { BotCreateParams } from '../../../shared/rpc-contract/bots-params'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { ancestorDepartmentsOf } from '../../../shared/ztc-bots/pelago-department-tree'
import { PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES } from '../../../shared/ztc-bots/pelago-org-schema'
import {
  normalizeOrgTerminology,
  type PelagoOrgTerminologyInput
} from '../../../shared/ztc-bots/pelago-org-terminology'
import {
  normalizeWebDomainList,
  sameNormalizedWebDomains
} from '../../../shared/ztc-bots/pelago-web-access-policy'
import { findChiefBot } from '../../../shared/ztc-bots/pelago-org-tree'
import { ZTC_SHARED_DEFAULTS_FILE } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import {
  normalizeOperatingDigestSchedule,
  sameOperatingDigestSchedule
} from '../../../shared/ztc-bots/pelago-operating-digest-schedule'
import {
  type DEFAULT_ZTC_SHARED_BOT_DEFAULTS,
  ZtcSharedBotDefaultsSchema,
  type ZtcSharedBotDefaults
} from '../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { botsRootFolder, localBotHomeFilesystem, type BotHomeFilesystem } from '../bot-home'
import { buildPelagoOrgRosterSection, buildPelagoVaultMetadataSection } from './pelago-org-preamble'
import { ensureZtcSharedBotFolder, ztcSharedBotsFolder } from './ztc-shared-bot-store'

export {
  isInsideZtcSharedSkillsDir,
  listZtcSharedSkills,
  syncZtcSharedSkillsForBot
} from './ztc-shared-skills-sync'
export {
  assertPelagoBotOrgUpdate,
  promotePelagoOrphanSubordinates
} from './pelago-org-controller-hooks'
import {
  revokeHostModelFabricBotIfActive,
  revokeHostModelFabricIfBotChanged
} from '../../model-fabric/model-fabric-host-singleton'
import {
  assertPelagoBotOrgUpdate,
  promotePelagoOrphanSubordinates
} from './pelago-org-controller-hooks'
export const pelagoOrgHooks = {
  assertUpdate: (
    store: Parameters<typeof assertPelagoBotOrgUpdate>[0],
    botId: string,
    org: Parameters<typeof assertPelagoBotOrgUpdate>[2]
  ): void => assertPelagoBotOrgUpdate(store, botId, org),
  promoteOrphans: (
    store: Parameters<typeof promotePelagoOrphanSubordinates>[0],
    bot: Parameters<typeof promotePelagoOrphanSubordinates>[1]
  ): void => promotePelagoOrphanSubordinates(store, bot),
  onBotUpdated: (prev: Bot, next: Bot): void => {
    revokeHostModelFabricIfBotChanged(prev, next)
    if (prev.paused !== next.paused || prev.org?.departmentId !== next.org?.departmentId) {
      void import('../pelago-vault/pelago-credential-vault-proxy-resolver')
        .then(({ notifyPelagoVaultChanged }) =>
          notifyPelagoVaultChanged('bot_org_or_pause', next.id)
        )
        .catch(() => undefined)
      void import('../../pelago-direct/pelago-direct-mcp-registry')
        .then(({ invalidatePelagoDirectMcpForBot }) => invalidatePelagoDirectMcpForBot(next.id))
        .catch(() => undefined)
    }
  },
  onBotDeleting: (botId: string): void => {
    revokeHostModelFabricBotIfActive(botId)
    void import('../../pelago-direct/pelago-direct-mcp-registry')
      .then(({ invalidatePelagoDirectMcpForBot }) => invalidatePelagoDirectMcpForBot(botId))
      .catch(() => undefined)
  }
}

export function normalizeZtcSharedDefaults(
  raw:
    | (Omit<ZtcSharedBotDefaults, 'orgTerminology'> & {
        orgTerminology?: ZtcSharedBotDefaults['orgTerminology'] | PelagoOrgTerminologyInput
      })
    | null
    | undefined
): typeof DEFAULT_ZTC_SHARED_BOT_DEFAULTS {
  return {
    defaultAgent: raw?.defaultAgent ?? null,
    defaultPermissionMode: raw?.defaultPermissionMode ?? null,
    defaultSkillProjects: raw?.defaultSkillProjects ? [...raw.defaultSkillProjects] : [],
    linkAllLocalProjects: raw?.linkAllLocalProjects === true,
    defaultGoogleEnabled: raw?.defaultGoogleEnabled !== false,
    defaultHostMcpEnabled: raw?.defaultHostMcpEnabled !== false,
    defaultWebAccessEnabled: raw?.defaultWebAccessEnabled !== false,
    webAccessAllowedDomains: normalizeWebDomainList(raw?.webAccessAllowedDomains),
    webAccessBlockedDomains: normalizeWebDomainList(raw?.webAccessBlockedDomains),
    defaultInheritSharedSoul: raw?.defaultInheritSharedSoul !== false,
    defaultInheritSharedMemory: raw?.defaultInheritSharedMemory !== false,
    defaultInheritSharedSkills: raw?.defaultInheritSharedSkills !== false,
    injectTeamRoster: raw?.injectTeamRoster !== false,
    governancePolicy: raw?.governancePolicy ?? 'balanced',
    defaultDelegationTimeoutMinutes:
      raw?.defaultDelegationTimeoutMinutes ?? PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES,
    chiefGroupTriage: raw?.chiefGroupTriage !== false,
    operatingDigestMode: raw?.operatingDigestMode === 'zero_token' ? 'zero_token' : 'ai',
    operatingDigestSchedule: normalizeOperatingDigestSchedule(raw?.operatingDigestSchedule),
    combatMemoryAutoEnabled: raw?.combatMemoryAutoEnabled !== false,
    combatMemoryDaytimeCatchup: raw?.combatMemoryDaytimeCatchup !== false,
    toolEntranceEnabled: raw?.toolEntranceEnabled === true,
    orgTerminology: normalizeOrgTerminology(raw?.orgTerminology)
  }
}

export async function readZtcSharedDefaults(
  fs: Pick<BotHomeFilesystem, 'readText'> = localBotHomeFilesystem,
  botsRoot: string = botsRootFolder()
): Promise<typeof DEFAULT_ZTC_SHARED_BOT_DEFAULTS> {
  const path = join(ztcSharedBotsFolder(botsRoot), ZTC_SHARED_DEFAULTS_FILE)
  const text = await fs.readText(path)
  if (!text) {
    return normalizeZtcSharedDefaults(null)
  }
  try {
    const parsed = ZtcSharedBotDefaultsSchema.safeParse(JSON.parse(text))
    return normalizeZtcSharedDefaults(parsed.success ? parsed.data : null)
  } catch {
    return normalizeZtcSharedDefaults(null)
  }
}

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
    (patch.defaultGoogleEnabled !== undefined && patch.defaultGoogleEnabled !== before.defaultGoogleEnabled) ||
    (patch.defaultHostMcpEnabled !== undefined && patch.defaultHostMcpEnabled !== before.defaultHostMcpEnabled) ||
    (patch.defaultWebAccessEnabled !== undefined && patch.defaultWebAccessEnabled !== before.defaultWebAccessEnabled) ||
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
        normalizeOperatingDigestSchedule({ ...before.operatingDigestSchedule, ...patch.operatingDigestSchedule }),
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
  patch: Partial<Omit<ZtcSharedBotDefaults, 'orgTerminology'> & { orgTerminology?: PelagoOrgTerminologyInput }>
): Omit<ZtcSharedBotDefaults, 'orgTerminology'> & {
  orgTerminology?: ZtcSharedBotDefaults['orgTerminology'] | PelagoOrgTerminologyInput
} {
  const orgTerminology = patch.orgTerminology
    ? !patch.orgTerminology.preset || patch.orgTerminology.preset === before.orgTerminology.preset
      ? { ...before.orgTerminology, ...patch.orgTerminology }
      : patch.orgTerminology
    : before.orgTerminology
  const operatingDigestSchedule = patch.operatingDigestSchedule
    ? normalizeOperatingDigestSchedule({ ...before.operatingDigestSchedule, ...patch.operatingDigestSchedule })
    : before.operatingDigestSchedule
  return { ...before, ...patch, operatingDigestSchedule, orgTerminology }
}

export async function writeZtcSharedDefaults(
  next: Omit<ZtcSharedBotDefaults, 'orgTerminology'> & {
    orgTerminology?: ZtcSharedBotDefaults['orgTerminology'] | PelagoOrgTerminologyInput
  },
  fs: Pick<BotHomeFilesystem, 'makeDirectory' | 'writeText'> &
    Partial<Pick<BotHomeFilesystem, 'replaceBytes'>> = localBotHomeFilesystem,
  botsRoot: string = botsRootFolder()
): Promise<typeof DEFAULT_ZTC_SHARED_BOT_DEFAULTS> {
  const folder = await ensureZtcSharedBotFolder(fs, botsRoot)
  const normalized = normalizeZtcSharedDefaults(next)
  const target = join(folder, ZTC_SHARED_DEFAULTS_FILE)
  const payload = `${JSON.stringify(normalized, null, 2)}\n`
  await (typeof fs.replaceBytes === 'function'
    ? fs.replaceBytes(target, Buffer.from(payload, 'utf8'))
    : fs.writeText(target, payload))
  return normalized
}

/** Applies global defaults from ~/.orca/bots/_shared/defaults.json to a newly created bot draft. */
export async function applyZtcSharedDefaultsToDraft(
  draft: Omit<Bot, 'folder' | 'folderWorkspaceId'>,
  input: BotCreateParams,
  options: {
    fs?: Pick<BotHomeFilesystem, 'readText'>
    botsRoot?: string
    hostDefaultAgent?: string | null
    repos?: readonly Repo[]
    existingBots?: readonly Bot[]
  } = {}
): Promise<Omit<Bot, 'folder' | 'folderWorkspaceId'>> {
  const defaults = await readZtcSharedDefaults(options.fs, options.botsRoot)
  const next = { ...draft }
  if (!input.agent) {
    if (defaults.defaultAgent) {
      next.agent = defaults.defaultAgent
    } else if (options.hostDefaultAgent && isBotAgent(options.hostDefaultAgent)) {
      next.agent = options.hostDefaultAgent
    }
  }
  if (!input.permissionMode && defaults.defaultPermissionMode) {
    next.permissionMode = defaults.defaultPermissionMode
  }
  if (!next.skillProjects?.length) {
    const localIds = (options.repos ?? [])
      .filter((repo) => !getRepoRoutingConnectionId(repo))
      .map((repo) => repo.id)
    const picked = defaults.linkAllLocalProjects
      ? localIds
      : (defaults.defaultSkillProjects ?? []).filter((id) =>
          localIds.length === 0 ? true : localIds.includes(id)
        )
    if (picked.length > 0) {
      next.skillProjects = picked.slice(0, BOT_MAX_SKILL_PROJECTS)
    }
  }
  if (input.google === undefined && !defaults.defaultGoogleEnabled) { next.google = false }
  if (input.hostMcpServers === undefined && !defaults.defaultHostMcpEnabled) { next.hostMcpServers = false }
  if (!defaults.defaultInheritSharedSoul) { next.inheritSharedSoul = false }
  if (!defaults.defaultInheritSharedMemory) { next.inheritSharedMemory = false }
  if (!defaults.defaultInheritSharedSkills) { next.inheritSharedSkills = false }
  if (input.org) {
    next.org = input.org
  } else if (options.existingBots && options.existingBots.length > 0) {
    const chief = findChiefBot(options.existingBots, { activeOnly: true }) ?? findChiefBot(options.existingBots)
    if (chief && chief.id !== draft.id) { next.org = { role: 'member', managerBotId: chief.id } }
  }
  return next
}

/** Convenience hook for BotController.makeBot keeping upstream controller diff to 1 line. */
export async function applyZtcSharedDefaultsForCreate(
  draft: Omit<Bot, 'folder' | 'folderWorkspaceId'>,
  input: BotCreateParams,
  deps: {
    filesystem: Pick<BotHomeFilesystem, 'readText'>
    botsRoot: () => string
    getStore: () => { getSettings?: () => { defaultTuiAgent?: string | null }; getRepos?: () => readonly Repo[]; getBots?: () => readonly Bot[] } | null
  }
): Promise<Omit<Bot, 'folder' | 'folderWorkspaceId'>> {
  const store = deps.getStore()
  return applyZtcSharedDefaultsToDraft(draft, input, {
    fs: deps.filesystem, botsRoot: deps.botsRoot(),
    hostDefaultAgent: store?.getSettings?.()?.defaultTuiAgent ?? null,
    repos: store?.getRepos?.() ?? [], existingBots: store?.getBots?.() ?? []
  })
}

/** Builds a personalized Org Position, Department Context & Team Roster section for prompt awareness. */
export async function buildZtcTeamRosterSection(
  selfBotId: string, allBots: readonly Bot[],
  fs: Pick<BotHomeFilesystem, 'readText'> = localBotHomeFilesystem,
  botsRoot: string = botsRootFolder(),
  departments?: readonly PelagoDepartmentRecord[], locale?: string, sessionAgent?: BotAgent
): Promise<string | null> {
  const defaults = await readZtcSharedDefaults(fs, botsRoot)
  return buildPelagoOrgRosterSection({
    selfBotId, sessionAgent, allBots, departments, orgTerminology: defaults.orgTerminology,
    locale, includeTeamRoster: defaults.injectTeamRoster, policy: defaults.governancePolicy, fs, botsRoot
  })
}

export async function appendZtcTeamRoster(
  base: string | null,
  bot: Bot | null,
  allBots: readonly Bot[],
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>,
  locale?: string,
  sessionAgent?: BotAgent,
  includeVaultMetadata = true
): Promise<string | null> {
  if (!base || !bot) {
    return base
  }
  const departments = listDepartments ? await listDepartments().catch(() => []) : undefined
  const selfDeptId =
    bot.org?.departmentId ?? departments?.find((d) => d.headBotId === bot.id)?.deptId ?? null
  const deptLineage =
    selfDeptId && departments
      ? [selfDeptId, ...ancestorDepartmentsOf(departments, selfDeptId).map((d) => d.deptId)]
      : selfDeptId
  const [roster, vaultSection] = await Promise.all([
    buildZtcTeamRosterSection(bot.id, allBots, undefined, undefined, departments, locale, sessionAgent).catch(() => null),
    includeVaultMetadata
      ? buildPelagoVaultMetadataSection(bot.id, deptLineage, sessionAgent ?? bot.agent).catch(() => null)
      : Promise.resolve(null)
  ])
  const extras = [roster, vaultSection].filter((part): part is string => Boolean(part))
  return extras.length > 0 ? `${base}\n\n${extras.join('\n\n')}` : base
}
