export const SCROLL_TO_CURRENT_WORKSPACE_REVEAL_REQUEST_EVENT =
  'orca-scroll-to-current-workspace-reveal-request'

export type ScrollToCurrentWorkspaceRevealRequestDetail =
  | {
      target?: { type: 'active-workspace' }
      beginRename?: boolean
      /** False: scroll to the row without its glow, as an activation's reveal does. */
      highlight?: boolean
    }
  | {
      target: { type: 'sidebar-row'; rowKey: string }
      highlight?: boolean
    }

const PENDING_REVEAL_TTL_MS = 1_500

let activeRevealListenerCount = 0
let pendingRevealRequest: {
  detail?: ScrollToCurrentWorkspaceRevealRequestDetail
  recordedAt: number
} | null = null

export function registerScrollToCurrentWorkspaceRevealListener(
  listener: (event: Event) => void
): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }
  activeRevealListenerCount += 1
  const wrapped = (event: Event): void => {
    pendingRevealRequest = null
    listener(event)
  }
  window.addEventListener(SCROLL_TO_CURRENT_WORKSPACE_REVEAL_REQUEST_EVENT, wrapped)
  const pending = pendingRevealRequest
  if (pending && Date.now() - pending.recordedAt <= PENDING_REVEAL_TTL_MS) {
    pendingRevealRequest = null
    queueMicrotask(() => {
      wrapped(
        new CustomEvent(SCROLL_TO_CURRENT_WORKSPACE_REVEAL_REQUEST_EVENT, {
          detail: pending.detail
        })
      )
    })
  }
  return () => {
    activeRevealListenerCount = Math.max(0, activeRevealListenerCount - 1)
    window.removeEventListener(SCROLL_TO_CURRENT_WORKSPACE_REVEAL_REQUEST_EVENT, wrapped)
  }
}

function dispatchScrollToCurrentWorkspaceReveal(
  detail?: ScrollToCurrentWorkspaceRevealRequestDetail
): void {
  if (typeof window === 'undefined') {
    return
  }
  // If the sidebar is mounting asynchronously after being opened by a shortcut, replay once mounted.
  pendingRevealRequest =
    activeRevealListenerCount === 0 ? { detail, recordedAt: Date.now() } : null
  window.dispatchEvent(
    new CustomEvent(SCROLL_TO_CURRENT_WORKSPACE_REVEAL_REQUEST_EVENT, { detail })
  )
}

export function requestScrollToCurrentWorkspaceReveal(options?: { highlight?: boolean }): void {
  dispatchScrollToCurrentWorkspaceReveal(
    options?.highlight === false
      ? { target: { type: 'active-workspace' }, highlight: false }
      : undefined
  )
}

export function requestScrollToCurrentWorkspaceRevealAndRename(): void {
  dispatchScrollToCurrentWorkspaceReveal({
    target: { type: 'active-workspace' },
    beginRename: true
  })
}
