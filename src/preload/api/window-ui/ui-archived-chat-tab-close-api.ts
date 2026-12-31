import type {
  ArchivedChatTabCloseReply,
  ArchivedChatTabCloseRequest
} from '../../../shared/workspace-layout/client-views/session-tab-close'

/** Main-to-renderer guarded close relay for hourly archived bot-chat tab cleanup. */
export type ArchivedChatTabCloseUiApi = {
  onArchivedChatTabCloseRequest?: (
    callback: (request: ArchivedChatTabCloseRequest) => void
  ) => () => void
  replyArchivedChatTabClose?: (reply: ArchivedChatTabCloseReply) => void
}
