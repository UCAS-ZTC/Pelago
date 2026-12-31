// Fail-open host capability resolver for Category (b) prompt gating (unconnected/disabled services).
import { resolve } from 'node:path'
import { hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../shared/bot-types'
import {
  IM_BRIDGE_CHANNELS,
  ImBridgeConfigFileSchema,
  type ImBridgeConfigFile
} from '../../shared/im-bridge/im-bridge-schemas'
import { PelagoA2aPersistedConfigSchema } from '../../shared/pelago-a2a/pelago-a2a-schemas'
import type { PelagoA2aPersistedConfig } from '../../shared/pelago-a2a/pelago-a2a-contract'
import type { Repo } from '../../shared/repository/repo-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { ancestorDepartmentsOf } from '../../shared/ztc-bots/pelago-department-tree'
import { resolveEffectiveWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { defaultImBridgeConfigPath } from '../im-bridge/im-bridge-config-store'
import { readLastGoodJson } from '../model-fabric/lastgood-json-file'
import { defaultPelagoA2aConfigPath } from '../pelago-a2a/pelago-a2a-config-store'
import { isHostControlledBrowserAvailable } from '../pelago-direct/pelago-direct-browser-port'
import { botsRootFolder, localBotHomeFilesystem, type BotHomeFilesystem } from './bot-home'
import type { RegisteredReadableWorkspace } from './pelago-registered-workspaces'
import {
  checkStrongVaultSealing,
  readEncryptedVaultPayload
} from './pelago-vault/pelago-credential-vault-io'
import { isCallerAuthorizedForVaultEntry } from './pelago-vault/pelago-credential-vault-proxy-resolver'
import { defaultPelagoCredentialVaultPath } from './pelago-vault/pelago-credential-vault-store'
import { readZtcSharedDefaults } from './ztc-shared/ztc-shared-defaults-and-skills'
import type { BotPromptCapabilities } from './bot-prompt-capability-types'

export {
  botPromptCapabilitiesCacheKey,
  isCapabilityVisible,
  type BotPromptCapabilities
} from './bot-prompt-capability-types'

function validateImBridgeConfig(parsed: unknown): ImBridgeConfigFile | null {
  const checked = ImBridgeConfigFileSchema.safeParse(parsed)
  return checked.success ? checked.data : null
}

function validateA2aConfig(parsed: unknown): PelagoA2aPersistedConfig | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null
  }
  const checked = PelagoA2aPersistedConfigSchema.safeParse(parsed)
  return checked.success ? checked.data : null
}

async function resolveWebAccessCapability(
  bot: Partial<Pick<Bot, 'webAccessEnabled'>>,
  fs: Pick<BotHomeFilesystem, 'readText'>,
  botsRoot?: string
): Promise<boolean | undefined> {
  try {
    const root = botsRoot ?? (hasAppEnvironment() ? botsRootFolder() : null)
    if (!root) {
      return undefined
    }
    const defaults = await readZtcSharedDefaults(fs, root)
    return resolveEffectiveWebAccessPolicy(defaults, bot).enabled
  } catch {
    return undefined
  }
}

async function resolveChatAppCapability(input: {
  hasChatApp?: () => Promise<boolean>
  imConfigPath?: string
}): Promise<boolean | undefined> {
  if (input.hasChatApp) {
    try {
      return await input.hasChatApp()
    } catch {
      return undefined
    }
  }
  if (!input.imConfigPath && !hasAppEnvironment()) {
    return undefined
  }
  try {
    const configPath = resolve(input.imConfigPath ?? defaultImBridgeConfigPath())
    const read = await readLastGoodJson(configPath, validateImBridgeConfig)
    if (read.status === 'missing') {
      return false
    }
    return IM_BRIDGE_CHANNELS.some(
      (channel) => read.value[channel].enabled && Boolean(read.value[channel].pairedOwner)
    )
  } catch {
    return undefined
  }
}

async function resolveA2aPeersCapability(a2aConfigPath?: string): Promise<boolean | undefined> {
  if (!a2aConfigPath && !hasAppEnvironment()) {
    return undefined
  }
  try {
    const configPath = resolve(a2aConfigPath ?? defaultPelagoA2aConfigPath())
    const read = await readLastGoodJson(configPath, validateA2aConfig)
    if (read.status === 'missing') {
      return false
    }
    return read.value.peers.some((peer) => peer.enabled)
  } catch {
    return undefined
  }
}

/**
 * Separates "genuinely no saved services/servers" (`false`) from "vault sealed/unreadable"
 * (`undefined`, fail-open so standing instructions still show vault guidance).
 */
async function resolveSavedServicesCapability(input: {
  bot: Pick<Bot, 'id'> & Partial<Pick<Bot, 'org'>>
  departments?: readonly PelagoDepartmentRecord[]
  vaultPath?: string
}): Promise<boolean | undefined> {
  if (!input.vaultPath && !hasAppEnvironment()) {
    return undefined
  }
  // If OS keychain / DPAPI sealing is unavailable we cannot tell whether entries exist -> fail-open.
  if (!checkStrongVaultSealing().available) {
    return undefined
  }
  try {
    const vaultPath = resolve(input.vaultPath ?? defaultPelagoCredentialVaultPath())
    const { payload, raw } = await readEncryptedVaultPayload(vaultPath, `${vaultPath}.bak`)
    if (!raw) {
      return false
    }
    const selfDeptId = input.bot.org?.departmentId ?? null
    const departmentIds = selfDeptId
      ? [
          selfDeptId,
          ...ancestorDepartmentsOf(input.departments ?? [], selfDeptId).map((dept) => dept.deptId)
        ]
      : []
    return payload.entries.some(
      (entry) =>
        !entry.toolServer &&
        isCallerAuthorizedForVaultEntry(entry, { botId: input.bot.id, departmentIds })
    )
  } catch {
    return undefined
  }
}

function resolveGitReposCapability(input: {
  cloudCompat?: boolean
  repos?: readonly Pick<Repo, 'hiddenAt'>[]
  registeredWorkspaces?: readonly Pick<RegisteredReadableWorkspace, 'kind'>[]
}): boolean | undefined {
  if (input.cloudCompat === true) {
    return true
  }
  if (input.repos !== undefined) {
    return input.repos.some((repo) => !repo.hiddenAt)
  }
  if (input.registeredWorkspaces !== undefined) {
    return input.registeredWorkspaces.some((ws) => ws.kind === 'repo' || ws.kind === 'worktree')
  }
  return undefined
}

export async function resolveBotPromptCapabilities(input: {
  bot: Pick<Bot, 'id'> & Partial<Pick<Bot, 'org' | 'webAccessEnabled'>>
  departments?: readonly PelagoDepartmentRecord[]
  cloudCompat?: boolean
  repos?: readonly Pick<Repo, 'hiddenAt'>[]
  registeredWorkspaces?: readonly Pick<RegisteredReadableWorkspace, 'kind'>[]
  hasChatApp?: () => Promise<boolean>
  fs?: Pick<BotHomeFilesystem, 'readText'>
  botsRoot?: string
  imConfigPath?: string
  a2aConfigPath?: string
  vaultPath?: string
  isControlledBrowserAvailable?: () => boolean
}): Promise<BotPromptCapabilities> {
  const fs = input.fs ?? localBotHomeFilesystem
  const [webAccess, chatAppConnected, hasA2aPeers, hasSavedServices] = await Promise.all([
    resolveWebAccessCapability(input.bot, fs, input.botsRoot),
    resolveChatAppCapability({ hasChatApp: input.hasChatApp, imConfigPath: input.imConfigPath }),
    resolveA2aPeersCapability(input.a2aConfigPath),
    resolveSavedServicesCapability({
      bot: input.bot,
      departments: input.departments,
      vaultPath: input.vaultPath
    })
  ])
  const browserCheck = input.isControlledBrowserAvailable ?? isHostControlledBrowserAvailable
  const controlledBrowser =
    webAccess === false ? false : webAccess === true ? browserCheck() : undefined
  const hasGitRepos = resolveGitReposCapability({
    cloudCompat: input.cloudCompat,
    repos: input.repos,
    registeredWorkspaces: input.registeredWorkspaces
  })
  return {
    webAccess,
    controlledBrowser,
    chatAppConnected,
    hasA2aPeers,
    hasSavedServices,
    hasGitRepos
  }
}
