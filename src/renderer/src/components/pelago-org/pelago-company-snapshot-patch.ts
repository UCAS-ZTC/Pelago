// Shared patch, topological sort, and add-before-forget memory sync primitives for `.pelago.json` import.
import { parseBotMemoryFacts } from '../../../../shared/bot-memory-lines'
import type {
  PelagoSnapshotDepartment,
  PelagoSnapshotImportMode,
  PelagoSnapshotSharedDefaults
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import {
  DEFAULT_ZTC_SHARED_BOT_DEFAULTS,
  type ZtcSharedBotDefaults
} from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import {
  importPelagoModelOverrides,
  savePelagoModelPolicy
} from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import type {
  PelagoModelClassificationOverride,
  PelagoModelPolicy
} from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  addZtcSharedMemory,
  forgetZtcSharedMemory
} from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { isLegacySnapshotRpcError } from './pelago-company-snapshot-fabric-import'
export {
  importSnapshotModelFabricProviders,
  importSnapshotModelFabricRouteGroups,
  isLegacySnapshotRpcError
} from './pelago-company-snapshot-fabric-import'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

const SNAPSHOT_BOOLEAN_DEFAULT_KEYS = [
  'linkAllLocalProjects',
  'defaultGoogleEnabled',
  'defaultHostMcpEnabled',
  'defaultInheritSharedSoul',
  'defaultInheritSharedMemory',
  'defaultInheritSharedSkills',
  'injectTeamRoster',
  'defaultWebAccessEnabled'
] as const

type SnapshotBooleanDefaultKey = (typeof SNAPSHOT_BOOLEAN_DEFAULT_KEYS)[number]

/**
 * Returns default keys that are actively customized on the live host.
 * Boolean defaults are always normalized to factory values on live hosts, so they only count as
 * customized when they differ from `DEFAULT_ZTC_SHARED_BOT_DEFAULTS`.
 */
export function readDefinedDefaultKeys(defaults: ZtcSharedBotDefaults): Set<string> {
  const customized = new Set<string>()
  const factory = DEFAULT_ZTC_SHARED_BOT_DEFAULTS as Record<string, unknown>
  for (const [key, val] of Object.entries(defaults)) {
    if (val === undefined || val === null) {
      continue
    }
    if (typeof val === 'boolean' && key in factory) {
      if (val !== factory[key]) {
        customized.add(key)
      }
      continue
    }
    if (Array.isArray(val) && Array.isArray(factory[key])) {
      if (val.length > 0) {
        customized.add(key)
      }
      continue
    }
    customized.add(key)
  }
  return customized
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
  const customized = readDefinedDefaultKeys(live)
  const patch: PelagoSnapshotSharedDefaults = {
    ...(incoming.defaultAgent !== undefined &&
    incoming.defaultAgent !== null &&
    !customized.has('defaultAgent')
      ? { defaultAgent: incoming.defaultAgent }
      : {}),
    ...(incoming.defaultPermissionMode !== undefined &&
    incoming.defaultPermissionMode !== null &&
    !customized.has('defaultPermissionMode')
      ? { defaultPermissionMode: incoming.defaultPermissionMode }
      : {})
  }
  for (const key of SNAPSHOT_BOOLEAN_DEFAULT_KEYS) {
    const nextVal = incoming[key]
    if (
      nextVal !== undefined &&
      !customized.has(key) &&
      nextVal !== DEFAULT_ZTC_SHARED_BOT_DEFAULTS[key]
    ) {
      ;(patch as Record<SnapshotBooleanDefaultKey, boolean>)[key] = nextVal
    }
  }
  if (incoming.webAccessAllowedDomains?.length && !customized.has('webAccessAllowedDomains')) {
    patch.webAccessAllowedDomains = incoming.webAccessAllowedDomains
  }
  if (incoming.webAccessBlockedDomains?.length && !customized.has('webAccessBlockedDomains')) {
    patch.webAccessBlockedDomains = incoming.webAccessBlockedDomains
  }
  return patch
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

export {
  formatSnapshotImportedToast,
  type SnapshotImportToastSummary
} from './pelago-company-snapshot-merge-helpers'

export type SnapshotExportTruncationCounts = {
  truncatedBotsCount?: number
  truncatedTopicsCount?: number
  truncatedSkillsCount?: number
}

export function formatSnapshotExportToasts(
  t: (key: string, fallback: string, vars?: Record<string, string | number>) => string,
  redacted: boolean,
  skippedRuleCount: number,
  truncation?: SnapshotExportTruncationCounts
): { success: string; warning?: string } {
  const success = redacted
    ? t('pelago.snapshot.exportedRedactedToast', 'Exported redacted .pelago.json snapshot.')
    : t('pelago.snapshot.exportedToast', 'Exported clean .pelago.json snapshot.')
  const warnings: string[] = []
  if (skippedRuleCount > 0) {
    warnings.push(
      t(
        'pelago.snapshot.skippedLegacyRulesToast',
        'Skipped {{count}} incompatible legacy event rule(s) during export.',
        { count: skippedRuleCount }
      )
    )
  }
  const truncatedBots = truncation?.truncatedBotsCount ?? 0
  const truncatedTopics = truncation?.truncatedTopicsCount ?? 0
  const truncatedSkills = truncation?.truncatedSkillsCount ?? 0
  if (truncatedBots > 0 || truncatedTopics > 0 || truncatedSkills > 0) {
    const parts = [
      ...(truncatedBots > 0
        ? [t('pelago.snapshot.truncatedBots', '{{count}} employee(s)', { count: truncatedBots })]
        : []),
      ...(truncatedTopics > 0
        ? [t('pelago.snapshot.truncatedTopics', '{{count}} topic(s)', { count: truncatedTopics })]
        : []),
      ...(truncatedSkills > 0
        ? [
            t('pelago.snapshot.truncatedSkills', '{{count}} shared skill file(s)', {
              count: truncatedSkills
            })
          ]
        : [])
    ]
    warnings.push(
      t(
        'pelago.snapshot.truncatedExportToast',
        'Snapshot export hit size caps and omitted {{items}}.',
        { items: parts.join(', ') }
      )
    )
  }
  return { success, ...(warnings.length > 0 ? { warning: warnings.join(' ') } : {}) }
}
