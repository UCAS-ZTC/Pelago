// ZTC shared defaults (~/.orca/bots/_shared/defaults.json) and compact team roster builder.
import { join } from 'node:path'
import { isBotAgent, BOT_MAX_SKILL_PROJECTS, type Bot } from '../../../shared/bot-types'
import { getRepoRoutingConnectionId } from '../../../shared/execution-host/execution-host'
import type { Repo } from '../../../shared/repository/repo-types'
import type { BotCreateParams } from '../../../shared/rpc-contract/bots-params'
import { PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES } from '../../../shared/ztc-bots/pelago-org-schema'
import { ZTC_SHARED_DEFAULTS_FILE } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import {
  type DEFAULT_ZTC_SHARED_BOT_DEFAULTS,
  ZtcSharedBotDefaultsSchema,
  type ZtcSharedBotDefaults
} from '../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { botsRootFolder, localBotHomeFilesystem, type BotHomeFilesystem } from '../bot-home'
import { buildPelagoOrgRosterSection } from './pelago-org-preamble'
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
  assertPelagoBotOrgUpdate,
  promotePelagoOrphanSubordinates
} from './pelago-org-controller-hooks'
export const pelagoOrgHooks = {
  assertUpdate: assertPelagoBotOrgUpdate,
  promoteOrphans: promotePelagoOrphanSubordinates
}

export function normalizeZtcSharedDefaults(
  raw: ZtcSharedBotDefaults | null | undefined
): typeof DEFAULT_ZTC_SHARED_BOT_DEFAULTS {
  return {
    defaultAgent: raw?.defaultAgent ?? null,
    defaultPermissionMode: raw?.defaultPermissionMode ?? null,
    defaultSkillProjects: raw?.defaultSkillProjects ? [...raw.defaultSkillProjects] : [],
    linkAllLocalProjects: raw?.linkAllLocalProjects === true,
    defaultGoogleEnabled: raw?.defaultGoogleEnabled !== false,
    defaultHostMcpEnabled: raw?.defaultHostMcpEnabled !== false,
    defaultInheritSharedSoul: raw?.defaultInheritSharedSoul !== false,
    defaultInheritSharedMemory: raw?.defaultInheritSharedMemory !== false,
    defaultInheritSharedSkills: raw?.defaultInheritSharedSkills !== false,
    injectTeamRoster: raw?.injectTeamRoster !== false,
    governancePolicy: raw?.governancePolicy ?? 'balanced',
    defaultDelegationTimeoutMinutes:
      raw?.defaultDelegationTimeoutMinutes ?? PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES,
    chiefGroupTriage: raw?.chiefGroupTriage !== false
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

export async function writeZtcSharedDefaults(
  next: ZtcSharedBotDefaults,
  fs: Pick<BotHomeFilesystem, 'makeDirectory' | 'writeText'> = localBotHomeFilesystem,
  botsRoot: string = botsRootFolder()
): Promise<typeof DEFAULT_ZTC_SHARED_BOT_DEFAULTS> {
  const folder = await ensureZtcSharedBotFolder(fs, botsRoot)
  const normalized = normalizeZtcSharedDefaults(next)
  await fs.writeText(
    join(folder, ZTC_SHARED_DEFAULTS_FILE),
    `${JSON.stringify(normalized, null, 2)}\n`
  )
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
  if (!defaults.defaultGoogleEnabled) {
    next.google = false
  }
  if (!defaults.defaultHostMcpEnabled) {
    next.hostMcpServers = false
  }
  if (!defaults.defaultInheritSharedSoul) {
    next.inheritSharedSoul = false
  }
  if (!defaults.defaultInheritSharedMemory) {
    next.inheritSharedMemory = false
  }
  if (!defaults.defaultInheritSharedSkills) {
    next.inheritSharedSkills = false
  }
  if (input.org) {
    next.org = input.org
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
    getStore: () => {
      getSettings?: () => { defaultTuiAgent?: string | null }
      getRepos?: () => readonly Repo[]
    } | null
  }
): Promise<Omit<Bot, 'folder' | 'folderWorkspaceId'>> {
  const store = deps.getStore()
  return applyZtcSharedDefaultsToDraft(draft, input, {
    fs: deps.filesystem,
    botsRoot: deps.botsRoot(),
    hostDefaultAgent: store?.getSettings?.()?.defaultTuiAgent ?? null,
    repos: store?.getRepos?.() ?? []
  })
}

/** Builds a personalized Org Position & Team Roster section for prompt awareness. */
export async function buildZtcTeamRosterSection(
  selfBotId: string,
  allBots: readonly Bot[],
  fs: Pick<BotHomeFilesystem, 'readText'> = localBotHomeFilesystem,
  botsRoot: string = botsRootFolder()
): Promise<string | null> {
  const defaults = await readZtcSharedDefaults(fs, botsRoot)
  if (!defaults.injectTeamRoster) {
    return null
  }
  return buildPelagoOrgRosterSection({
    selfBotId,
    allBots,
    policy: defaults.governancePolicy,
    fs,
    botsRoot
  })
}
