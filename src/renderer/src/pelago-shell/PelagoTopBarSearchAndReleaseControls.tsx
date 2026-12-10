// Release highlights pill and command-palette search trigger rendered on the right side of PelagoTopBar.
import { Search, Sparkles, X } from 'lucide-react'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useShortcutKeyComboDetails } from '@/lib/keyboard/useShortcutLabel'
import { useAppStore } from '@/store/index'

export function PelagoTopBarSearchAndReleaseControls({
  appVersion,
  showWhatsNewPill,
  showFullWhatsNew,
  showFullSearch,
  onOpenWhatsNew,
  onDismissWhatsNew
}: {
  appVersion: string
  showWhatsNewPill: boolean
  showFullWhatsNew: boolean
  showFullSearch: boolean
  onOpenWhatsNew: () => void
  onDismissWhatsNew: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const searchShortcutCombo = useShortcutKeyComboDetails('worktree.palette')[0] ?? null

  return (
    <>
      {showWhatsNewPill ? (
        <div className="inline-flex items-center rounded-full border border-border bg-accent/70 text-accent-foreground">
          <button
            type="button"
            data-pelago-whats-new-pill=""
            onClick={onOpenWhatsNew}
            className="inline-flex items-center gap-1 rounded-l-full py-0.5 pr-1.5 pl-2.5 text-3xs font-medium whitespace-nowrap transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Sparkles className="size-3 shrink-0" aria-hidden />
            {showFullWhatsNew ? (
              <span>{`v${appVersion} · ${t('pelago.whatsNew.pill', "What's new")}`}</span>
            ) : (
              <span>{`v${appVersion}`}</span>
            )}
          </button>
          <button
            type="button"
            aria-label={t('pelago.whatsNew.dismiss', "Dismiss What's new")}
            onClick={onDismissWhatsNew}
            className="inline-flex items-center rounded-r-full py-0.5 pr-1.5 pl-0.5 text-accent-foreground/75 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-3" aria-hidden />
          </button>
        </div>
      ) : null}

      <button
        type="button"
        onClick={() => useAppStore.getState().openModal('worktree-palette')}
        aria-label={t('pelago.topbar.search', 'Search')}
        className={cn(
          'inline-flex h-7 items-center gap-2 rounded-md border border-sidebar-border bg-sidebar-accent/45 text-2xs text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
          showFullSearch ? 'px-2.5' : 'px-2'
        )}
      >
        <Search className="size-3.5" aria-hidden />
        {showFullSearch ? (
          <>
            <span>{t('pelago.topbar.search', 'Search')}</span>
            {searchShortcutCombo ? (
              <ShortcutKeyCombo
                keys={searchShortcutCombo.keys}
                doubleTap={searchShortcutCombo.doubleTap}
                size="compact"
              />
            ) : null}
          </>
        ) : null}
      </button>
    </>
  )
}
