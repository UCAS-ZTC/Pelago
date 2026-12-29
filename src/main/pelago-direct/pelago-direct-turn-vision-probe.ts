// Turn-start vision probe coordinator for Pelago Direct (current turn + replay image check & route-group fan-out).
import { isRootAgentJournalItem } from '../../shared/agent-session/journal/agent-session-journal-producer'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import { PELAGO_ROUTE_GROUP_PROVIDER_ID } from '../../shared/model-fabric/model-fabric-schemas'
import type { ModelFabricIrPart } from '../model-fabric/model-fabric-ir-types'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import type { AgentSessionJournalReads } from '../native-chat/agent-session-journal/journal-reads'
import {
  isCompactionCheckpointApplicable,
  loadSessionCompactionCheckpoint
} from './pelago-direct-compaction-checkpoint-store'
import {
  resolveDirectModelImageInput,
  resolveDirectModelImageInputFromSnapshot
} from './pelago-direct-image-input'
import { resolveDirectModelSupportsVision } from './pelago-direct-vision-gate'
import { probeModelVision, type VisionProbeOutcome } from './pelago-direct-vision-probe'

export const MAX_ROUTE_GROUP_VISION_PROBES = 4

export const VISION_PROBE_CHECKING_NOTICE = 'Checking if this model can read images...'
export const VISION_PROBE_UNSUPPORTED_NOTICE =
  'This model cannot read images, so a text description was used instead. You can switch to a model that supports images.'

type TurnJournalReads = Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems'> &
  Partial<Pick<AgentSessionJournalReads, 'cursor'>>

async function hasReplayableHistoryImages(args: {
  reads: TurnJournalReads
  sessionId: string
  compactionStorageRoot?: string
  skipItemIds?: ReadonlySet<string>
  signal: AbortSignal
}): Promise<boolean> {
  try {
    const beforeEpoch = (await args.reads.cursor?.())?.epoch
    const floor = await args.reads.contextFloor()
    const floorSeq = floor && (!beforeEpoch || floor.epoch === beforeEpoch) ? floor.sequence : 0
    const floorKey = floorSeq > 0 && floor ? `${floor.epoch}:${floor.sequence}` : '0'
    const rawCk = args.sessionId
      ? await loadSessionCompactionCheckpoint(args.sessionId, args.compactionStorageRoot)
      : null
    const checkpoint = isCompactionCheckpointApplicable(rawCk, {
      floorKey,
      floorSeq,
      epoch: beforeEpoch
    })
      ? rawCk
      : null
    let found = false
    await args.reads.visitItems(
      { kinds: ['message'], signal: args.signal },
      (_itemId, sequence, body, _attribution, item) => {
        if (found) {
          return
        }
        if (floorSeq > 0 && sequence <= floorSeq) {
          return
        }
        if (checkpoint && sequence <= checkpoint.throughSequence) {
          return
        }
        if (args.skipItemIds?.has(item.itemId) || !isRootAgentJournalItem(item)) {
          return
        }
        if (
          body.kind !== 'message' ||
          body.role !== 'user' ||
          body.command !== undefined ||
          body.state === 'running'
        ) {
          return
        }
        if (body.blocks.some((b) => b.type === 'image-ref')) {
          found = true
        }
      }
    )
    return found
  } catch {
    return false
  }
}

async function resolveTargetsToProbe(
  selection: ModelFabricSelectionRef,
  store: ModelFabricRuntimeService['store']
): Promise<ModelFabricSelectionRef[]> {
  if (selection.providerId !== PELAGO_ROUTE_GROUP_PROVIDER_ID) {
    return [selection]
  }
  const snapshot = await store.listProviders()
  const group = snapshot.routeGroups?.find((g) => g.id === selection.modelId && g.enabled)
  if (!group || group.targets.length === 0) {
    return []
  }
  const seen = new Set<string>()
  const targets: ModelFabricSelectionRef[] = []
  for (const target of group.targets) {
    if (target.enabled === false) {
      continue
    }
    const provider = snapshot.providers.find((p) => p.id === target.providerId && p.enabled)
    if (!provider) {
      continue
    }
    const folded = target.modelId.trim().toLowerCase()
    const entry = provider.models.find((m) => m.id.trim().toLowerCase() === folded)
    if (entry?.enabled === false) {
      continue
    }
    const dedupeKey = `${target.providerId}\0${folded}`
    if (seen.has(dedupeKey)) {
      continue
    }
    const targetVerdict = resolveDirectModelImageInputFromSnapshot(
      { providerId: target.providerId, modelId: target.modelId },
      snapshot
    )
    if (targetVerdict !== 'unknown') {
      continue
    }
    seen.add(dedupeKey)
    targets.push({ providerId: target.providerId, modelId: target.modelId })
    if (targets.length >= MAX_ROUTE_GROUP_VISION_PROBES) {
      break
    }
  }
  return targets
}

/**
 * Resolves `supportsVision` at turn start. Only when this turn or history replay actually includes
 * image(s) AND the active model's tri-state is `'unknown'`, runs an on-demand vision probe first
 * so confirmed vision models receive real images in this same turn.
 */
export async function resolveDirectTurnSupportsVisionWithProbe(input: {
  selection: ModelFabricSelectionRef
  modelFabricService: Pick<ModelFabricRuntimeService, 'store'> &
    Partial<Pick<ModelFabricRuntimeService, 'completeIrText'>>
  userParts: readonly ModelFabricIrPart[]
  replayImageLimit: number
  reads: () => TurnJournalReads
  sessionId: string
  compactionStorageRoot?: string
  skipItemIds?: ReadonlySet<string>
  botId?: string
  signal: AbortSignal
  emitNotice?: (text: string, presentation?: 'turn-notice' | 'compaction') => void
  timeoutMs?: number
}): Promise<boolean> {
  const { selection, modelFabricService } = input
  const store = modelFabricService.store
  const triState = await resolveDirectModelImageInput(selection, store)
  if (triState !== 'unknown') {
    return resolveDirectModelSupportsVision(selection, store)
  }
  const hasCurrentImages = input.userParts.some((part) => part.kind === 'image')
  const hasImages =
    hasCurrentImages ||
    (input.replayImageLimit > 0 &&
      (await hasReplayableHistoryImages({
        reads: input.reads(),
        sessionId: input.sessionId,
        compactionStorageRoot: input.compactionStorageRoot,
        skipItemIds: input.skipItemIds,
        signal: input.signal
      })))
  if (!hasImages || !modelFabricService.completeIrText || !store || input.signal.aborted) {
    return false
  }
  const targetsToProbe = await resolveTargetsToProbe(selection, store).catch(() => [])
  if (targetsToProbe.length === 0) {
    return resolveDirectModelSupportsVision(selection, store)
  }

  input.emitNotice?.(VISION_PROBE_CHECKING_NOTICE)
  const outcomes: VisionProbeOutcome[] = await Promise.all(
    targetsToProbe.map((target) =>
      probeModelVision({
        providerId: target.providerId,
        modelId: target.modelId,
        botId: input.botId,
        completeIrText: modelFabricService.completeIrText!,
        store,
        signal: input.signal,
        ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {})
      })
    )
  )
  const supportsVision = await resolveDirectModelSupportsVision(selection, store)
  if (!supportsVision && !input.signal.aborted && outcomes.includes('unsupported')) {
    input.emitNotice?.(VISION_PROBE_UNSUPPORTED_NOTICE)
  }
  return supportsVision
}
