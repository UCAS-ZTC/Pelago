// Compact Agent / Plan / Ask mode selector shared by Turn 1 composer and active IDE agent session header.
import { Infinity as InfinityIcon } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatIdeAgentMode } from '@/components/native-chat/session/options/structured/native-chat-ide-mode-context'

export type IdeAgentMode = NativeChatIdeAgentMode

export function PelagoIdeAgentModeSelector({
  agentMode,
  onModeChange,
  side = 'top',
  disabled = false
}: {
  agentMode: IdeAgentMode
  onModeChange: (mode: IdeAgentMode) => void
  side?: 'top' | 'bottom'
  disabled?: boolean
}): React.JSX.Element {
  const t = useTranslate()

  const modeLabel =
    agentMode === 'plan'
      ? t('pelago.ide.modePlan', 'Plan')
      : agentMode === 'ask'
        ? t('pelago.ide.modeAsk', 'Ask (Read-only)')
        : t('pelago.ide.modeAgent', 'Agent')
  const modeTooltip =
    agentMode === 'plan'
      ? t('pelago.ide.modePlanTooltip', 'Plan mode — propose an implementation plan before editing')
      : agentMode === 'ask'
        ? t(
            'pelago.ide.modeAskTooltip',
            'Ask mode — read-only Q&A / plan mode without editing files'
          )
        : t('pelago.ide.modeAgentTooltip', 'Agent mode — edit files and run workspace tools')

  return (
    <DropdownMenu modal={false}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={disabled}
              data-pelago-ide-agent-mode-trigger=""
              data-pelago-ide-agent-mode={agentMode}
              aria-label={t('pelago.ide.agentModeAria', 'Agent interaction mode')}
              className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border bg-muted/60 px-2 text-3xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45"
            >
              <InfinityIcon className="size-3 shrink-0" aria-hidden />
              <span className="whitespace-nowrap">{modeLabel}</span>
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side={side} sideOffset={4}>
          {modeTooltip}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent side={side} align="start" sideOffset={4}>
        <DropdownMenuRadioGroup
          value={agentMode}
          onValueChange={(val) => {
            if (val === 'agent' || val === 'plan' || val === 'ask') {
              onModeChange(val)
            }
          }}
        >
          <DropdownMenuRadioItem
            value="agent"
            indicator="check"
            title={t(
              'pelago.ide.modeAgentTooltip',
              'Agent mode — edit files and run workspace tools'
            )}
          >
            {t('pelago.ide.modeAgent', 'Agent')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem
            value="plan"
            indicator="check"
            title={t(
              'pelago.ide.modePlanTooltip',
              'Plan mode — propose an implementation plan before editing'
            )}
          >
            {t('pelago.ide.modePlan', 'Plan')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem
            value="ask"
            indicator="check"
            title={t(
              'pelago.ide.modeAskTooltip',
              'Ask mode — read-only Q&A / plan mode without editing files'
            )}
          >
            {t('pelago.ide.modeAsk', 'Ask (Read-only)')}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
