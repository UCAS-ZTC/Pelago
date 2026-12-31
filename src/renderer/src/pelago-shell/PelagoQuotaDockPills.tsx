// Shared floating-terminal button used in both Company Mode's sidebar footer and Engineering Mode's status bar.
import React from 'react'
import { PanelsTopLeft } from 'lucide-react'
import { FloatingTerminalIconContextMenu } from '@/components/floating-terminal/trigger/FloatingTerminalIconContextMenu'
import { TOGGLE_FLOATING_TERMINAL_EVENT } from '@/components/floating-terminal/workspace/floating-workspace-open-intent'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '@/components/status-bar/composition/status-bar-context-menu-policy'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { withShortcutHint } from '@/lib/keyboard/with-shortcut-hint'

export function DockFloatingTerminalButton({
  actionLabel,
  shortcut,
  showAttentionDot,
  variant = 'dock'
}: {
  actionLabel: string
  shortcut: string | null
  showAttentionDot: boolean
  variant?: 'dock' | 'compact'
}): React.JSX.Element {
  const t = useTranslate()
  const ariaLabel = showAttentionDot
    ? t(
        'auto.components.status.bar.StatusBar.floatingTerminalNewActivity',
        '{{label}}, new activity',
        { label: actionLabel }
      )
    : actionLabel

  return (
    <span {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS} className="inline-flex shrink-0 items-center">
      <FloatingTerminalIconContextMenu currentLocation="status-bar" className="relative inline-flex">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className={cn(
                'relative inline-flex shrink-0 cursor-pointer items-center justify-center transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                variant === 'dock'
                  ? 'size-6 rounded-md text-sidebar-foreground/75'
                  : 'size-[18px] rounded border border-border/75 bg-secondary/80 text-secondary-foreground'
              )}
              aria-label={ariaLabel}
              onClick={() => {
                window.dispatchEvent(new CustomEvent(TOGGLE_FLOATING_TERMINAL_EVENT))
              }}
            >
              <PanelsTopLeft className="size-3.5" aria-hidden />
              {showAttentionDot ? (
                <span
                  aria-hidden
                  data-floating-terminal-attention=""
                  className="pointer-events-none absolute right-0.5 top-0.5 size-1.5 rounded-full bg-status-warning-text ring-1 ring-card"
                />
              ) : null}
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={6}>
            {withShortcutHint(actionLabel, shortcut)}
          </TooltipContent>
        </Tooltip>
      </FloatingTerminalIconContextMenu>
    </span>
  )
}
