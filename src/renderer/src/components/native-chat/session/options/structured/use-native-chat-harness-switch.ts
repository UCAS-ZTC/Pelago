import { useCallback, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { useTranslate } from '@/i18n/use-translate'
import { isAgentSessionProviderSwitchReleased } from '../../../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import {
  AGENT_SESSION_MODEL_FABRIC_CAPABILITY,
  AGENT_SESSION_SWITCH_PROVIDER_CAPABILITY,
  AGENT_SESSION_SWITCH_PROVIDER_V2_CAPABILITY
} from '../../../../../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import {
  modelFabricSelectionsEqual,
  type ModelFabricSelectionRef
} from '../../../../../../../shared/model-fabric/model-fabric-identifiers'
import { newChatPermissionMode } from '../../../../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { isBotAgent, type Bot } from '../../../../../../../shared/bot-types'
import { updateBot } from '@/lib/bot-catalog'
import type { PelagoHarnessSwitchScope } from '../controls/PelagoBotHarnessSwitchExtras'
import type { AgentSessionPendingProviderSwitchSummary } from '../../../../../../../shared/agent-session/agent-session-wire'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { AgentPickerEntry } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'
import {
  buildBotLaunchFromOptions,
  requestHarnessSwitch
} from './request-native-chat-harness-switch'

export type NativeChatHarnessSwitchControl = {
  /** Currently active harness of this chat on the host. */
  activeAgent: string
  /** Staged harness while a running turn finishes on `activeAgent`, or null. */
  pendingSwitch: AgentSessionPendingProviderSwitchSummary | null
  /** Effective harness displayed in the composer switcher pill. */
  selectedAgent: string
  /** True while a switchProvider RPC is in flight. */
  switching: boolean
  /** Worktree owning this chat; used to load multi-agent inventory only when the popover opens. */
  worktreeId?: string
  /** Execution target owning this chat; used for remote detection when no worktreeId exists. */
  target?: RuntimeClientTarget
  /** Supplied entries for fixtures/tests; production loads lazily on popover open. */
  entries?: AgentPickerEntry[]
  /** True when the chat runs inside a bot workspace (enables MCP warnings on tools-off agents). */
  isBotChat?: boolean
  /** True strictly on a bot's live Home Chat, where switching can promote the bot's default agent. */
  canSetBotDefault?: boolean
  /** True when the executing host advertises session-scoped `agent-session.model-fabric.v1`. */
  supportsModelFabric?: boolean
  /** Effective Model Fabric route shown in the pill & inline switcher (null = native). */
  effectiveModelFabric?: ModelFabricSelectionRef | null
  /** True when a bot chat opted out (`record.modelFabric === null`) of `bot.modelFabric`. */
  canRestoreBotFabricDefault?: boolean
  /** Requests an in-chat harness switch (immediate if idle, staged if a turn is running). */
  switchTo: (
    agent: string,
    options?: Readonly<Record<string, string>>,
    scope?: PelagoHarnessSwitchScope,
    modelFabric?: ModelFabricSelectionRef | null | 'inherit' | 'cancel'
  ) => Promise<boolean>
}

export function useNativeChatHarnessSwitch(args: {
  sessionId: string
  target: RuntimeClientTarget
  activeAgent: string
  activeModel?: string | null
  activeModelFabric?: ModelFabricSelectionRef | null
  pendingSwitch: AgentSessionPendingProviderSwitchSummary | null
  fence: number | null
  worktreeId?: string
  transportEnabled: boolean
  disabled?: boolean
  /** Bot owning the Home Chat / connector thread (`useBotChatOwner`). */
  bot?: Bot | null
  /** Bot owning the folder workspace (`useBotForWorkspace`), covering side chats too. */
  workspaceBot?: Bot | null
  onSwitched?: () => void
}): NativeChatHarnessSwitchControl | null {
  const {
    sessionId,
    target,
    activeAgent,
    activeModel,
    activeModelFabric,
    pendingSwitch,
    fence,
    worktreeId,
    transportEnabled,
    disabled = false,
    bot = null,
    workspaceBot = null,
    onSwitched
  } = args
  const t = useTranslate()
  const remoteTarget = target.kind === 'local' ? null : target
  // Pass requireCurrentContact=true so closed remote chats read existing host status with 0 probes.
  const remoteSupported =
    useStructuredAgentSessionHostCapabilityState(
      remoteTarget,
      AGENT_SESSION_SWITCH_PROVIDER_CAPABILITY,
      true
    ) === 'supported'
  const remoteV2Supported =
    useStructuredAgentSessionHostCapabilityState(
      remoteTarget,
      AGENT_SESSION_SWITCH_PROVIDER_V2_CAPABILITY,
      true
    ) === 'supported'
  const remoteModelFabricSupported =
    useStructuredAgentSessionHostCapabilityState(
      remoteTarget,
      AGENT_SESSION_MODEL_FABRIC_CAPABILITY,
      true
    ) === 'supported'
  const supported = !disabled && (target.kind === 'local' || remoteSupported)
  const supportsV2 = target.kind === 'local' || remoteV2Supported
  const supportsModelFabric = target.kind === 'local' || remoteModelFabricSupported
  const effectiveBot = bot ?? workspaceBot
  const canSetBotDefault = bot !== null && bot.chatSessionId === sessionId
  const trimmedModel = activeModel?.trim() ?? ''
  const inheritsBotFabric =
    effectiveBot?.modelFabric !== undefined &&
    activeAgent === effectiveBot.agent &&
    (!trimmedModel ||
      trimmedModel === effectiveBot.modelFabric.modelId ||
      trimmedModel === effectiveBot.launch?.model)
  const effectiveModelFabric: ModelFabricSelectionRef | null =
    pendingSwitch?.modelFabric !== undefined
      ? pendingSwitch.modelFabric
      : activeModelFabric !== undefined
        ? activeModelFabric
        : inheritsBotFabric
          ? (effectiveBot?.modelFabric ?? null)
          : null
  const canRestoreBotFabricDefault = Boolean(
    effectiveBot?.modelFabric && activeModelFabric === null && !pendingSwitch
  )
  const [switching, setSwitching] = useState(false)
  const inFlightRef = useRef(0)

  const switchTo = useCallback(
    async (
      agent: string,
      options?: Readonly<Record<string, string>>,
      scope: PelagoHarnessSwitchScope = 'session',
      modelFabric?: ModelFabricSelectionRef | null | 'inherit' | 'cancel'
    ): Promise<boolean> => {
      if (!transportEnabled || disabled || !isAgentSessionProviderSwitchReleased()) {
        return false
      }
      if (
        modelFabric &&
        modelFabric !== 'inherit' &&
        modelFabric !== 'cancel' &&
        !supportsModelFabric
      ) {
        toast.error(
          t(
            'pelago.modelFabric.inline.remoteUnsupported',
            'This remote host needs Pelago v0.1.1 or newer for per-chat Model Routing Center routing.'
          )
        )
        return false
      }
      const token = ++inFlightRef.current
      setSwitching(true)
      const fallbackError = t(
        'components.native-chat.harnessSwitch.failed',
        'Could not switch agent'
      )
      const permissionMode =
        effectiveBot?.permissionMode && isBotAgent(agent)
          ? (newChatPermissionMode(agent, effectiveBot.permissionMode) ?? undefined)
          : undefined
      let ok = false
      if (modelFabric === 'cancel') {
        ok = await requestHarnessSwitch({
          sessionId,
          target,
          fence,
          agent,
          replaceOptions: false,
          supportsV2,
          supportsModelFabric,
          fallbackError
        })
      } else if (modelFabric === 'inherit') {
        // Clear session-scoped `record.modelFabric` override/opt-out (`replaceOptions: true`, omitted `modelFabric`).
        ok = effectiveBot
          ? await requestHarnessSwitch({
              sessionId,
              target,
              fence,
              agent: effectiveBot.agent,
              permissionMode,
              supportsV2,
              supportsModelFabric,
              fallbackError
            })
          : false
      } else if (scope === 'default' && canSetBotDefault && bot && isBotAgent(agent)) {
        try {
          const nextBotFabric = modelFabric !== undefined ? modelFabric : null
          const launch = nextBotFabric ? undefined : buildBotLaunchFromOptions(options)
          const sameAgent = bot.agent === agent
          const sameLaunch =
            options === undefined && !nextBotFabric
              ? true
              : JSON.stringify(launch ?? null) === JSON.stringify(bot.launch ?? null)
          const sameFabric = modelFabricSelectionsEqual(bot.modelFabric ?? null, nextBotFabric)
          if (!sameAgent || !sameLaunch || !sameFabric) {
            // `updateBot` triggers host `syncBotAfterOwnerModelUpdate`, clearing Home Chat `record.modelFabric` atomically.
            await updateBot(bot, {
              agent,
              modelFabric: nextBotFabric,
              ...(nextBotFabric
                ? { launch: null }
                : options !== undefined
                  ? { launch: launch ?? null }
                  : {})
            })
            ok = true
          } else {
            ok = await requestHarnessSwitch({
              sessionId,
              target,
              fence,
              agent,
              options: nextBotFabric ? undefined : options,
              permissionMode,
              supportsV2,
              supportsModelFabric,
              fallbackError
            })
          }
        } catch (error) {
          toast.error(error instanceof Error && error.message ? error.message : fallbackError)
          ok = false
        }
      } else {
        const sessionFabric =
          modelFabric !== undefined
            ? modelFabric
            : effectiveBot?.modelFabric && agent === effectiveBot.agent
              ? null
              : undefined
        ok = await requestHarnessSwitch({
          sessionId,
          target,
          fence,
          agent,
          options: sessionFabric ? undefined : options,
          permissionMode,
          modelFabric: sessionFabric,
          supportsV2,
          supportsModelFabric,
          fallbackError
        })
      }
      if (inFlightRef.current === token) {
        setSwitching(false)
      }
      if (ok) {
        onSwitched?.()
      }
      return ok
    },
    [
      sessionId,
      target,
      fence,
      transportEnabled,
      disabled,
      bot,
      effectiveBot,
      canSetBotDefault,
      supportsV2,
      supportsModelFabric,
      onSwitched,
      t
    ]
  )

  return useMemo(() => {
    if (!supported) {
      return null
    }
    return {
      activeAgent,
      pendingSwitch,
      selectedAgent: pendingSwitch?.agent ?? activeAgent,
      switching,
      target,
      ...(worktreeId ? { worktreeId } : {}),
      isBotChat: effectiveBot !== null,
      canSetBotDefault,
      supportsModelFabric,
      effectiveModelFabric,
      canRestoreBotFabricDefault,
      switchTo
    }
  }, [
    supported,
    activeAgent,
    pendingSwitch,
    switching,
    target,
    worktreeId,
    effectiveBot,
    canSetBotDefault,
    supportsModelFabric,
    effectiveModelFabric,
    canRestoreBotFabricDefault,
    switchTo
  ])
}
