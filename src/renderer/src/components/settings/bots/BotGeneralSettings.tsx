// The program and model an employee works with.
import { useMemo } from 'react'
import { toast } from 'sonner'
import { useConfirmBotAgentSwitch } from '@/components/bots/bot-home-chat-confirm'
import { PelagoModelPolicyOverrideSection } from '@/components/pelago-org/PelagoModelPolicyOverrideSection'
import { botHostTarget } from '@/lib/bot-hosts'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { isBotToolsOffAgent } from '../../../../../shared/bots/pelago-bot-agent-capabilities'
import { useBotAgentMenu } from '@/components/bots/use-bot-agent-choices'
import { BotAgentLaunchPicker, type BotAgentSetup } from '@/components/bots/BotAgentLaunchPicker'
import { PelagoBotModelFabricPicker } from '@/components/bots/PelagoBotModelFabricPicker'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { useTranslate } from '@/i18n/use-translate'
import { openBotChat } from '@/lib/bot-catalog'
import { isAgentSessionProviderSwitchReleased } from '../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { useBotSettingsModel } from './use-bot-settings-model'

type Update = (updates: BotUpdateParams['updates']) => Promise<Bot | null>

/** Agent and model: the picker, under its label at any width; switching agents asks first. */
export function BotAgentSettings({
  bot,
  update,
  onPolicySaved
}: {
  bot: Bot
  update: Update
  onPolicySaved?: () => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const menu = useBotAgentMenu(bot.hostId, true, bot.agent)
  const worktreeId = folderWorkspaceKey(bot.folderWorkspaceId)
  const defaultModelHint = useBotSettingsModel(bot, worktreeId)
  const confirmAgentSwitch = useConfirmBotAgentSwitch()
  const hostTarget = useMemo(() => botHostTarget(bot.hostId), [bot.hostId])
  const hostOffline = useBotHostOffline(bot.hostId)
  // The permission has its own tab; the picker sets the agent and what it runs on.
  const setAgentSetup = async ({ agent, launch }: BotAgentSetup): Promise<void> => {
    const clearFabric = Boolean(
      bot.modelFabric && (agent !== bot.agent || launch?.model !== undefined)
    )
    if (agent === bot.agent) {
      if (JSON.stringify(launch) !== JSON.stringify(bot.launch) || clearFabric) {
        await update({ launch: launch ?? null, ...(clearFabric ? { modelFabric: null } : {}) })
      }
      return
    }
    if (isAgentSessionProviderSwitchReleased()) {
      if (isBotToolsOffAgent(agent) && !(await confirmAgentSwitch(bot, agent))) {
        return
      }
      // Omit `launch` when undefined so the host atomically restores `launchByAgent[agent]`.
      const updated = await update({
        agent,
        ...(launch !== undefined ? { launch } : {}),
        ...(clearFabric ? { modelFabric: null } : {})
      })
      if (!updated) {
        return
      }
      await openBotChat(updated).catch((error: unknown) => toast.error(botErrorMessage(error)))
      return
    }
    if (
      !(await confirmAgentSwitch(bot, agent)) ||
      !(await update({
        agent,
        launch: launch ?? null,
        ...(clearFabric ? { modelFabric: null } : {})
      }))
    ) {
      return
    }
    // Legacy fallback when in-place provider switching is disabled.
    await openBotChat(bot).catch((error: unknown) => toast.error(botErrorMessage(error)))
  }
  const setModelFabricSetup = async (
    nextAgent: Bot['agent'],
    modelFabric: Bot['modelFabric'] | null
  ): Promise<void> => {
    const saved = (): void => {
      toast.success(t('pelago.modelFabric.picker.saved', 'Employee model source updated.'))
    }
    if (nextAgent === bot.agent) {
      if (await update({ modelFabric })) {
        saved()
      }
      return
    }
    const needConfirm = !isAgentSessionProviderSwitchReleased() || isBotToolsOffAgent(nextAgent)
    if (needConfirm && !(await confirmAgentSwitch(bot, nextAgent))) {
      return
    }
    const updated = await update({ agent: nextAgent, modelFabric })
    if (updated) {
      saved()
      await openBotChat(updated).catch((error: unknown) => toast.error(botErrorMessage(error)))
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <div className="min-w-0 text-sm">
          <div className="font-medium leading-[18px]">{t('settings.bots.agent', 'Agent')}</div>
          <p className="text-xs leading-4 text-muted-foreground">
            {isAgentSessionProviderSwitchReleased()
              ? t(
                  'settings.bots.agentModelLosslessDescription',
                  'Used for bot conversations and automations. Switching providers updates Home Chat and department/squad channels in place while keeping history and per-provider model settings.'
                )
              : t(
                  'settings.bots.agentModelDescription',
                  'Used for bot conversations and automations. A new model applies to new conversations; the Home Chat keeps its current one.'
                )}
          </p>
        </div>
        <BotAgentLaunchPicker
          model={menu.model}
          choices={menu.choices}
          value={{
            agent: bot.agent,
            launch: bot.launch,
            permissionMode: bot.permissionMode,
            ...(bot.modelFabric ? { modelFabric: bot.modelFabric } : {})
          }}
          worktreeId={worktreeId}
          defaultModelHint={defaultModelHint}
          withPermission={false}
          onChange={(setup) => void setAgentSetup(setup)}
        />
        <PelagoBotModelFabricPicker
          hostId={bot.hostId}
          target={hostTarget}
          agent={bot.agent}
          installedAgents={menu.choices}
          value={bot.modelFabric}
          disabled={hostOffline}
          onChange={({ agent: nextAgent, modelFabric }) =>
            void setModelFabricSetup(nextAgent, modelFabric)
          }
        />
      </div>
      <PelagoModelPolicyOverrideSection
        scope="bot"
        botId={bot.id}
        initialPolicy={bot.modelPolicy}
        target={hostTarget}
        disabled={hostOffline}
        onSaved={onPolicySaved}
      />
    </div>
  )
}
