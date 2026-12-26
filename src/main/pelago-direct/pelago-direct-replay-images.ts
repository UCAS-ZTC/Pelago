// Bounded multi-turn recent user image replay helper for Pelago Direct journal replay.
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { isRootAgentJournalItem } from '../../shared/agent-session/journal/agent-session-journal-producer'
import type { NativeChatImageRefBlock } from '../../shared/native-chat/native-chat-types'
import type { ModelFabricIrMessage, ModelFabricIrPart } from '../model-fabric/model-fabric-ir-types'
import type { SessionUploadClaimChecker } from './pelago-direct-attachment-files'
import { resolveDirectUserMessageParts } from './pelago-direct-attachments'
import { formatDowngradedImagePlaceholder } from './pelago-direct-vision-gate'

export const DEFAULT_MAX_REPLAY_IMAGES = 2
export const DEFAULT_MAX_REPLAY_IMAGE_BYTES = 4 * 1024 * 1024

export type DirectJournalImageReplayOptions = {
  launchDirectory: string
  actsForOwner: boolean
  attachmentStoreRoot?: string | null
  isUploadClaimed?: SessionUploadClaimChecker
  maxImages?: number
  maxTotalImageBytes?: number
  supportsVision?: boolean
  signal?: AbortSignal
}

/**
 * Re-attaches up to `maxImages` (default 2) recent user image-ref attachments from kept journal
 * turns onto the corresponding replayed user IR messages so follow-up questions can still see
 * recently sent screenshots without blowing up context budgets.
 */
export async function hydrateRecentReplayImages(args: {
  items: readonly Pick<AgentJournalRenderItem, 'itemId' | 'body' | 'agentId'>[]
  messages: ModelFabricIrMessage[]
  skipItemIds?: ReadonlySet<string>
  imageReplay: DirectJournalImageReplayOptions
}): Promise<void> {
  const maxImages = Math.max(0, Math.min(4, args.imageReplay.maxImages ?? DEFAULT_MAX_REPLAY_IMAGES))
  if (maxImages === 0 || args.messages.length === 0) {
    return
  }
  const maxTotalBytes = Math.max(
    64 * 1024,
    args.imageReplay.maxTotalImageBytes ?? DEFAULT_MAX_REPLAY_IMAGE_BYTES
  )
  const signal = args.imageReplay.signal ?? new AbortController().signal

  // Collect image-ref blocks from recent root user messages (newest first).
  const recentRefs: NativeChatImageRefBlock[] = []
  for (let i = args.items.length - 1; i >= 0 && recentRefs.length < maxImages; i -= 1) {
    const item = args.items[i]!
    if (args.skipItemIds?.has(item.itemId) || !isRootAgentJournalItem(item)) {
      continue
    }
    const { body } = item
    if (body.kind !== 'message' || body.role !== 'user' || body.command !== undefined || body.state === 'running') {
      continue
    }
    const refs = body.blocks.filter((b): b is NativeChatImageRefBlock => b.type === 'image-ref')
    for (let j = refs.length - 1; j >= 0 && recentRefs.length < maxImages; j -= 1) {
      recentRefs.push(refs[j]!)
    }
  }
  if (recentRefs.length === 0) {
    return
  }
  recentRefs.reverse()
  if (args.imageReplay.supportsVision !== true) {
    const notice = formatDowngradedImagePlaceholder(
      `${recentRefs.length} historical image(s)`,
      args.imageReplay.supportsVision,
      'session history'
    )
    for (let i = args.messages.length - 1; i >= 0; i -= 1) {
      const msg = args.messages[i]!
      if (msg.role === 'user' && !msg.parts.some((p) => p.kind === 'tool_result')) {
        msg.parts.push({ kind: 'text', text: notice })
        return
      }
    }
    return
  }

  const resolved = await resolveDirectUserMessageParts(recentRefs, {
    launchDirectory: args.imageReplay.launchDirectory,
    actsForOwner: args.imageReplay.actsForOwner,
    attachmentStoreRoot: args.imageReplay.attachmentStoreRoot,
    isUploadClaimed: args.imageReplay.isUploadClaimed,
    signal
  }).catch(() => null)
  if (!resolved) {
    return
  }
  const keptImages: ModelFabricIrPart[] = []
  let bytesUsed = 0
  for (const part of resolved.parts) {
    if (part.kind !== 'image' || !part.data) {
      continue
    }
    const rawBytes = Math.ceil((part.data.length * 3) / 4)
    if (keptImages.length > 0 && bytesUsed + rawBytes > maxTotalBytes) {
      break
    }
    if (rawBytes > maxTotalBytes) {
      continue
    }
    keptImages.push(part)
    bytesUsed += rawBytes
    if (keptImages.length >= maxImages) {
      break
    }
  }
  if (keptImages.length === 0) {
    return
  }
  // Attach onto the latest non-tool_result user message in replay history so role alternation stays valid.
  for (let i = args.messages.length - 1; i >= 0; i -= 1) {
    const msg = args.messages[i]!
    if (msg.role === 'user' && !msg.parts.some((p) => p.kind === 'tool_result')) {
      msg.parts.push(...keptImages)
      return
    }
  }
}
