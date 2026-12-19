import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

type FloatingTerminalOrchestrationCardProps = {
  visible: boolean
  onDismiss: () => void
  onEnable: () => void
}

export function renderFloatingTerminalOrchestrationCard(
  { visible, onDismiss, onEnable }: FloatingTerminalOrchestrationCardProps,
  t: Translate = translate
): React.JSX.Element | null {
  if (!visible) {
    return null
  }
  return (
    <div
      className="relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-card/95 px-3 py-2 text-card-foreground"
      data-floating-terminal-no-drag
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-xs font-medium">
          {t(
            'auto.components.floating.terminal.FloatingTerminalPanel.2a3c5ddf5e',
            'Enable orchestration'
          )}
        </p>
        <p className="text-2xs leading-4 text-muted-foreground">
          {t(
            'auto.components.floating.terminal.FloatingTerminalPanel.8cf80db43b',
            'Set up the Orca CLI and agent skill so agents can coordinate through Orca.'
          )}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button type="button" variant="ghost" size="xs" onClick={onDismiss}>
          {t('auto.components.floating.terminal.FloatingTerminalPanel.adc281394d', 'Dismiss')}
        </Button>
        <Button type="button" variant="default" size="xs" onClick={onEnable}>
          {t('auto.components.floating.terminal.FloatingTerminalPanel.bbc177f98f', 'Enable')}
        </Button>
      </div>
    </div>
  )
}
