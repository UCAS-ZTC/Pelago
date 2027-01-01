import { ArrowDown, ArrowUp, Columns2, Rows2 } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useShortcutKeyDetails } from '@/lib/keyboard/useShortcutLabel'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { useDiffNavigation } from '../../diff/review/diff-navigation-context'

export function EditorPanelDiffControls({
  sideBySide,
  onToggleSideBySide
}: {
  sideBySide: boolean
  onToggleSideBySide: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { changeCount, goToPreviousDiff, goToNextDiff } = useDiffNavigation()
  const previousChangeShortcut = useShortcutKeyDetails('editor.previousChange')
  const nextChangeShortcut = useShortcutKeyDetails('editor.nextChange')

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors flex-shrink-0"
            onClick={onToggleSideBySide}
          >
            {sideBySide ? <Rows2 size={14} /> : <Columns2 size={14} />}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {sideBySide
            ? t('auto.components.editor.EditorPanelHeader.94756f08ba', 'Switch to inline diff')
            : t(
                'auto.components.editor.EditorPanelHeader.e836faacfa',
                'Switch to side-by-side diff'
              )}
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors flex-shrink-0 disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-muted-foreground"
            onClick={goToPreviousDiff}
            aria-label={t(
              'auto.components.editor.EditorPanelHeader.2076ecfc9c',
              'Previous change'
            )}
            disabled={changeCount === 0}
          >
            <ArrowUp size={14} />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {t('auto.components.editor.EditorPanelHeader.2076ecfc9c', 'Previous change')}
          {previousChangeShortcut.keys.length > 0 && (
            <ShortcutKeyCombo
              keys={previousChangeShortcut.keys}
              doubleTap={previousChangeShortcut.doubleTap}
              className="ml-1.5"
            />
          )}
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors flex-shrink-0 disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-muted-foreground"
            onClick={goToNextDiff}
            aria-label={t('auto.components.editor.EditorPanelHeader.631dab0df3', 'Next change')}
            disabled={changeCount === 0}
          >
            <ArrowDown size={14} />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {t('auto.components.editor.EditorPanelHeader.631dab0df3', 'Next change')}
          {nextChangeShortcut.keys.length > 0 && (
            <ShortcutKeyCombo
              keys={nextChangeShortcut.keys}
              doubleTap={nextChangeShortcut.doubleTap}
              className="ml-1.5"
            />
          )}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
