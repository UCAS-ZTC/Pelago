import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { PelagoBotEmptyState, usePelagoDeskEmptyTarget } from '@/pelago-shell/PelagoBotEmptyState'
import { usePelagoCompanyDeskMounted } from '@/pelago-shell/pelago-topbar-context'
import type { AgentType } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { useBotChatPersona } from '../../bots/bot-chat-persona'
import { NativeChatEmptyState } from './NativeChatEmptyState'
import { NativeChatInstallHero } from './NativeChatInstallHero'
import type { NativeChatInstallSlotState } from './NativeChatInstallSlot'
import { useNativeChatTabOwnerWorktreeId } from '../pane/ownership/use-native-chat-tab-owner'

export function NativeChatEmptyPane(props: {
  slot: NativeChatInstallSlotState
  agent: AgentType
  tabId: string
  sessionId?: string
  composerShown?: boolean
}): React.JSX.Element {
  const { slot, agent, sessionId, composerShown = true } = props
  const worktreeId = useNativeChatTabOwnerWorktreeId(props.tabId)
  const companyDesk = usePelagoCompanyDeskMounted()
  const deskTarget = usePelagoDeskEmptyTarget(props.tabId, worktreeId, sessionId)
  // A chat in a bot's home greets as the bot (host-qualified so colliding remote folder keys never leak).
  const persona = useBotChatPersona(companyDesk && deskTarget.bot ? null : worktreeId, {
    qualified: true,
    tabHostId: deskTarget.tabHostId
  })
  if (slot.kind === 'install') {
    return <NativeChatInstallHero slot={slot} agentLabel={structuredAgentLabel(agent)} />
  }
  if (companyDesk && deskTarget.bot) {
    return (
      <PelagoBotEmptyState
        bot={deskTarget.bot}
        tabId={props.tabId}
        draftScopeKey={deskTarget.draftScopeKey}
        composerShown={composerShown}
      />
    )
  }
  return <NativeChatEmptyState kind="empty" agent={agent} persona={persona} />
}
