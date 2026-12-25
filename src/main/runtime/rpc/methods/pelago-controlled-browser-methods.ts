// Strictly local-desktop owner-only RPC methods for Controlled Built-in Browser session & Owner Login window (R2-2 / R2-05).
import { scrubUrlSecrets } from '../../../../shared/model-fabric/model-fabric-url-normalization'
import {
  normalizeControlledBrowserProfileId,
  PELAGO_BOT_BROWSER_PARTITION,
  PelagoBrowserClearSessionParams,
  PelagoBrowserListProfilesParams,
  PelagoBrowserOpenLoginParams,
  PelagoBrowserStatusParams,
  resolveControlledBrowserPartition,
  type PelagoControlledBrowserClearResult,
  type PelagoControlledBrowserOpenLoginResult,
  type PelagoControlledBrowserProfileKind,
  type PelagoControlledBrowserProfilesResult,
  type PelagoControlledBrowserProfileSummary,
  type PelagoControlledBrowserSessionStatus
} from '../../../../shared/ztc-bots/pelago-controlled-browser-contract'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { normalizeWebDomainList } from '../../../../shared/ztc-bots/pelago-web-access-policy'
import { readZtcSharedDefaults } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import {
  clearControlledBrowserSession,
  getControlledBrowserSessionStatus,
  listDiscoveredControlledBrowserProfileIds,
  openControlledBrowserOwnerLogin
} from '../../../pelago-direct/pelago-direct-browser-port'
import { scrubDirectToolText } from '../../../pelago-direct/pelago-direct-output-sanitizer'
import { collectActiveModelFabricVaultSecrets } from '../../../pelago-direct/pelago-direct-vault-secrets'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { defineMethod } from '../core'
import { localDesktopOwnerOnly } from './bots-caller-gates'

type ProfileCandidate = {
  profileId: string | null
  kind: PelagoControlledBrowserProfileKind
  label: string
  persistedOnDisk: boolean
}

async function collectKnownOrgAndDiskProfileCandidates(
  runtime: OrcaRuntimeService | undefined
): Promise<ProfileCandidate[]> {
  const [departments, discoveredIds] = await Promise.all([
    runtime?.pelagoOrg?.listDepartments?.().catch(() => []) ?? Promise.resolve([]),
    listDiscoveredControlledBrowserProfileIds().catch(() => [])
  ])
  const bots = runtime?.bots?.enabled?.() ? (runtime.bots.list?.() ?? []) : []
  const discoveredSet = new Set(discoveredIds)
  const seen = new Set<string>()
  const candidates: ProfileCandidate[] = [
    {
      profileId: null,
      kind: 'default',
      label: 'Personal Default',
      persistedOnDisk: true
    }
  ]

  for (const dept of departments) {
    const profileId = normalizeControlledBrowserProfileId(`dept-${dept.deptId}`)
    if (!profileId || seen.has(profileId)) {
      continue
    }
    seen.add(profileId)
    candidates.push({
      profileId,
      kind: 'department',
      label: dept.name?.trim() || dept.deptId,
      persistedOnDisk: discoveredSet.has(profileId)
    })
  }

  for (const bot of bots) {
    const profileId = normalizeControlledBrowserProfileId(`bot-${bot.id}`)
    if (!profileId || seen.has(profileId)) {
      continue
    }
    const hasDept = Boolean(normalizeBotOrg(bot).departmentId)
    // Include bots without a department (they browse in `bot-<id>`) and any bot that already has a persisted partition.
    if (hasDept && !discoveredSet.has(profileId)) {
      continue
    }
    seen.add(profileId)
    candidates.push({
      profileId,
      kind: 'bot',
      label: bot.name?.trim() || bot.id,
      persistedOnDisk: discoveredSet.has(profileId)
    })
  }

  for (const rawId of discoveredIds) {
    const profileId = normalizeControlledBrowserProfileId(rawId)
    if (!profileId || seen.has(profileId)) {
      continue
    }
    seen.add(profileId)
    const kind: PelagoControlledBrowserProfileKind = profileId.startsWith('dept-')
      ? 'department'
      : profileId.startsWith('bot-')
        ? 'bot'
        : 'custom'
    candidates.push({
      profileId,
      kind,
      label: profileId.replace(/^(?:dept-|bot-)/, ''),
      persistedOnDisk: true
    })
  }

  return candidates
}

async function buildControlledBrowserProfilesResult(
  runtime: OrcaRuntimeService,
  extraProfileId?: string
): Promise<PelagoControlledBrowserProfilesResult> {
  const candidates = await collectKnownOrgAndDiskProfileCandidates(runtime)
  const normalizedExtra = normalizeControlledBrowserProfileId(extraProfileId)
  if (normalizedExtra && !candidates.some((c) => c.profileId === normalizedExtra)) {
    candidates.push({
      profileId: normalizedExtra,
      kind: normalizedExtra.startsWith('dept-')
        ? 'department'
        : normalizedExtra.startsWith('bot-')
          ? 'bot'
          : 'custom',
      label: normalizedExtra.replace(/^(?:dept-|bot-)/, ''),
      persistedOnDisk: false
    })
  }

  const statuses = await Promise.all(
    candidates.map((c) => getControlledBrowserSessionStatus(c.profileId ?? undefined))
  )
  const available = statuses.some((s) => s.available)
  let totalSignedInDomainCount = 0
  const profiles: PelagoControlledBrowserProfileSummary[] = candidates.map((c, idx) => {
    const s = statuses[idx]
    const domains = s?.signedInDomains ?? []
    const count = s?.signedInDomainCount ?? domains.length
    totalSignedInDomainCount += count
    return {
      profileId: c.profileId,
      kind: c.kind,
      label: c.label,
      partitionName:
        s?.partitionName ??
        resolveControlledBrowserPartition(c.profileId).replace(/^persist:/, '') ??
        PELAGO_BOT_BROWSER_PARTITION.replace(/^persist:/, ''),
      signedInDomainCount: count,
      signedInDomains: domains,
      activeBotPages: s?.activeBotPages ?? 0,
      persistedOnDisk: c.persistedOnDisk || count > 0
    }
  })

  return { available, profiles, totalSignedInDomainCount }
}

export const PELAGO_CONTROLLED_BROWSER_METHODS = [
  defineMethod({
    name: 'pelago.browser.status',
    permission: 'workspace',
    params: PelagoBrowserStatusParams,
    handler: async (params, context): Promise<PelagoControlledBrowserSessionStatus> => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can inspect Controlled Built-in Browser session status.'
      )
      const [status, inventory] = await Promise.all([
        getControlledBrowserSessionStatus(params.profileId),
        buildControlledBrowserProfilesResult(context.runtime, params.profileId).catch(() => null)
      ])
      return {
        ...status,
        ...(inventory
          ? {
              profiles: inventory.profiles,
              totalSignedInDomainCount: inventory.totalSignedInDomainCount
            }
          : {})
      }
    }
  }),

  defineMethod({
    name: 'pelago.browser.listProfiles',
    permission: 'workspace',
    params: PelagoBrowserListProfilesParams,
    handler: async (_params, context): Promise<PelagoControlledBrowserProfilesResult> => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can list Controlled Built-in Browser session profiles.'
      )
      return buildControlledBrowserProfilesResult(context.runtime)
    }
  }),

  defineMethod({
    name: 'pelago.browser.openLoginWindow',
    permission: 'workspace',
    params: PelagoBrowserOpenLoginParams,
    handler: async (params, context): Promise<PelagoControlledBrowserOpenLoginResult> => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can open the Controlled Built-in Browser login window.'
      )
      const [defaults, vaultSecrets] = await Promise.all([
        readZtcSharedDefaults().catch(() => null),
        collectActiveModelFabricVaultSecrets().catch(() => [])
      ])
      const result = await openControlledBrowserOwnerLogin({
        url: params.url,
        profileId: params.profileId,
        profileLabel: params.profileLabel,
        blockedDomains: normalizeWebDomainList(defaults?.webAccessBlockedDomains),
        vaultSecrets
      })
      const safeUrl = result.openedUrl
        ? scrubDirectToolText(scrubUrlSecrets(result.openedUrl), vaultSecrets)
        : ''
      return {
        ...result,
        openedUrl: safeUrl,
        ...(result.error ? { error: scrubDirectToolText(result.error, vaultSecrets) } : {})
      }
    }
  }),

  defineMethod({
    name: 'pelago.browser.clearSession',
    permission: 'workspace',
    params: PelagoBrowserClearSessionParams,
    handler: async (params, context): Promise<PelagoControlledBrowserClearResult> => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can clear Controlled Built-in Browser session data.'
      )
      if (params.profileId) {
        return clearControlledBrowserSession(params.profileId)
      }
      // Full wipe without `profileId`: combine all known org departments/bots + disk partitions so cookies never survive restarts.
      const candidates = await collectKnownOrgAndDiskProfileCandidates(context.runtime).catch(() => [])
      const knownIds = candidates
        .map((c) => c.profileId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
      return clearControlledBrowserSession(undefined, knownIds)
    }
  })
] as const
