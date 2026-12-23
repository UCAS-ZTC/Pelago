// Live-turn multimodal tool-result image cap & HTTP 400/422 non-vision model fallback helpers (R2-2).
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'
import {
  isContextWindowOverflowError,
  isUnsupportedToolsError
} from './pelago-direct-error-recovery'

const MAX_LIVE_TURN_TOOL_IMAGES = 2

/** Keeps at most the 2 most recent tool-result screenshots in a live turn, preserving older text outputs. */
export function capRecentToolResultImages(messages: ModelFabricIrMessage[]): void {
  const refs: { msgIdx: number; partIdx: number }[] = []
  for (let m = 0; m < messages.length; m += 1) {
    const parts = messages[m]!.parts
    for (let p = 0; p < parts.length; p += 1) {
      const part = parts[p]!
      if (part.kind === 'tool_result' && part.images && part.images.length > 0) {
        refs.push({ msgIdx: m, partIdx: p })
      }
    }
  }
  if (refs.length <= MAX_LIVE_TURN_TOOL_IMAGES) {
    return
  }
  const toStrip = refs.slice(0, refs.length - MAX_LIVE_TURN_TOOL_IMAGES)
  for (const { msgIdx, partIdx } of toStrip) {
    const part = messages[msgIdx]!.parts[partIdx]!
    if (part.kind === 'tool_result') {
      const { images: _dropped, ...rest } = part
      messages[msgIdx]!.parts[partIdx] = {
        ...rest,
        text: `${rest.text}\n[older screenshot omitted to keep context compact]`
      }
    }
  }
}

/** Strips all `tool_result.images` when a text-only or incompatible upstream model rejects multimodal tool outputs. */
export function stripAllToolResultImages(messages: ModelFabricIrMessage[]): boolean {
  let stripped = false
  for (const msg of messages) {
    for (let i = 0; i < msg.parts.length; i += 1) {
      const part = msg.parts[i]!
      if (part.kind === 'tool_result' && part.images && part.images.length > 0) {
        const { images: _dropped, ...rest } = part
        msg.parts[i] = {
          ...rest,
          text: `${rest.text}\n[screenshot omitted: active model does not support images in tool results]`
        }
        stripped = true
      }
    }
  }
  return stripped
}

/** Returns true when an upstream stream error is likely a 400/422 rejection of multimodal tool-result images. */
export function isLikelyUnsupportedToolImageError(error: unknown): boolean {
  if (isUnsupportedToolsError(error) || isContextWindowOverflowError(error)) {
    return false
  }
  const status =
    error &&
    typeof error === 'object' &&
    'status' in error &&
    typeof (error as { status?: unknown }).status === 'number'
      ? (error as { status: number }).status
      : null
  if (status === 400 || status === 422) {
    return true
  }
  const msg = error instanceof Error ? error.message : String(error)
  return /\b(?:400|422|INVALID_ARGUMENT|image|multimodal|vision|unsupported)\b/i.test(msg)
}
