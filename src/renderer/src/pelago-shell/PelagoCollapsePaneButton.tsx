// Titlebar Collapse pane button shown when a single split pane is expanded in PelagoTopBar.
import { Minimize2 } from 'lucide-react'
import { selectActiveTerminalChromeState } from '@/app-shell/chrome/active-terminal-chrome-selector'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { TOGGLE_TERMINAL_PANE_EXPAND_EVENT } from '@/constants/terminal'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'

export function PelagoCollapsePaneButton({
  activeTabCanExpand,
  isEngineeringMode
}: {
  activeTabCanExpand: boolean
  isEngineeringMode: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('auto.App.c1cf0b0e4a', 'Collapse pane')

  const handleCollapsePane = (): void => {
    const { effectiveActiveTabId } = selectActiveTerminalChromeState(useAppStore.getState())
    if (!effectiveActiveTabId) {
      return
    }
    window.dispatchEvent(
      new CustomEvent(TOGGLE_TERMINAL_PANE_EXPAND_EVENT, {
        detail: { tabId: effectiveActiveTabId }
      })
    )
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size={isEngineeringMode ? 'icon-xs' : 'icon-toolbar'}
          variant="ghost"
          data-pelago-collapse-pane=""
          aria-label={label}
          disabled={!activeTabCanExpand}
          onClick={handleCollapsePane}
        >
          <Minimize2 className="size-3.5" aria-hidden />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
