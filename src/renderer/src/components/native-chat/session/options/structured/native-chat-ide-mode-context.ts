// Live mode & session-control synchronization bridge between Engineering IDE's Unified Composer and mounted NativeChatStructuredSession.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react'
import type { SessionOptionDescriptor, SessionOptionsSurface } from '../../../../../../../shared/native-chat/input/native-chat-session-options'

export type NativeChatIdeAgentMode = 'agent' | 'plan' | 'ask'
export type NativeChatIdeReportedMode = 'default' | 'plan' | 'ask'

export const IDE_ASK_MODE_PROMPT_PREFIX =
  '[Ask mode — answer concisely without modifying files]\n'

export type NativeChatIdeLiveController = {
  send?: (text: string) => boolean | 'queued'
  stop?: () => Promise<unknown> | void
  setOption?: (id: string, value: string) => Promise<unknown>
}

export type NativeChatIdeLiveSnapshot = {
  isWorking: boolean
  canStop: boolean
  stopPressed: boolean
  sendOut: boolean
  activeModelOption: string | null
  admitsAsk: boolean
  modelChoices: readonly { value: string; label: string }[]
}

export type NativeChatIdeModeBridge = {
  agentMode: NativeChatIdeAgentMode
  modeChangeVersion: number
  onInteractionModeSynced(interactionMode: NativeChatIdeReportedMode): void
  pendingModelOption?: { value: string; version: number } | null
  registerLiveController?: (controller: NativeChatIdeLiveController | null) => void
  onLiveSnapshotChange?: (snapshot: NativeChatIdeLiveSnapshot) => void
  employeeHere?: boolean
}

export const NativeChatIdeModeContext = createContext<NativeChatIdeModeBridge | null>(null)

export function localizeNativeChatApprovalTitle(
  rawTitle: string,
  t: (key: string, fallback: string, vars?: Record<string, string>) => string
): string {
  if (rawTitle === 'Run shell command' || rawTitle === 'Run a command?') {
    return t('components.native-chat.approval.runShellCommand', 'Run shell command')
  }
  if (rawTitle === 'Apply file changes?') {
    return t('components.native-chat.approval.changeFiles', 'Change files')
  }
  const prefixes: readonly [string, string, string][] = [
    ['Write file', 'components.native-chat.approval.writeFile', 'Write file'],
    ['Edit file', 'components.native-chat.approval.editFile', 'Edit file'],
    ['Delete file', 'components.native-chat.approval.deleteFile', 'Delete file'],
    ['Use tool', 'components.native-chat.approval.useTool', 'Use tool'],
    [
      'Read sensitive credential file',
      'components.native-chat.approval.readProtectedFile',
      'Read protected file'
    ]
  ]
  for (const [verb, key, fallback] of prefixes) {
    if (rawTitle === verb) {
      return t(key, fallback)
    }
    if (rawTitle.startsWith(`${verb}: `)) {
      const targetPath = rawTitle.slice(verb.length + 2)
      return t(`${key}Path`, `${fallback}: {{path}}`, { path: targetPath })
    }
  }
  return rawTitle
}

export function localizeNativeChatApprovalOptionLabel(
  option: { label: string; send: string },
  t: (key: string, fallback: string) => string
): string {
  // The plain words engines use; anything an engine says in its own words stays as it is.
  switch (option.label) {
    case 'Allow':
      return t('components.native-chat.approval.allow', 'Allow')
    case 'Allow once':
      return t('components.native-chat.approval.allowOnce', 'Allow once')
    case 'Allow for session':
    case 'Allow for this session':
      return t('components.native-chat.approval.allowForSession', 'Allow for session')
    case 'Deny':
    case 'Reject':
      return t('components.native-chat.approval.deny', 'Deny')
    default:
      return option.label
  }
}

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

function readInteractionModeDescriptor(snapshot: readonly SessionOptionDescriptor[]): {
  currentValue: NativeChatIdeReportedMode | undefined
  hasNativeAskChoice: boolean
} {
  const descriptor = snapshot.find((entry) => entry.id === 'interactionMode')
  if (descriptor?.kind.type !== 'select') {
    return { currentValue: undefined, hasNativeAskChoice: false }
  }
  const value = descriptor.kind.currentValue
  const currentValue =
    value === 'plan' || value === 'default' || value === 'ask' ? value : undefined
  const hasNativeAskChoice = descriptor.kind.choices.some((choice) => choice.value === 'ask')
  return { currentValue, hasNativeAskChoice }
}

function readModelDescriptor(snapshot: readonly SessionOptionDescriptor[]): {
  activeModelOption: string | null
  modelChoices: readonly { value: string; label: string }[]
} {
  const descriptor = snapshot.find((entry) => entry.category === 'model')
  if (descriptor?.kind.type !== 'select') {
    return { activeModelOption: null, modelChoices: [] }
  }
  const activeModelOption =
    descriptor.valueSource !== 'unknown' && descriptor.kind.currentValue
      ? descriptor.kind.currentValue
      : (descriptor.fallbackModel ?? null)
  const modelChoices = descriptor.kind.choices.map((c) => ({
    value: c.value,
    label: c.label
  }))
  return { activeModelOption, modelChoices }
}

export type NativeChatIdeControllerInput = {
  optionSnapshot: readonly SessionOptionDescriptor[]
  optionSurface: SessionOptionsSurface
  send?: (text: string) => boolean | 'queued'
  stop?: () => Promise<unknown> | void
  isWorking?: boolean
  canStop?: boolean
  stopPressed?: boolean
  sendOut?: boolean
}

export function useNativeChatIdeModeSync(controller: NativeChatIdeControllerInput): {
  decorateOutgoingText: (text: string) => string
} | null {
  const bridge = useContext(NativeChatIdeModeContext)
  const { currentValue: reportedMode, hasNativeAskChoice } = readInteractionModeDescriptor(
    controller.optionSnapshot
  )
  const { activeModelOption, modelChoices } = readModelDescriptor(controller.optionSnapshot)
  const appliedVersionRef = useRef(0)
  const pendingTargetRef = useRef<NativeChatIdeReportedMode | null>(null)
  const lastReportedRef = useRef<NativeChatIdeReportedMode | undefined>(undefined)
  const appliedModelVersionRef = useRef(0)

  const registerLiveController = bridge?.registerLiveController
  const onLiveSnapshotChange = bridge?.onLiveSnapshotChange

  useEffect(() => {
    if (!registerLiveController) {
      return
    }
    registerLiveController({
      send: controller.send,
      stop: controller.stop,
      setOption: (id, value) => controller.optionSurface.setOption(id, value)
    })
    return () => {
      registerLiveController(null)
    }
  }, [controller.optionSurface, controller.send, controller.stop, registerLiveController])

  useEffect(() => {
    if (!onLiveSnapshotChange) {
      return
    }
    onLiveSnapshotChange({
      isWorking: Boolean(controller.isWorking),
      canStop: Boolean(controller.canStop),
      stopPressed: Boolean(controller.stopPressed),
      sendOut: Boolean(controller.sendOut),
      activeModelOption,
      admitsAsk: hasNativeAskChoice,
      modelChoices
    })
  }, [
    activeModelOption,
    controller.canStop,
    controller.isWorking,
    controller.sendOut,
    controller.stopPressed,
    hasNativeAskChoice,
    modelChoices,
    onLiveSnapshotChange
  ])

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
    const desired: NativeChatIdeReportedMode =
      bridge.agentMode === 'agent'
        ? 'default'
        : bridge.agentMode === 'plan'
          ? 'plan'
          : controller.optionSurface.admits?.('interactionMode', 'ask')
            ? 'ask'
            : 'plan'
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

  const pendingModel = bridge?.pendingModelOption
  useEffect(() => {
    if (!pendingModel || pendingModel.version <= appliedModelVersionRef.current) {
      return
    }
    if (!controller.optionSurface.admits?.('model', pendingModel.value)) {
      return
    }
    appliedModelVersionRef.current = pendingModel.version
    void controller.optionSurface.setOption('model', pendingModel.value).catch(() => undefined)
  }, [controller.optionSnapshot, controller.optionSurface, pendingModel])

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
    (text: string) => {
      if (!agentMode) {
        return text
      }
      if (agentMode === 'ask' && hasNativeAskChoice) {
        return text
      }
      return decorateIdeModeOutgoingText(text, agentMode)
    },
    [agentMode, hasNativeAskChoice]
  )

  return useMemo(
    () => (agentMode ? { decorateOutgoingText } : null),
    [agentMode, decorateOutgoingText]
  )
}
