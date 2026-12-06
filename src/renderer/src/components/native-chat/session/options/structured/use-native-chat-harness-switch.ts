import { useCallback, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { useTranslate } from '@/i18n/use-translate'
import { structuredSessionOperationId } from '../../structured/writes/structured-agent-session-operation-id'
import { structuredAgentSessionPayloadFingerprint } from '../../../../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { isAgentSessionProviderSwitchReleased } from '../../../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import {
  AGENT_SESSION_SWITCH_PROVIDER_CAPABILITY,
  AGENT_SESSION_SWITCH_PROVIDER_V2_CAPABILITY
} from '../../../../../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { newChatPermissionMode } from '../../../../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { isBotAgent, type Bot } from '../../../../../../../shared/bot-types'
import { botLaunchFromChoices } from '../../../../../../../shared/bots/bot-launch'
import { updateBot } from '@/lib/bot-catalog'
import type { PelagoHarnessSwitchScope } from '../controls/PelagoBotHarnessSwitchExtras'
import type {
  AgentSessionMutationResult,
  AgentSessionPendingProviderSwitchSummary,
  AgentSessionSwitchProviderResult
} from '../../../../../../../shared/agent-session/agent-session-wire'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { AgentPickerEntry } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'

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
  /** Requests an in-chat harness switch (immediate if idle, staged if a turn is running). */
  switchTo: (
    agent: string,
    options?: Readonly<Record<string, string>>,
    scope?: PelagoHarnessSwitchScope
  ) => Promise<boolean>
}

async function requestHarnessSwitch(args: {
  sessionId: string
  target: RuntimeClientTarget
  fence: number | null
  agent: string
  options?: Readonly<Record<string, string>>
  permissionMode?: string
  supportsV2: boolean
  fallbackError: string
}): Promise<boolean> {
  try {
    const cleanOptions =
      args.options && Object.keys(args.options).length > 0 ? args.options : undefined
    const v2Fields = args.supportsV2
      ? {
          resumePooledHandle: true as const,
          routingSource: 'user' as const,
          replaceOptions: true as const
        }
      : {}
    const fields: Record<string, unknown> = {
      agent: args.agent,
      ...(cleanOptions ? { options: cleanOptions } : {}),
      ...(args.permissionMode ? { permissionMode: args.permissionMode } : {}),
      ...v2Fields
    }
    const payloadFingerprint = structuredAgentSessionPayloadFingerprint({
      method: 'agentSession.switchProvider',
      sessionId: args.sessionId,
      fields
    })
    const result = await callRuntimeRpc<
      AgentSessionMutationResult<AgentSessionSwitchProviderResult>
    >(args.target, 'agentSession.switchProvider', {
      envelope: {
        sessionId: args.sessionId,
        clientOperationId: structuredSessionOperationId(),
        expectedRuntimeFence: args.fence,
        payloadFingerprint
      },
      agent: args.agent,
      ...(cleanOptions ? { options: cleanOptions } : {}),
      ...(args.permissionMode ? { permissionMode: args.permissionMode } : {}),
      ...v2Fields
    })
    if (!result.ok) {
      toast.error(result.refusal.message || args.fallbackError)
      return false
    }
    return true
  } catch (error) {
    toast.error(error instanceof Error && error.message ? error.message : args.fallbackError)
    return false
  }
}

function buildBotLaunchFromOptions(options?: Readonly<Record<string, string>>) {
  if (!options || Object.keys(options).length === 0) {
    return undefined
  }
  const { model, ...rest } = options
  return botLaunchFromChoices({
    ...(model ? { model } : {}),
    ...(Object.keys(rest).length > 0 ? { options: rest } : {})
  })
}

export function useNativeChatHarnessSwitch(args: {
  sessionId: string
  target: RuntimeClientTarget
  activeAgent: string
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
  const supported = !disabled && (target.kind === 'local' || remoteSupported)
  const supportsV2 = target.kind === 'local' || remoteV2Supported
  const effectiveBot = bot ?? workspaceBot
  const canSetBotDefault = bot !== null && bot.chatSessionId === sessionId
  const [switching, setSwitching] = useState(false)
  const inFlightRef = useRef(0)

  const switchTo = useCallback(
    async (
      agent: string,
      options?: Readonly<Record<string, string>>,
      scope: PelagoHarnessSwitchScope = 'session'
    ): Promise<boolean> => {
      if (!transportEnabled || disabled || !isAgentSessionProviderSwitchReleased()) {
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
      if (scope === 'default' && canSetBotDefault && bot && isBotAgent(agent)) {
        try {
          const launch = buildBotLaunchFromOptions(options)
          const sameAgent = bot.agent === agent
          const sameLaunch = JSON.stringify(launch ?? null) === JSON.stringify(bot.launch ?? null)
          // Omit `launch` on cross-agent switches without explicit options so `launchByAgent[agent]` is restored.
          if (!sameAgent || !sameLaunch) {
            await updateBot(bot, {
              agent,
              ...(options !== undefined
                ? { launch: launch ?? null }
                : sameAgent
                  ? { launch: null }
                  : {})
            })
            ok = true
          } else {
            // Bot record unchanged (e.g. reverting a session-only pick back to bot default): sync session directly.
            ok = await requestHarnessSwitch({
              sessionId,
              target,
              fence,
              agent,
              options,
              permissionMode,
              supportsV2,
              fallbackError
            })
          }
        } catch (error) {
          toast.error(error instanceof Error && error.message ? error.message : fallbackError)
          ok = false
        }
      } else {
        ok = await requestHarnessSwitch({
          sessionId,
          target,
          fence,
          agent,
          options,
          permissionMode,
          supportsV2,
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
    switchTo
  ])
}
