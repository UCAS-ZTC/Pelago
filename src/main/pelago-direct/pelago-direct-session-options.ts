// Option normalization & effort synchronization helpers for Pelago Direct sessions.
import type { AgentSessionImageInputSupport } from '../../shared/agent-session/options/protocol/agent-session-options-result'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import { PELAGO_ROUTE_GROUP_PROVIDER_ID } from '../../shared/model-fabric/model-fabric-schemas'
import { getHostModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import { resolveDirectModelImageInput } from './pelago-direct-image-input'
import {
  formatPelagoDirectModelOptionId,
  inferPelagoDirectModelEfforts,
  listPelagoDirectModelOptions,
  parsePelagoDirectModelOptionId,
  resolvePelagoDirectSelection
} from './pelago-direct-model-catalog'
import type { PelagoDirectInteractionMode } from './pelago-direct-tool-definitions'

/** Returns a compatible effort level for `modelId`, or `undefined` when the target model does not support reasoning effort. */
export function sanitizePelagoDirectEffortForModel(
  modelId: string,
  effort: string | undefined,
  providerId?: string
): string | undefined {
  const trimmed = effort?.trim().toLowerCase()
  if (!trimmed || providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
    return undefined
  }
  const { efforts } = inferPelagoDirectModelEfforts(modelId)
  if (efforts.length === 0) {
    return undefined
  }
  if (efforts.some((choice) => choice.value === trimmed)) {
    return trimmed
  }
  if ((trimmed === 'max' || trimmed === 'xhigh') && efforts.some((choice) => choice.value === 'high')) {
    return 'high'
  }
  return undefined
}

/** Synchronizes `selected.get('effort')` against `modelOption`, clearing or clamping incompatible values. */
export function syncPelagoDirectSelectedEffort(
  selected: Map<string, string>,
  modelOption: string | undefined
): void {
  const curEffort = selected.get('effort')
  if (!curEffort) {
    return
  }
  const parsed = parsePelagoDirectModelOptionId(modelOption)
  const next = parsed
    ? sanitizePelagoDirectEffortForModel(parsed.modelId, curEffort, parsed.providerId)
    : undefined
  if (next) {
    selected.set('effort', next)
  } else {
    selected.delete('effort')
  }
}

/** Normalizes a raw interaction mode string into a valid `PelagoDirectInteractionMode`. */
export function normalizePelagoDirectInteractionMode(
  raw: string | undefined
): PelagoDirectInteractionMode {
  if (raw === 'plan') {
    return 'plan'
  }
  if (raw === 'ask') {
    return 'ask'
  }
  return 'default'
}

/** Applies a session option update (`model`, `effort`, `interactionMode`, etc.) and keeps `effort` model-compatible. */
export function applyPelagoDirectOption(
  selected: Map<string, string>,
  key: string,
  value: string
): Readonly<Record<string, string>> {
  const trimmed = value.trim()
  if (trimmed) {
    selected.set(
      key,
      key === 'interactionMode' ? normalizePelagoDirectInteractionMode(trimmed) : trimmed
    )
  } else {
    selected.delete(key)
  }
  if (key === 'model' || (key === 'effort' && trimmed)) {
    syncPelagoDirectSelectedEffort(selected, selected.get('model'))
  }
  return Object.fromEntries(selected)
}

/** Resolves & syncs `model`, `interactionMode`, and model-compatible `effort` right before dispatching a turn. */
export function resolveAndSyncDirectDispatchOptions(
  selected: Map<string, string>,
  resolvedSelection: ModelFabricSelectionRef | null,
  executionOptions?: { interactionMode?: PelagoDirectInteractionMode; effort?: string },
  savedInteractionMode?: string
): { interactionMode: PelagoDirectInteractionMode; effort: string | undefined } {
  const interactionMode = normalizePelagoDirectInteractionMode(
    executionOptions?.interactionMode ??
      selected.get('interactionMode') ??
      savedInteractionMode
  )
  const rawEffort = (executionOptions?.effort ?? selected.get('effort'))?.trim() || undefined
  const effort = resolvedSelection
    ? sanitizePelagoDirectEffortForModel(
        resolvedSelection.modelId,
        rawEffort,
        resolvedSelection.providerId
      )
    : undefined
  if (resolvedSelection) {
    selected.set(
      'model',
      formatPelagoDirectModelOptionId(resolvedSelection.providerId, resolvedSelection.modelId)
    )
  }
  selected.set('interactionMode', interactionMode)
  if (effort) {
    selected.set('effort', effort)
  } else {
    selected.delete('effort')
  }
  return { interactionMode, effort }
}

/** Reads live Pelago Direct session options along with the active model's tri-state image input support. */
export async function readPelagoDirectLiveOptions(
  session: {
    selected: ReadonlyMap<string, string>
    modelChoice: (record: AgentSessionRecord | null) => {
      explicitUserModelOption?: string
      savedModelOption?: string
    }
    deps: {
      readRecord: () => AgentSessionRecord | null
      readBot: () => Bot | null
    }
  },
  globalDefaultModelFabric?: ModelFabricSelectionRef | null
): Promise<{
  current: Record<string, string>
  models: Awaited<ReturnType<typeof listPelagoDirectModelOptions>>['models']
  imageInput: AgentSessionImageInputSupport
}> {
  const record = session.deps.readRecord()
  const bot = session.deps.readBot()
  const [{ models }, resolved] = await Promise.all([
    listPelagoDirectModelOptions(globalDefaultModelFabric),
    resolvePelagoDirectSelection({
      ...session.modelChoice(record),
      recordModelFabric: record?.modelFabric,
      botModelFabric: bot?.modelFabric,
      globalDefaultModelFabric: globalDefaultModelFabric ?? null
    })
  ])
  const imageInput = await resolveDirectModelImageInput(
    resolved?.selection,
    getHostModelFabricProviderStore()
  )
  return { current: Object.fromEntries(session.selected), models, imageInput }
}
