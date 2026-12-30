// The tier a model has in the owner's list.
import type { BotAgent } from '../../../shared/bot-types'
import { resolveModelClassification } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type {
  PelagoModelCatalogEntry,
  PelagoModelTier
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { buildPelagoModelCatalog } from './pelago-model-catalog-aggregator'
import { readModelCatalogOverrides } from './pelago-model-registry-store'

type ModelOfAgent = { agent: BotAgent; providerId?: string; model?: string }

export function tierOfModel(
  target: ModelOfAgent,
  allEntries: readonly PelagoModelCatalogEntry[],
  overrides: Awaited<ReturnType<typeof readModelCatalogOverrides>>
): PelagoModelTier | undefined {
  if (!target.model) {
    return undefined
  }
  const needle = target.model.toLowerCase()
  const hit = allEntries.find(
    (e) =>
      (e.providerId ?? undefined) === (target.providerId ?? undefined) &&
      (e.agent === target.agent || Boolean(e.compatibleAgents?.includes(target.agent))) &&
      e.modelId.toLowerCase() === needle
  )
  return (
    hit?.tier ??
    resolveModelClassification(target.agent, target.model, overrides, target.providerId).tier
  )
}

/** The tier of one model as the owner's list has it; `undefined` when the model is not known. */
export async function readModelTier(
  runtime: OrcaRuntimeService,
  target: ModelOfAgent
): Promise<PelagoModelTier | undefined> {
  if (!target.model) {
    return undefined
  }
  const [catalog, overrides] = await Promise.all([
    buildPelagoModelCatalog(runtime, { includeExcluded: true }),
    readModelCatalogOverrides().catch(() => [])
  ])
  return tierOfModel(target, catalog.entries, overrides)
}
