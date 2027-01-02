import type {
  NativeChatBlock,
  NativeChatMessage
} from '../../../../../../shared/native-chat/native-chat-types'
import { deriveNativeChatRowContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import { withoutSentImagePromptMarkers } from '../../../../../../shared/native-chat/transcript/images/native-chat-sent-image-prompt-markers'
import { nativeChatBlocksInOwnWords } from '../../../../../../shared/native-chat/transcript/pending-sends/native-chat-stopped-before-start'
import { agentSessionRestartNoteText } from '../notices/agent-session-restart-note-text'
import { nativeChatStoppedBeforeStartLabel } from './native-chat-stopped-before-start-row'
import type { Translate } from '../../../../i18n/use-translate'

/** A row's blocks as it draws them, with Orca's stopped-send line in the reader's words. */
export function nativeChatMessageRowBlocks(
  message: NativeChatMessage,
  t?: Translate
): NativeChatBlock[] {
  return nativeChatBlocksInOwnWords(
    withoutSentImagePromptMarkers(message),
    nativeChatStoppedBeforeStartLabel(t)
  )
}

/** The words an agent row draws and copies; Copy exists only where these do. */
export function nativeChatAgentRowWords(message: NativeChatMessage, t?: Translate): string {
  // A thought heading a run reads inside it, so the row has no words of its own.
  if (message.role === 'reasoning') {
    return ''
  }
  const words = deriveNativeChatRowContent(nativeChatMessageRowBlocks(message, t)).markdown
  // The host writes its notes about a restart in English and with no mark of their own.
  return (message.role === 'system' && t && agentSessionRestartNoteText(words.trim(), t)) || words
}

/** Whether an agent row draws images: a response with no words can still hold its turn's actions. */
export function nativeChatAgentRowHasImages(message: NativeChatMessage, t?: Translate): boolean {
  return (
    message.role !== 'reasoning' &&
    deriveNativeChatRowContent(nativeChatMessageRowBlocks(message, t)).hasImages
  )
}
