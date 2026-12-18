// Live mode synchronization bridge between Engineering IDE's Agent/Plan/Ask selector and mounted NativeChatStructuredSession.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react'
import type { SessionOptionDescriptor, SessionOptionsSurface } from '../../../../../../../shared/native-chat/input/native-chat-session-options'

export type NativeChatIdeAgentMode = 'agent' | 'plan' | 'ask'

export const IDE_ASK_MODE_PROMPT_PREFIX =
  '[Ask mode — answer concisely without modifying files]\n'

export type NativeChatIdeModeBridge = {
  agentMode: NativeChatIdeAgentMode
  modeChangeVersion: number
  onInteractionModeSynced: (interactionMode: 'default' | 'plan') => void
}

export const NativeChatIdeModeContext = createContext<NativeChatIdeModeBridge | null>(null)

export function decorateIdeModeOutgoingText(
  text: string,
  agentMode: NativeChatIdeAgentMode
): string {
  if (agentMode !== 'ask' || !text.trim()) {
    return text
  }
  if (/^\[Ask mode\b/i.test(text.trimStart())) {
    return text
  }
  return `${IDE_ASK_MODE_PROMPT_PREFIX}${text}`
}

function readReportedInteractionMode(
  snapshot: readonly SessionOptionDescriptor[]
): 'default' | 'plan' | undefined {
  const descriptor = snapshot.find((entry) => entry.id === 'interactionMode')
  if (descriptor?.kind.type !== 'select') {
    return undefined
  }
  const value = descriptor.kind.currentValue
  return value === 'plan' || value === 'default' ? value : undefined
}

export function useNativeChatIdeModeSync(controller: {
  optionSnapshot: readonly SessionOptionDescriptor[]
  optionSurface: SessionOptionsSurface
}): { decorateOutgoingText: (text: string) => string } | null {
  const bridge = useContext(NativeChatIdeModeContext)
  const reportedMode = readReportedInteractionMode(controller.optionSnapshot)
  const appliedVersionRef = useRef(0)
  const pendingTargetRef = useRef<'default' | 'plan' | null>(null)
  const lastReportedRef = useRef<'default' | 'plan' | undefined>(undefined)

  useEffect(() => {
    if (!bridge) {
      appliedVersionRef.current = 0
      pendingTargetRef.current = null
      return
    }
    if (bridge.modeChangeVersion < appliedVersionRef.current) {
      appliedVersionRef.current = bridge.modeChangeVersion
      pendingTargetRef.current = null
      return
    }
    if (bridge.modeChangeVersion <= appliedVersionRef.current) {
      return
    }
    const desired: 'default' | 'plan' = bridge.agentMode === 'agent' ? 'default' : 'plan'
    if (reportedMode === desired) {
      appliedVersionRef.current = bridge.modeChangeVersion
      pendingTargetRef.current = null
      return
    }
    if (!controller.optionSurface.admits?.('interactionMode', desired)) {
      return
    }
    appliedVersionRef.current = bridge.modeChangeVersion
    pendingTargetRef.current = desired
    void controller.optionSurface.setOption('interactionMode', desired).catch(() => {
      if (pendingTargetRef.current === desired) {
        pendingTargetRef.current = null
      }
    })
  }, [bridge, controller.optionSnapshot, controller.optionSurface, reportedMode])

  useEffect(() => {
    const previous = lastReportedRef.current
    lastReportedRef.current = reportedMode
    if (!bridge || reportedMode === undefined) {
      return
    }
    if (pendingTargetRef.current === reportedMode) {
      pendingTargetRef.current = null
      return
    }
    if (
      previous !== undefined &&
      reportedMode !== previous &&
      bridge.modeChangeVersion <= appliedVersionRef.current
    ) {
      bridge.onInteractionModeSynced(reportedMode)
    }
  }, [bridge, reportedMode])

  const agentMode = bridge?.agentMode
  const decorateOutgoingText = useCallback(
    (text: string) => (agentMode ? decorateIdeModeOutgoingText(text, agentMode) : text),
    [agentMode]
  )

  return useMemo(
    () => (agentMode ? { decorateOutgoingText } : null),
    [agentMode, decorateOutgoingText]
  )
}
