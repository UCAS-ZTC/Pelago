// Dual-point fail-closed `supportsVision` gate for tool results & historical IR replay (W1-02).
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricModelEntry
} from '../../shared/model-fabric/model-fabric-schemas'
import { classifyModelBuiltin } from '../../shared/ztc-bots/pelago-model-registry-defaults'
import type {
  ModelFabricIrImagePart,
  ModelFabricIrMessage,
  ModelFabricIrPart
} from '../model-fabric/model-fabric-ir-types'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import { getCachedProbedModelVision } from './pelago-direct-vision-probe-cache'

export const KNOWN_TEXT_ONLY_MODEL_RE =
  /(?:^|[/:-])(?:deepseek-(?:chat|reasoner|r1|v3)|.*coder|.*codex|o3-mini)(?:$|[/:-])/i

export const EXPLICIT_VL_NAME_RE =
  /(?:\b(?:vision|llava|bakllava|pixtral|moondream|minicpm-v|internvl)\b|(?:qwen|glm|yi|llama\d*)[-_ .a-z0-9]*vl\b)/i

/**
 * Synchronous fail-closed vision capability check for a single model entry.
 * Returns `true` ONLY when vision support is explicitly confirmed; unknown models fail closed (`false`).
 */
export function isModelEntryConfirmedVision(
  modelId: string,
  entry?: Pick<ModelFabricModelEntry, 'supportsVision' | 'specialties'> | null
): boolean {
  if (entry?.supportsVision === false) {
    return false
  }
  if (entry?.supportsVision === true) {
    return true
  }
  if (entry?.specialties?.includes('vision')) {
    return true
  }
  const trimmed = modelId.trim()
  if (!trimmed || KNOWN_TEXT_ONLY_MODEL_RE.test(trimmed)) {
    return false
  }
  const builtin = classifyModelBuiltin('pelago-direct', trimmed)
  if (builtin.matchedBuiltin && builtin.specialties.includes('vision')) {
    return true
  }
  return EXPLICIT_VL_NAME_RE.test(trimmed)
}

/**
 * Resolves `supportsVision` for the active Model Routing Center selection with strict fail-closed semantics:
 * - Explicit `supportsVision` boolean overrides store lookup.
 * - Route groups require EVERY enabled target to confirm vision support.
 * - Unlisted, unknown, or unreadable store states fail closed (`false`).
 */
export async function resolveDirectModelSupportsVision(
  selection?: ModelFabricSelectionRef | null,
  store?: Pick<ModelFabricRuntimeService['store'], 'listProviders'>,
  explicitSupportsVision?: boolean
): Promise<boolean> {
  if (explicitSupportsVision !== undefined) {
    return explicitSupportsVision === true
  }
  if (!selection?.modelId?.trim()) {
    return false
  }
  if (!store) {
    return isModelEntryConfirmedVision(selection.modelId)
  }
  try {
    const snapshot = await store.listProviders()
    if (selection.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
      const group = snapshot.routeGroups?.find((g) => g.id === selection.modelId && g.enabled)
      if (!group || group.targets.length === 0) {
        return false
      }
      let checked = 0
      for (const target of group.targets) {
        if (target.enabled === false) {
          continue
        }
        const prov = snapshot.providers.find((p) => p.id === target.providerId && p.enabled)
        if (!prov) {
          continue
        }
        const lower = target.modelId.trim().toLowerCase()
        const entry = prov.models.find((m) => m.id.trim().toLowerCase() === lower)
        if (entry?.enabled === false) {
          continue
        }
        checked += 1
        const cached =
          entry?.supportsVision === undefined
            ? getCachedProbedModelVision(prov.id, target.modelId, prov.updatedAt)
            : undefined
        const effectiveEntry =
          cached !== undefined ? { ...entry, supportsVision: cached } : entry
        if (!isModelEntryConfirmedVision(target.modelId, effectiveEntry)) {
          return false
        }
      }
      return checked > 0
    }
    const provider = snapshot.providers.find((p) => p.id === selection.providerId)
    if (provider) {
      const lower = selection.modelId.trim().toLowerCase()
      const entry = provider.models.find((m) => m.id.trim().toLowerCase() === lower)
      const cached =
        entry?.supportsVision === undefined
          ? getCachedProbedModelVision(provider.id, selection.modelId, provider.updatedAt)
          : undefined
      const effectiveEntry =
        cached !== undefined ? { ...entry, supportsVision: cached } : entry
      return isModelEntryConfirmedVision(selection.modelId, effectiveEntry)
    }
    return isModelEntryConfirmedVision(selection.modelId)
  } catch {
    return false
  }
}

/** Returns a fail-closed refusal/downgrade explanation whenever `supportsVision !== true`. */
export function visionToolBlockReason(
  toolName: string,
  supportsVision: boolean | undefined
): string | null {
  if (supportsVision === true) {
    return null
  }
  const capabilityNote =
    supportsVision === false
      ? 'The active model does not support image input (supportsVision=false).'
      : 'The active model is not confirmed to support image input (fail-closed vision gate).'
  if (toolName === 'browser_screenshot') {
    return `${capabilityNote} Do not retry browser_screenshot; use browser_snapshot or DOM/text inspection tools instead.`
  }
  return `${capabilityNote} Image output from ${toolName} was downgraded to a text placeholder; use text/DOM tools or switch to a vision-capable model in Model Routing Center.`
}

function summarizeImageMediaTypes(images: readonly ModelFabricIrImagePart[]): string {
  const unique = [...new Set(images.map((img) => img.mediaType || 'image'))]
  return `${images.length} ${unique.join('/')}`
}

export function formatDowngradedImagePlaceholder(
  mediaType: string | undefined,
  supportsVision: boolean | undefined,
  sourceHint?: string
): string {
  const reason =
    supportsVision === false
      ? 'active model does not support image input'
      : 'active model is not confirmed to support image input'
  const label = mediaType ? `Image (${mediaType})` : 'Image'
  const source = sourceHint ? ` from ${sourceHint}` : ''
  return `[${label}${source} omitted: ${reason}; switch to a vision-capable model in Model Routing Center or use DOM/text tools.]`
}

/**
 * Point 1 (Tool Result Gate): Strips image blocks from a tool result when `supportsVision !== true`,
 * appending an informative text placeholder so text-only models never receive raw image payloads.
 */
export function gateToolResultImagesForVision<
  T extends { text: string; images?: readonly ModelFabricIrImagePart[] }
>(
  output: T,
  supportsVision: boolean | undefined,
  toolName: string
): T {
  if (supportsVision === true || !output.images || output.images.length === 0) {
    return output
  }
  const reason = visionToolBlockReason(toolName, supportsVision) ?? 'active model does not support image input.'
  const placeholder = `[Image output omitted (${summarizeImageMediaTypes(output.images)}): ${reason}]`
  const { images: _dropped, ...rest } = output
  return {
    ...rest,
    text: output.text ? `${output.text}\n${placeholder}` : placeholder
  } as T
}

/**
 * Point 2 (History / IR Replay Gate): Downgrades every `image` part and `tool_result.images` block
 * across IR messages to informative text placeholders whenever `supportsVision !== true`.
 * Prevents HTTP 400 crashes after mid-session switches from a vision model to a text-only model.
 */
export function downgradeIrMessagesForVisionCapability(
  messages: ModelFabricIrMessage[],
  supportsVision: boolean | undefined
): { downgradedImages: number } {
  if (supportsVision === true) {
    return { downgradedImages: 0 }
  }
  let downgradedImages = 0
  for (const msg of messages) {
    const nextParts: ModelFabricIrPart[] = []
    let msgChanged = false
    for (const part of msg.parts) {
      if (part.kind === 'image') {
        downgradedImages += 1
        msgChanged = true
        nextParts.push({
          kind: 'text',
          text: formatDowngradedImagePlaceholder(part.mediaType, supportsVision)
        })
        continue
      }
      if (part.kind === 'tool_result' && part.images && part.images.length > 0) {
        downgradedImages += part.images.length
        msgChanged = true
        const { images: dropped, ...rest } = part
        const placeholder = formatDowngradedImagePlaceholder(
          summarizeImageMediaTypes(dropped),
          supportsVision,
          part.name
        )
        nextParts.push({
          ...rest,
          text: rest.text ? `${rest.text}\n${placeholder}` : placeholder
        })
        continue
      }
      nextParts.push(part)
    }
    if (msgChanged) {
      msg.parts = nextParts
    }
  }
  return { downgradedImages }
}
