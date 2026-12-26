import type { StructuredAgentSessionSendRequest } from '../../session/structured/delivery/structured-agent-session-send-slot'
import type { MorphCoyoteSubmitSource } from './native-chat-morph-coyote-guard'

/** How one send goes: `alternate` does the other thing than the follow-up setting. */
export type NativeChatComposerSendIntent = Pick<StructuredAgentSessionSendRequest, 'alternate'> & {
  /** Input channel triggering submission, used for Stop -> Send morph coyote-time windows. */
  source?: MorphCoyoteSubmitSource
}
