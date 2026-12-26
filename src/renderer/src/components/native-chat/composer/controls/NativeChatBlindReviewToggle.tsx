import { EyeOff } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'

export type NativeChatBlindReviewToggleProps = {
  /** Session or composer scope key so per-session overrides stay isolated per chat. */
  scopeKey?: string
  /** Optional controlled state; falls back to per-session override over global default. */
  enabled?: boolean
  /** Optional controlled toggle callback. */
  onToggle?: (next: boolean) => void
  disabled?: boolean
}

export function NativeChatBlindReviewToggle({
  scopeKey = 'default',
  enabled,
  onToggle,
  disabled = false
}: NativeChatBlindReviewToggleProps): React.JSX.Element {
  const t = useTranslate()
  const globalDefault = useAppStore((state) => state.settings?.blindReviewMode === true)
  const [sessionOverrides, setSessionOverrides] = useState<Record<string, boolean>>({})

  const active =
    enabled !== undefined
      ? enabled
      : Object.hasOwn(sessionOverrides, scopeKey)
        ? sessionOverrides[scopeKey]
        : globalDefault

  const handleToggle = (): void => {
    const next = !active
    if (onToggle) {
      onToggle(next)
      return
    }
    setSessionOverrides((current) => ({ ...current, [scopeKey]: next }))
  }

  const tooltipText = active
    ? t(
        'pelago.blindReview.disableTooltip',
        'Blind-Review Mode is ON: third-party plugin memory and context-injection hooks are suppressed while core governance stays active. Click to turn off for this session.'
      )
    : t(
        'pelago.blindReview.enableTooltip',
        'Enable Blind-Review Mode for this session to suppress third-party plugin memory and context-injection hooks.'
      )

  const ariaLabel = t('pelago.blindReview.toggleAriaLabel', 'Toggle Blind-Review Mode')
  const activeBadgeLabel = t('pelago.blindReview.activeBadge', 'Blind Review ON')

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {active ? (
          <Button
            type="button"
            variant="secondary"
            size="xs"
            aria-label={ariaLabel}
            aria-pressed="true"
            data-blind-review-toggle="on"
            disabled={disabled}
            onClick={handleToggle}
          >
            <EyeOff aria-hidden className="size-3.5 text-status-warning" />
            <span data-blind-review-badge="active" data-composer-label>
              {activeBadgeLabel}
            </span>
          </Button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={ariaLabel}
            aria-pressed="false"
            data-blind-review-toggle="off"
            disabled={disabled}
            onClick={handleToggle}
          >
            <EyeOff aria-hidden className="size-3.5 text-muted-foreground" />
          </Button>
        )}
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {tooltipText}
      </TooltipContent>
    </Tooltip>
  )
}
