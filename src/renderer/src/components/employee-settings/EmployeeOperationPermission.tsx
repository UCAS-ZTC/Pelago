// How far an employee's new sessions go without asking; "Same as chats" follows the chat setting.
import { useId } from 'react'
import {
  NATIVE_CHAT_PERMISSION_MODE_ICONS,
  nativeChatPermissionModeDescription,
  nativeChatPermissionModeLabel
} from '@/components/native-chat/session/options/controls/native-chat-permission-mode-labels'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import {
  AGENT_CHAT_PERMISSION_MODES,
  type AgentChatPermissionMode
} from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import {
  agentChatPermissionModes,
  chatAsksNoApprovals,
  savedChatPermissionMode
} from '../../../../shared/agent-launch/permissions/agent-chat-permission-support'
import type { Bot } from '../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'
import { EmployeeSettingsField } from './EmployeeSettingsParts'

const SAME_AS_CHATS = 'inherit'

export function EmployeeOperationPermission({
  bot,
  disabled,
  update
}: {
  bot: Bot
  disabled: boolean
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const support = agentChatPermissionModes(bot.agent)
  // An agent that asks no approvals only ever runs with full access.
  const asksNoApprovals = chatAsksNoApprovals(bot.agent)
  const saved =
    support && bot.permissionMode
      ? savedChatPermissionMode(support, bot.permissionMode)
      : bot.permissionMode
  const current: AgentChatPermissionMode | null = asksNoApprovals ? 'full-access' : (saved ?? null)
  const modes: readonly AgentChatPermissionMode[] = asksNoApprovals
    ? ['full-access']
    : (support?.modes ?? AGENT_CHAT_PERMISSION_MODES)
  const description = current
    ? nativeChatPermissionModeDescription(current, bot.agent, t)
    : t(
        'settings.bots.permissionSameAsChatsDescription',
        'Starts like any new chat, from your chat permission setting.'
      )
  return (
    <EmployeeSettingsField
      label={t('pelago.employeeSettings.operationPermission', 'Operation permission')}
      htmlFor={id}
      hint={
        <>
          {description}
          {asksNoApprovals || current === null ? null : (
            <>
              {' '}
              {t(
                'settings.bots.permissionsDescription',
                'The starting permission for new sessions. Anything beyond it asks in the session.',
                { name: bot.name }
              )}
            </>
          )}
        </>
      }
    >
      <Select
        value={current ?? SAME_AS_CHATS}
        disabled={disabled || asksNoApprovals}
        onValueChange={(next) =>
          void update({ permissionMode: modes.find((mode) => mode === next) ?? null })
        }
      >
        <SelectTrigger id={id} className="w-full min-w-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {asksNoApprovals ? null : (
            <SelectItem value={SAME_AS_CHATS}>
              {t('settings.bots.permissionSameAsChats', 'Same as chats')}
            </SelectItem>
          )}
          {modes.map((mode) => {
            const Icon = NATIVE_CHAT_PERMISSION_MODE_ICONS[mode]
            return (
              <SelectItem key={mode} value={mode}>
                <Icon />
                {nativeChatPermissionModeLabel(mode, t)}
              </SelectItem>
            )
          })}
        </SelectContent>
      </Select>
    </EmployeeSettingsField>
  )
}
