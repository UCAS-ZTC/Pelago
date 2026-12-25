// Parallel live-host state loader for `.pelago.json` preview and import.
import {
  fetchPelagoA2aStatus,
  isLegacyA2aRpcError
} from '@/components/pelago-a2a/pelago-a2a-client'
import {
  isLegacyPipelinesRpcError,
  listPelagoPipelines
} from '@/components/pelago-pipelines/pelago-pipelines-client'
import { listModelFabricProviders } from '@/components/settings/bots/ztc-shared/pelago-model-fabric-client'
import { fetchPelagoModelCatalog } from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import { readZtcSharedHub } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { listZtcEventRules } from '@/components/ztc-events/ztc-events-client'
import type { ModelFabricProvider } from '../../../../shared/model-fabric/model-fabric-schemas'
import type { SnapshotLiveModelFabricProviderSummary } from '../../../../shared/ztc-bots/pelago-company-snapshot-diff-v2'
import type { ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { listLiveHostBotsForSnapshot } from './pelago-company-snapshot-bots-topics'
import { isLegacySnapshotRpcError } from './pelago-company-snapshot-patch'
import { exportSnapshotSharedSkills } from './pelago-company-snapshot-skills'
import { fetchPelagoOrgState, type PelagoOrgRpcTarget } from './pelago-org-client'

/** Projects live Model Fabric provider records into minimal endpoint/key-binding summaries for diff & import checks. */
export function summarizeLiveModelFabricProviders(
  providers: readonly ModelFabricProvider[] | undefined
): SnapshotLiveModelFabricProviderSummary[] {
  if (!providers || providers.length === 0) {
    return []
  }
  return providers.map((provider) => ({
    id: provider.id,
    label: provider.label,
    baseUrl: provider.baseUrl,
    protocol: provider.protocol,
    authHeaderMode: provider.authHeaderMode,
    allowPrivateNetwork: provider.allowPrivateNetwork === true,
    hasKeys: Array.isArray(provider.keys) && provider.keys.length > 0
  }))
}

function ignoreLegacySnapshotRead<T>(fallback: T, extraCheck?: (err: unknown) => boolean) {
  return (err: unknown): T => {
    if (isLegacySnapshotRpcError(err) || extraCheck?.(err)) {
      return fallback
    }
    throw err
  }
}

export async function fetchLiveSnapshotState(target: PelagoOrgRpcTarget) {
  const [
    orgState,
    sharedHub,
    modelCatalog,
    rulesRes,
    modelFabricRes,
    pipelinesRes,
    a2aRes,
    liveBots,
    skillsExport
  ] = await Promise.all([
    fetchPelagoOrgState(target),
    readZtcSharedHub(target),
    fetchPelagoModelCatalog({ includeExcluded: true }, target).catch(ignoreLegacySnapshotRead(null)),
    listZtcEventRules(target).catch(
      ignoreLegacySnapshotRead<{ rules: ZtcEventRule[] }>({ rules: [] })
    ),
    listModelFabricProviders(target).catch(ignoreLegacySnapshotRead(null)),
    listPelagoPipelines(target, false).catch(
      ignoreLegacySnapshotRead({ pipelines: [] }, isLegacyPipelinesRpcError)
    ),
    target.kind === 'environment'
      ? Promise.resolve(null)
      : fetchPelagoA2aStatus(target).catch(ignoreLegacySnapshotRead(null, isLegacyA2aRpcError)),
    listLiveHostBotsForSnapshot(target),
    exportSnapshotSharedSkills(target).catch(() => ({
      sharedSkills: undefined,
      truncatedSkillsCount: 0
    }))
  ])
  return {
    orgState,
    sharedHub,
    modelCatalog,
    rulesRes,
    modelFabricRes,
    liveProviderSummaries: summarizeLiveModelFabricProviders(modelFabricRes?.providers),
    pipelinesRes,
    a2aRes,
    liveBots,
    liveSharedSkills: skillsExport.sharedSkills ?? []
  }
}
