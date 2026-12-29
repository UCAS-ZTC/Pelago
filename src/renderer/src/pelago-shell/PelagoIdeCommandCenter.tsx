// Centered live Command Center search capsule and shortcut controller in PelagoTopBar (Engineering IDE).
import { useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { isMacUserAgent } from '@/app-shell/platform/user-agent-platform'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { basename } from '@/lib/path'
import { useAppStore } from '@/store/index'
import { PelagoCommandCenterPalette } from './PelagoCommandCenterPalette'
import { usePelagoIdeFocusedFileId } from './pelago-ide-focused-file'

export function PelagoIdeCommandCenter({
  activeWorktreeId,
  workspaceLabel,
  isEngineeringMode,
  isCodeProjectView
}: {
  activeWorktreeId: string | null
  workspaceLabel: string
  isEngineeringMode: boolean
  isCodeProjectView: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const isMac = isMacUserAgent()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [initialQuery, setInitialQuery] = useState('')

  const focusedFileId = usePelagoIdeFocusedFileId(activeWorktreeId)
  const activeFilePath = useAppStore((s) => {
    if (!activeWorktreeId || !focusedFileId) {
      return null
    }
    return (
      s.openFiles.find((file) => file.id === focusedFileId && file.worktreeId === activeWorktreeId)
        ?.relativePath ?? null
    )
  })

  useEffect(() => {
    if (!isEngineeringMode || !isCodeProjectView) {
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing || event.key === 'Process' || event.repeat) {
        return
      }
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('[data-shortcut-recorder-active]') !== null) {
        return
      }
      const state = useAppStore.getState()
      if (state.activeModal !== 'none') {
        return
      }
      const isTerminal =
        target instanceof HTMLElement && target.classList.contains('xterm-helper-textarea')
      const terminalFirst = state.settings?.terminalShortcutPolicy === 'terminal-first'
      const key = event.key.toLowerCase()
      const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey

      if (mod && !event.altKey && key === 'p') {
        if (isTerminal && terminalFirst) {
          return
        }
        event.preventDefault()
        event.stopImmediatePropagation()
        setInitialQuery(event.shiftKey ? '>' : '')
        setPaletteOpen(true)
        return
      }

      if (
        event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        key === 'r' &&
        !isTerminal &&
        target?.closest('[data-browser-pane]') === null
      ) {
        event.preventDefault()
        event.stopImmediatePropagation()
        setInitialQuery('@')
        setPaletteOpen(true)
      }
    }

    addAppKeyListener('keydown', onKeyDown, { first: true })
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [isCodeProjectView, isEngineeringMode, isMac])

  const activeFileName = activeFilePath ? basename(activeFilePath) : null
  const displayLabel = activeFileName
    ? `${activeFileName} · ${workspaceLabel}`
    : workspaceLabel || t('pelago.commandCenter.placeholder', 'Search files or type > for commands')
  const shortcutHint = isMac ? '⌘P' : 'Ctrl+P'

  return (
    <>
      <button
        type="button"
        data-pelago-nodrag=""
        data-pelago-ide-command-center=""
        aria-label={t(
          'pelago.commandCenter.triggerAria',
          'Open Command Center (search files, run commands, or switch workspaces)'
        )}
        onClick={() => {
          setInitialQuery('')
          setPaletteOpen(true)
        }}
        className={cn(
          'flex h-6.5 w-full max-w-[380px] min-w-0 cursor-pointer items-center gap-2 rounded-md border border-sidebar-border/80 bg-background/60 px-2.5 text-xs text-sidebar-foreground/80 shadow-2xs transition-colors',
          'hover:border-border hover:bg-background/90 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring'
        )}
      >
        <Search className="size-3.5 shrink-0 text-sidebar-foreground/55" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-center font-medium">{displayLabel}</span>
        <kbd className="hidden shrink-0 rounded border border-sidebar-border/75 bg-sidebar/70 px-1.5 py-0.5 font-mono text-3xs leading-none text-sidebar-foreground/65 sm:inline-block">
          {shortcutHint}
        </kbd>
      </button>

      <PelagoCommandCenterPalette
        open={paletteOpen}
        initialQuery={initialQuery}
        isMac={isMac}
        onOpenChange={setPaletteOpen}
      />
    </>
  )
}
