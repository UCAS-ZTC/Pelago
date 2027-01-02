// RPC exporter and browser download helper for sanitized `.pelago.json` company snapshots.
import {
  PELAGO_SNAPSHOT_SCHEMA_VERSION,
  PelagoCompanySnapshotSchema,
  SnapshotEventRuleSchema,
  redactPelagoCompanySnapshot,
  scanPelagoSnapshotSecrets,
  serializePelagoCompanySnapshot,
  type PelagoCompanySnapshot,
  type PelagoSnapshotDepartment,
  type PelagoSnapshotEventRule,
  type PelagoSnapshotModelFabricProvider,
  type PelagoSnapshotModelFabricRouteGroup,
  type PelagoSnapshotSecretFinding
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import { sliceAtCodeUnitLimit } from '../../../../shared/text/surrogate-safe-text-slice'
import type { ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { listModelFabricProviders } from '@/components/settings/bots/ztc-shared/pelago-model-fabric-client'
import { fetchPelagoModelCatalog } from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import { readZtcSharedHub } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { listZtcEventRules } from '@/components/ztc-events/ztc-events-client'
import {
  exportSnapshotA2aPeersFromHost,
  exportSnapshotPipelinesFromHost
} from './pelago-company-snapshot-pipelines'
import {
  exportSnapshotTopicsAndBots,
  listLiveHostBotsForSnapshot
} from './pelago-company-snapshot-bots-topics'
import { exportSnapshotGroupMetaFromHost } from './pelago-company-snapshot-group-meta'
import { exportSnapshotSkillAudiences } from './pelago-company-snapshot-skill-audiences'
import { exportSnapshotSharedSkills } from './pelago-company-snapshot-skills'
import {
  fetchPelagoDepartmentMemory,
  fetchPelagoOrgState,
  type PelagoOrgRpcTarget
} from './pelago-org-client'

export {
  applyPelagoSnapshotImport,
  isLegacySnapshotRpcError,
  previewPelagoSnapshotImport,
  type PelagoSnapshotPreviewSummary
} from './pelago-company-snapshot-import'

const DOWNLOAD_URL_REVOKE_MS = 30_000

function isLegacyMethodError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /method_not_found|unknown method|not implemented/i.test(msg)
}

function trySanitizeEventRuleForExport(rule: ZtcEventRule): PelagoSnapshotEventRule | null {
  const checked = SnapshotEventRuleSchema.safeParse({
    id: rule.id,
    name: rule.name,
    ...(rule.description !== undefined ? { description: rule.description } : {}),
    enabled: rule.enabled,
    eventTypes: [...rule.eventTypes],
    matchMode: rule.matchMode,
    maxDepth: rule.maxDepth,
    cooldownMs: rule.cooldownMs,
    routes: rule.routes.map((route) => ({
      id: route.id,
      name: route.name,
      ...(route.when !== undefined ? { when: route.when } : {}),
      action:
        route.action.kind === 'run_command'
          ? {
              kind: 'run_command' as const,
              command: route.action.command,
              // Strip machine-local `cwd` absolute paths during export.
              ...(route.action.timeoutMs !== undefined
                ? { timeoutMs: route.action.timeoutMs }
                : {}),
              ...(route.action.emitResultEventType !== undefined
                ? { emitResultEventType: route.action.emitResultEventType }
                : {})
            }
          : route.action
    }))
  })
  return checked.success ? checked.data : null
}

export async function exportPelagoCompanySnapshotFromHost(target: PelagoOrgRpcTarget): Promise<{
  snapshot: PelagoCompanySnapshot
  findings: PelagoSnapshotSecretFinding[]
  skippedRuleCount: number
  truncatedBotsCount: number
  truncatedTopicsCount: number
  truncatedSkillsCount: number
}> {
  const [
    orgState,
    sharedHub,
    modelCatalog,
    rulesRes,
    modelFabricRes,
    snapshotPipelines,
    snapshotA2aPeers
  ] = await Promise.all([
    fetchPelagoOrgState(target),
    readZtcSharedHub(target),
    fetchPelagoModelCatalog({ includeExcluded: true }, target).catch((err: unknown) => {
      if (isLegacyMethodError(err)) {
        return null
      }
      throw err
    }),
    listZtcEventRules(target).catch((err: unknown): { rules: ZtcEventRule[] } => {
      if (isLegacyMethodError(err)) {
        return { rules: [] }
      }
      throw err
    }),
    listModelFabricProviders(target).catch((err: unknown) => {
      if (isLegacyMethodError(err)) {
        return null
      }
      throw err
    }),
    exportSnapshotPipelinesFromHost(target),
    exportSnapshotA2aPeersFromHost(target)
  ])

  const liveDepts = orgState.departments ?? []
  const [deptMemories, topicsAndBots, skillsExport, liveBots] = await Promise.all([
    Promise.all(
      liveDepts.map(async (dept) => {
        try {
          const res = await fetchPelagoDepartmentMemory(dept.deptId, target)
          return res.text.trim() ? res.text : undefined
        } catch (err) {
          if (isLegacyMethodError(err)) {
            return undefined
          }
          throw err
        }
      })
    ),
    exportSnapshotTopicsAndBots(target, sharedHub.topics ?? []),
    exportSnapshotSharedSkills(target),
    listLiveHostBotsForSnapshot(target)
  ])

  const botNameById = new Map(liveBots.map((bot) => [bot.id, bot.name]))
  const snapshotGroupMeta = await exportSnapshotGroupMetaFromHost(
    target,
    orgState.groupMeta,
    liveDepts,
    botNameById
  )
  const departments: PelagoSnapshotDepartment[] = liveDepts.map((dept, idx) => {
    const rawHeadName = dept.headBotId ? botNameById.get(dept.headBotId)?.trim() : undefined
    const headBotName = rawHeadName ? sliceAtCodeUnitLimit(rawHeadName, 48) : undefined
    return {
      deptId: dept.deptId,
      name: dept.name,
      kind: dept.kind,
      ...(dept.kindLabel !== null ? { kindLabel: dept.kindLabel } : {}),
      parentDeptId: dept.parentDeptId,
      headBotId: dept.headBotId,
      ...(headBotName ? { headBotName } : {}),
      accentToken: dept.accentToken,
      sortOrder: dept.sortOrder,
      autoSyncChannel: dept.autoSyncChannel,
      ...(dept.charter !== null ? { charter: dept.charter } : {}),
      ...(dept.modelPolicy != null ? { modelPolicy: dept.modelPolicy } : {}),
      ...(deptMemories[idx] !== undefined ? { memory: deptMemories[idx] } : {})
    }
  })

  const eventRules: PelagoSnapshotEventRule[] = []
  let skippedRuleCount = 0
  for (const rule of rulesRes.rules) {
    const clean = trySanitizeEventRuleForExport(rule)
    if (clean) {
      eventRules.push(clean)
    } else {
      skippedRuleCount += 1
    }
  }

  // Export metadata-only Model Fabric provider placeholders; API keys are NEVER exported.
  const modelFabricProviders: PelagoSnapshotModelFabricProvider[] | undefined =
    modelFabricRes && modelFabricRes.providers.length > 0
      ? modelFabricRes.providers.map((p) => ({
          id: p.id,
          label: p.label,
          presetId: p.presetId,
          protocol: p.protocol,
          baseUrl: p.baseUrl,
          authHeaderMode: p.authHeaderMode,
          enabled: p.enabled,
          requiresApiKey: p.authHeaderMode !== 'none',
          models: p.models,
          failover: p.failover,
          ...(p.keyStrategy !== undefined ? { keyStrategy: p.keyStrategy } : {}),
          ...(p.cacheAffinity !== undefined ? { cacheAffinity: p.cacheAffinity } : {}),
          ...(p.allowPrivateNetwork !== undefined
            ? { allowPrivateNetwork: p.allowPrivateNetwork }
            : {})
        }))
      : undefined
  const modelFabricRouteGroups: PelagoSnapshotModelFabricRouteGroup[] | undefined =
    modelFabricRes?.routeGroups && modelFabricRes.routeGroups.length > 0
      ? modelFabricRes.routeGroups.map((g) => ({
          id: g.id,
          label: g.label,
          strategy: g.strategy,
          ...(g.cacheAffinity !== undefined ? { cacheAffinity: g.cacheAffinity } : {}),
          targets: g.targets,
          enabled: g.enabled
        }))
      : undefined

  const d = sharedHub.defaults
  const rawSnapshot: PelagoCompanySnapshot = {
    schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
    exportedAt: Date.now(),
    ...(orgState.orgTerminology ? { orgTerminology: orgState.orgTerminology } : {}),
    governancePolicy: orgState.governancePolicy,
    defaultDelegationTimeoutMinutes: orgState.defaultDelegationTimeoutMinutes,
    chiefGroupTriage: orgState.chiefGroupTriage,
    departments,
    ...(modelCatalog ? { modelCatalogOverrides: modelCatalog.overrides } : {}),
    ...(modelCatalog?.companyPolicy !== undefined
      ? { companyModelPolicy: modelCatalog.companyPolicy }
      : {}),
    ...(modelFabricProviders ? { modelFabricProviders } : {}),
    ...(modelFabricRouteGroups ? { modelFabricRouteGroups } : {}),
    sharedSoul: sharedHub.soul,
    sharedMemory: sharedHub.memory,
    ...(topicsAndBots.sharedTopics ? { sharedTopics: topicsAndBots.sharedTopics } : {}),
    ...(skillsExport.sharedSkills ? { sharedSkills: skillsExport.sharedSkills } : {}),
    ...(topicsAndBots.bots ? { bots: topicsAndBots.bots } : {}),
    ...(snapshotGroupMeta ? { groupMeta: snapshotGroupMeta } : {}),
    // Omit machine-local `defaultSkillProjects` repo IDs/paths.
    sharedDefaults: {
      ...(d.defaultAgent !== undefined ? { defaultAgent: d.defaultAgent } : {}),
      ...(d.defaultPermissionMode !== undefined
        ? { defaultPermissionMode: d.defaultPermissionMode }
        : {}),
      ...(d.linkAllLocalProjects !== undefined
        ? { linkAllLocalProjects: d.linkAllLocalProjects }
        : {}),
      ...(d.defaultGoogleEnabled !== undefined
        ? { defaultGoogleEnabled: d.defaultGoogleEnabled }
        : {}),
      ...(d.defaultHostMcpEnabled !== undefined
        ? { defaultHostMcpEnabled: d.defaultHostMcpEnabled }
        : {}),
      ...(d.defaultInheritSharedSoul !== undefined
        ? { defaultInheritSharedSoul: d.defaultInheritSharedSoul }
        : {}),
      ...(d.defaultInheritSharedMemory !== undefined
        ? { defaultInheritSharedMemory: d.defaultInheritSharedMemory }
        : {}),
      ...(d.defaultInheritSharedSkills !== undefined
        ? { defaultInheritSharedSkills: d.defaultInheritSharedSkills }
        : {}),
      ...(d.injectTeamRoster !== undefined ? { injectTeamRoster: d.injectTeamRoster } : {}),
      ...(d.defaultWebAccessEnabled !== undefined
        ? { defaultWebAccessEnabled: d.defaultWebAccessEnabled }
        : {}),
      ...(d.webAccessAllowedDomains?.length
        ? { webAccessAllowedDomains: d.webAccessAllowedDomains }
        : {}),
      ...(d.webAccessBlockedDomains?.length
        ? { webAccessBlockedDomains: d.webAccessBlockedDomains }
        : {})
    },
    eventRules,
    ...(snapshotPipelines ? { pipelines: snapshotPipelines } : {}),
    ...(snapshotA2aPeers ? { a2aPeers: snapshotA2aPeers } : {})
  }

  const skillAudiences = exportSnapshotSkillAudiences(d.skillAudiences, rawSnapshot)
  const snapshot = PelagoCompanySnapshotSchema.parse({
    ...rawSnapshot,
    ...(skillAudiences ? { skillAudiences } : {})
  })
  return {
    snapshot,
    findings: scanPelagoSnapshotSecrets(snapshot),
    skippedRuleCount,
    truncatedBotsCount: topicsAndBots.truncatedBotsCount ?? 0,
    truncatedTopicsCount: topicsAndBots.truncatedTopicsCount ?? 0,
    truncatedSkillsCount: skillsExport.truncatedSkillsCount
  }
}

export function triggerSnapshotDownload(snapshot: PelagoCompanySnapshot, redact: boolean): void {
  const finalSnap = redact ? redactPelagoCompanySnapshot(snapshot) : snapshot
  const json = serializePelagoCompanySnapshot(finalSnap)
  const stamp = new Date(finalSnap.exportedAt).toISOString().slice(0, 10)
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `company-snapshot-${stamp}.pelago.json`
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_REVOKE_MS)
}
