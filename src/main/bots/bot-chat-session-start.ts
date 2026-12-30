// Session startup, close, agent switching, and runtime chat factory for bot native chats.
import { randomUUID } from 'node:crypto'
import {
  AGENT_CHAT_PERMISSION_MODE_OPTION_ID,
  newChatPermissionMode
} from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { Bot, BotAgent } from '../../shared/bot-types'
import { botOnSetup } from '../../shared/bots/bot-agent-setup'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { InProcessCreateOptions } from '../native-chat/agent-session-wire/acquisition/structured-agent-session-create-options'
import { supportedStructuredSeedOptions } from '../runtime/agent-session/installation/structured-agent-runtime-metadata'
import { closeStructuredAgentSessionChild } from '../runtime/agent-session/lifecycle/structured-agent-session-close'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { BotConversationActsFor } from '../runtime/orchestration/db/bot-requests/bot-conversation-acts-for-store'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { createBackgroundStructuredAgentSession } from '../runtime/rpc/methods/structured-agent-session-create-background'
import { createStructuredAgentSessionForWorktree } from '../runtime/rpc/methods/structured-sessions/creation/structured-agent-session-create'
import { botMessageBody, type BotRunFields } from './bot-run-message-body'
import { BotSessionRefusedError } from './bot-session-refused-error'
import { botStartOptions } from './bot-start-options'
import { botStructuredHost } from './bot-structured-host'
import { readZtcSharedDefaults } from './ztc-shared/ztc-shared-defaults-and-skills'

/** The selector native chat resolves a bot's home folder workspace by. */
export const botWorkspaceSelector = (bot: Pick<Bot, 'folderWorkspaceId'>): string =>
  `id:${folderWorkspaceKey(bot.folderWorkspaceId)}`

/** A new native chat in the bot's home, through native chat's own create, on the bot's agent. */
export async function startBotSession(
  runtime: OrcaRuntimeService,
  bot: Bot,
  input: {
    sessionId?: string
    message?: { text: string; clientMessageId: string; run?: BotRunFields }
    background?: true
    actsFor?: BotConversationActsFor
    refuseDuringShutdown?: true
    modelFabric?: Bot['modelFabric'] | null
    workspaceOverride?: {
      worktreeSelector: string
      personaBotId: string
      hostLaunchDirectory?: string
    }
  } & InProcessCreateOptions = {}
): Promise<string> {
  const sessionId = input.sessionId ?? randomUUID()
  if (input.actsFor) {
    runtime.getOrchestrationDb().recordBotConversationActsFor(sessionId, input.actsFor)
  }
  const strictModeC = hasAppEnvironment()
    ? ((await readZtcSharedDefaults().catch(() => null))?.governancePolicy ?? 'approval') ===
      'approval'
    : false
  const effectivePermissionMode = strictModeC ? 'ask' : bot.permissionMode
  const permissionMode =
    effectivePermissionMode && newChatPermissionMode(bot.agent, effectivePermissionMode)
  const readSettings = () => runtime.requireStore().getSettings()
  const saved = botStartOptions(readSettings, bot, Boolean(input.background))
  const launch = supportedStructuredSeedOptions(bot.agent, saved)
  const dropped = Object.keys(saved).filter((key) => !(key in launch))
  if (dropped.length) {
    console.warn(`[bots] ${bot.agent} no longer offers ${dropped.join(', ')}`)
  }
  const options = permissionMode
    ? { ...launch, [AGENT_CHAT_PERMISSION_MODE_OPTION_ID]: permissionMode }
    : launch
  const host = botStructuredHost(runtime, input.refuseDuringShutdown)
  const create = input.background
    ? createBackgroundStructuredAgentSession
    : createStructuredAgentSessionForWorktree
  const created = await create({
    runtime,
    ensureHost: host,
    caller: { callerKey: `bot:${bot.id}` },
    envelope: {
      sessionId,
      clientOperationId: mintAgentSessionOperationId(Date.now()),
      expectedRuntimeFence: null,
      payloadFingerprint: ''
    },
    worktree: input.workspaceOverride
      ? input.workspaceOverride.worktreeSelector
      : botWorkspaceSelector(bot),
    ...(input.workspaceOverride ? { personaBotId: input.workspaceOverride.personaBotId } : {}),
    ...(input.workspaceOverride?.hostLaunchDirectory
      ? { hostLaunchDirectoryOverride: input.workspaceOverride.hostLaunchDirectory }
      : {}),
    agent: bot.agent,
    ...(launch.model || input.background
      ? { optionsMode: 'replace-model-selection' as const }
      : {}),
    ...(Object.keys(options).length || input.background ? { options } : {}),
    ...(input.modelFabric !== undefined ? { modelFabric: input.modelFabric } : {}),
    ...(input.message
      ? {
          firstMessage: {
            clientMessageId: input.message.clientMessageId,
            body: botMessageBody(input.message.text, input.message.run)
          }
        }
      : {}),
    userConversationName: input.userConversationName,
    beforeFirstMessage: input.beforeFirstMessage,
    beforeDelivery: input.beforeDelivery,
    atRest: true,
    activate: false
  })
  if (!created.ok && (input.message || !(await host()).deps.store.getConversation(sessionId))) {
    throw new BotSessionRefusedError(bot.agent, created.refusal)
  }
  return sessionId
}

/** Stops a bot's conversation and removes its tab; its history stays. */
export const closeBotSession = (runtime: OrcaRuntimeService, sessionId: string) =>
  closeStructuredAgentSessionChild(sessionId, { runtime })

/** The bot as a chat on `agent` runs it: restores any saved `launchByAgent[agent]` options. */
export const botOnAgent = (bot: Bot, agent: BotAgent | undefined): Bot =>
  agent && agent !== bot.agent
    ? botOnSetup(bot, {
        agent,
        ...(bot.launchByAgent?.[agent] ? { launch: bot.launchByAgent[agent] } : {})
      })
    : bot
