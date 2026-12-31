import type { BrowserWindow } from 'electron'

import type {
  ArchivedChatTabCloseReply,
  ArchivedChatTabCloseRequest
} from '../../../shared/workspace-layout/client-views/session-tab-close'
import { requestRendererReply } from './renderer-reply-request'

const ARCHIVED_CHAT_TAB_CLOSE_TIMEOUT_MS = 10_000

/** Asks the window to re-check pin/active/draft state atomically and close an archived chat tab. */
export async function requestArchivedChatTabCloseFromRenderer(
  mainWindow: BrowserWindow,
  request: Omit<ArchivedChatTabCloseRequest, 'requestId'>
): Promise<Omit<ArchivedChatTabCloseReply, 'requestId'>> {
  const reply = await requestRendererReply<ArchivedChatTabCloseReply>(mainWindow, {
    requestChannel: 'ui:archivedChatTabCloseRequest',
    replyChannel: 'ui:archivedChatTabCloseReply',
    payload: request,
    timeoutMs: ARCHIVED_CHAT_TAB_CLOSE_TIMEOUT_MS,
    timeoutError: 'archived_chat_tab_close_timeout'
  })
  return {
    closed: reply.closed === true,
    ...(reply.reason ? { reason: reply.reason } : {})
  }
}
