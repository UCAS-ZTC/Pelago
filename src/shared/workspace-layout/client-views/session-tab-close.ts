export const SESSION_TAB_CLOSE_CANCELED_ERROR = 'session_tab_close_canceled'
export const SESSION_TAB_CLOSE_FAILED_ERROR = 'session_tab_close_failed'
export const SESSION_TAB_NOT_FOUND_ERROR = 'session_tab_not_found'
export const SESSION_TAB_CLOSE_TIMEOUT_ERROR = 'session_tab_close_timeout'

export type SessionTabCloseRequest = {
  requestId: string
  tabId: string
  worktreeId: string
  expiresAt?: number
}

export type SessionTabCloseResponse = {
  requestId: string
  error?: string
}

export type ArchivedChatTabCloseRequest = {
  requestId: string
  worktreeId: string
  tabId: string
  sessionIds: readonly string[]
}

export type ArchivedChatTabCloseReply = {
  requestId: string
  closed: boolean
  reason?: 'not-found' | 'pinned' | 'active' | 'home' | 'draft' | 'uncertain' | 'error'
}
