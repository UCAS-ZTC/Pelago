import { ArrowRight } from 'lucide-react'
import { AgentVariantIcon } from '@/components/agent/icons/AgentVariantIcon'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { isTuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent-config'
import { NativeChatDividerRow } from '../../NativeChatDividerRow'
import {
  hasHarnessSwitchDetails,
  PelagoHarnessSwitchDetailsPopover,
  type HarnessSwitchedLook
} from './PelagoHarnessSwitchDetailsPopover'

function HarnessBadge({ agent, strong }: { agent: string; strong?: boolean }): React.JSX.Element {
  const label = structuredAgentLabel(agent)
  return (
    <span
      className={
        strong
          ? 'inline-flex items-center gap-1 font-medium text-chat-foreground'
          : 'inline-flex items-center gap-1'
      }
    >
      {isTuiAgent(agent) ? <AgentVariantIcon agent={agent} size={12} /> : null}
      <span>{label}</span>
    </span>
  )
}

/** A quiet inline divider showing where the chat switched harnesses, expandable when handoff details exist. */
export function NativeChatHarnessSwitchedRow({
  look
}: {
  look: HarnessSwitchedLook
}): React.JSX.Element {
  const t = useTranslate()
  const fromLabel = structuredAgentLabel(look.fromAgent)
  const toLabel = structuredAgentLabel(look.toAgent)
  const label = t(
    'components.native-chat.notices.harnessSwitched',
    'Switched from {{from}} to {{to}}',
    { from: fromLabel, to: toLabel }
  )
  if (hasHarnessSwitchDetails(look)) {
    return (
      <div
        data-native-chat-find-skip
        className="flex items-center gap-3 py-2 text-xs text-chat-foreground-faint"
      >
        <span aria-hidden="true" className="h-px min-w-6 flex-1 bg-border" />
        <PelagoHarnessSwitchDetailsPopover look={look} ariaLabel={label} />
        <span aria-hidden="true" className="h-px min-w-6 flex-1 bg-border" />
      </div>
    )
  }
  return (
    <NativeChatDividerRow label={label}>
      <span data-native-chat-harness-switched="true" className="inline-flex items-center gap-1.5">
        <HarnessBadge agent={look.fromAgent} />
        <ArrowRight aria-hidden="true" className="size-3 shrink-0 opacity-60" />
        <HarnessBadge agent={look.toAgent} strong />
      </span>
    </NativeChatDividerRow>
  )
}
