// Shared patch, topological sort, and add-before-forget memory sync primitives for `.pelago.json` import.
import type { Translate } from '@/i18n/use-translate'
import { parseBotMemoryFacts } from '../../../../shared/bot-memory-lines'
import type {
  PelagoSnapshotDepartment,
  PelagoSnapshotImportMode,
  PelagoSnapshotModelFabricProvider,
  PelagoSnapshotSharedDefaults
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import type { ZtcSharedBotDefaults } from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import {
  importPelagoModelOverrides,
  savePelagoModelPolicy
} from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import type {
  PelagoModelClassificationOverride,
  PelagoModelPolicy
} from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import { upsertModelFabricProvider } from '@/components/settings/bots/ztc-shared/pelago-model-fabric-client'
import {
  addZtcSharedMemory,
  forgetZtcSharedMemory
} from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

export function isLegacySnapshotRpcError(err: unknown): boolean {
  if (err && typeof err === 'object' && 'code' in err) {
    if (err.code === 'method_not_found' || err.code === -32601) {
      return true
    }
  }
  const msg = err instanceof Error ? err.message : String(err)
  return /method_not_found|unknown method|not implemented/i.test(msg)
}

export function readDefinedDefaultKeys(defaults: ZtcSharedBotDefaults): Set<string> {
  const defined = new Set<string>()
  for (const [key, val] of Object.entries(defaults)) {
    if (val !== undefined && val !== null) {
      defined.add(key)
    }
  }
  return defined
}

export function pickDefaultsPatch(
  incoming: PelagoSnapshotSharedDefaults | undefined,
  live: ZtcSharedBotDefaults,
  mode: PelagoSnapshotImportMode
): PelagoSnapshotSharedDefaults {
  if (!incoming) {
    return {}
  }
  if (mode === 'replace') {
    return incoming
  }
  const defined = readDefinedDefaultKeys(live)
  return {
    ...(incoming.defaultAgent !== undefined && !defined.has('defaultAgent')
      ? { defaultAgent: incoming.defaultAgent }
      : {}),
    ...(incoming.defaultPermissionMode !== undefined && !defined.has('defaultPermissionMode')
      ? { defaultPermissionMode: incoming.defaultPermissionMode }
      : {}),
    ...(incoming.linkAllLocalProjects !== undefined && !defined.has('linkAllLocalProjects')
      ? { linkAllLocalProjects: incoming.linkAllLocalProjects }
      : {}),
    ...(incoming.defaultGoogleEnabled !== undefined && !defined.has('defaultGoogleEnabled')
      ? { defaultGoogleEnabled: incoming.defaultGoogleEnabled }
      : {}),
    ...(incoming.defaultHostMcpEnabled !== undefined && !defined.has('defaultHostMcpEnabled')
      ? { defaultHostMcpEnabled: incoming.defaultHostMcpEnabled }
      : {}),
    ...(incoming.defaultInheritSharedSoul !== undefined && !defined.has('defaultInheritSharedSoul')
      ? { defaultInheritSharedSoul: incoming.defaultInheritSharedSoul }
      : {}),
    ...(incoming.defaultInheritSharedMemory !== undefined &&
    !defined.has('defaultInheritSharedMemory')
      ? { defaultInheritSharedMemory: incoming.defaultInheritSharedMemory }
      : {}),
    ...(incoming.defaultInheritSharedSkills !== undefined &&
    !defined.has('defaultInheritSharedSkills')
      ? { defaultInheritSharedSkills: incoming.defaultInheritSharedSkills }
      : {}),
    ...(incoming.injectTeamRoster !== undefined && !defined.has('injectTeamRoster')
      ? { injectTeamRoster: incoming.injectTeamRoster }
      : {})
  }
}

export function topologicallySortDepartments(
  departments: readonly PelagoSnapshotDepartment[]
): PelagoSnapshotDepartment[] {
  const byId = new Map(departments.map((d) => [d.deptId, d]))
  const depthCache = new Map<string, number>()
  const depthOf = (id: string, guard = 0): number => {
    const cached = depthCache.get(id)
    if (cached !== undefined) {
      return cached
    }
    const dept = byId.get(id)
    if (!dept || !dept.parentDeptId || guard > 16) {
      depthCache.set(id, 0)
      return 0
    }
    const d = 1 + depthOf(dept.parentDeptId, guard + 1)
    depthCache.set(id, d)
    return d
  }
  return [...departments].toSorted((a, b) => {
    const diff = depthOf(a.deptId) - depthOf(b.deptId)
    return diff !== 0 ? diff : a.sortOrder - b.sortOrder
  })
}

function normalizeMemoryFactKey(text: string): string {
  // Match `addZtcSharedMemoryFact` + `factKey` normalization so replace never deletes an unchanged fact.
  return text
    .replace(/\s*·\s*from:/gi, ' - from:')
    .replace(/\s+/g, ' ')
    .trim()
}

export async function applySharedMemoryImport(
  incomingMemory: string,
  liveMemory: string,
  mode: PelagoSnapshotImportMode,
  target: PelagoOrgRpcTarget
): Promise<number> {
  const existingFacts = parseBotMemoryFacts(liveMemory)
    .map((f) => f.text.trim())
    .filter((text) => text.length > 0)
  const existingKeys = new Set(existingFacts.map(normalizeMemoryFactKey))
  const uniqueIncoming: { text: string; key: string }[] = []
  const incomingKeys = new Set<string>()
  for (const fact of parseBotMemoryFacts(incomingMemory)) {
    const text = fact.text.trim()
    if (text.length === 0 || text.length > 2_000) {
      continue
    }
    const key = normalizeMemoryFactKey(text)
    if (incomingKeys.has(key)) {
      continue
    }
    incomingKeys.add(key)
    uniqueIncoming.push({ text, key })
  }
  const toAdd = uniqueIncoming.filter((item) => !existingKeys.has(item.key))
  // Add first (oldest-to-newest because `addBotMemoryFact` prepends) so a failure never wipes live memory.
  let factsAdded = 0
  for (const item of [...toAdd].toReversed()) {
    await addZtcSharedMemory(item.text, target)
    factsAdded += 1
  }
  if (mode === 'replace') {
    for (const oldText of existingFacts) {
      if (oldText.length <= 2_000 && !incomingKeys.has(normalizeMemoryFactKey(oldText))) {
        await forgetZtcSharedMemory(oldText, target)
      }
    }
  }
  return factsAdded
}

/** Imports zero-key Model Fabric provider metadata placeholders, gracefully skipping legacy hosts. */
export async function importSnapshotModelFabricProviders(
  providers: readonly PelagoSnapshotModelFabricProvider[] | undefined,
  liveProviderIds: ReadonlySet<string> | null,
  mode: PelagoSnapshotImportMode,
  target: PelagoOrgRpcTarget
): Promise<{ applied: number; skippedLegacy: number }> {
  if (!providers || providers.length === 0) {
    return { applied: 0, skippedLegacy: 0 }
  }
  if (liveProviderIds === null) {
    return { applied: 0, skippedLegacy: providers.length }
  }
  let applied = 0
  let skippedLegacy = 0
  for (const provider of providers) {
    if (liveProviderIds.has(provider.id) && mode === 'merge') {
      continue
    }
    const ok = await upsertModelFabricProvider(
      {
        id: provider.id,
        label: provider.label,
        presetId: provider.presetId,
        protocol: provider.protocol,
        baseUrl: provider.baseUrl,
        authHeaderMode: provider.authHeaderMode,
        enabled: provider.enabled,
        models: provider.models,
        failover: provider.failover,
        allowPrivateNetwork:
          mode === 'replace'
            ? (provider.allowPrivateNetwork ?? false)
            : provider.allowPrivateNetwork
      },
      target
    ).then(
      () => true,
      (err: unknown) => {
        if (isLegacySnapshotRpcError(err)) {
          return false
        }
        throw err
      }
    )
    if (ok) {
      applied += 1
    } else {
      skippedLegacy += 1
    }
  }
  return { applied, skippedLegacy }
}

/** Applies snapshot model overrides & company policy, skipping legacy hosts without `pelago.models.*`. */
export async function importSnapshotModelRegistry(
  incoming: {
    modelCatalogOverrides?: PelagoModelClassificationOverride[]
    companyModelPolicy?: PelagoModelPolicy | null
  },
  liveCatalog: { companyPolicy?: PelagoModelPolicy | null } | null,
  mode: PelagoSnapshotImportMode,
  target: PelagoOrgRpcTarget
): Promise<void> {
  if (liveCatalog === null) {
    return
  }
  const ignoreLegacy = (err: unknown) => {
    if (!isLegacySnapshotRpcError(err)) {
      throw err
    }
  }
  if (incoming.modelCatalogOverrides !== undefined) {
    await importPelagoModelOverrides(
      { mode, overrides: incoming.modelCatalogOverrides },
      target
    ).catch(ignoreLegacy)
  }
  const hasLivePolicy = Boolean(liveCatalog.companyPolicy)
  if (incoming.companyModelPolicy !== undefined) {
    const shouldWrite =
      mode === 'replace'
        ? incoming.companyModelPolicy !== null || hasLivePolicy
        : incoming.companyModelPolicy !== null && !hasLivePolicy
    if (shouldWrite) {
      await savePelagoModelPolicy(
        { scope: 'company', policy: incoming.companyModelPolicy },
        target
      ).catch(ignoreLegacy)
    }
  }
}

export function formatSnapshotImportedToast(
  t: Translate,
  summary: {
    departmentsApplied: number
    rulesApplied: number
    factsAdded: number
    providersApplied: number
    providersSkippedLegacy: number
  }
): string {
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
