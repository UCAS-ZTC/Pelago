// Compact PelagoTopBar popover replacing the full-width Briefing card filter bar in Company Desk mode.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Filter, RotateCcw, Search, X } from 'lucide-react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import {
  hasVisibleOverlay,
  OVERLAY_LAYER_SELECTOR
} from '@/lib/overlay-interaction/visible-overlay'
import { usePelagoTopBarSlots } from '@/pelago-shell/pelago-topbar-context'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../../shared/bot-types'
import { keybindingMatchesAction } from '../../../../shared/keybindings/matching'
import { ZTC_CARD_SHARED_OWNER_ID } from '../../../../shared/ztc-cards/ztc-card-types'
import { PelagoCardsFilterToolbar } from './PelagoCardsFilterToolbar'

const BLOCKED_FIND_SCOPE = [
  OVERLAY_LAYER_SELECTOR,
  '[inert]',
  '[data-pelago-right-sidebar-slot]',
  '[data-native-chat-root]',
  '[data-native-chat-rail-panel]',
  '[data-browser-page-pane-id]',
  '[data-browser-overlay-tab-id]',
  '[data-terminal-tab-id]',
  '.monaco-editor'
].join(', ')

function isEditableTarget(el: Element): boolean {
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement ||
    (el instanceof HTMLElement && el.isContentEditable)
  )
}

export function PelagoBriefingFilterSlot(props: {
  inTopBar: boolean
  bots: readonly Bot[]
  allTags: readonly string[]
  ownerFilter: string
  tagFilter: string | null
  search: string
  totalCount: number
  filteredCount: number
  onOwnerFilterChange: (owner: string) => void
  onToggleTag: (tag: string) => void
  onSearchChange: (value: string) => void
  onReset: () => void
}): React.JSX.Element | null {
  const { startEl } = usePelagoTopBarSlots()
  if (props.inTopBar) {
    return startEl ? createPortal(<PelagoCardsFilterPopover {...props} />, startEl) : null
  }
  return <PelagoCardsFilterToolbar {...props} />
}

export function PelagoCardsFilterPopover({
  bots,
  allTags,
  ownerFilter,
  tagFilter,
  search,
  totalCount,
  filteredCount,
  onOwnerFilterChange,
  onToggleTag,
  onSearchChange,
  onReset
}: {
  bots: readonly Bot[]
  allTags: readonly string[]
  ownerFilter: string
  tagFilter: string | null
  search: string
  totalCount: number
  filteredCount: number
  onOwnerFilterChange: (owner: string) => void
  onToggleTag: (tag: string) => void
  onSearchChange: (value: string) => void
  onReset: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const titleId = useId()
  const [open, setOpen] = useState(false)
  const openRef = useRef(open)
  useLayoutEffect(() => {
    openRef.current = open
  }, [open])
  const searchRef = useRef<HTMLInputElement>(null)

  const trimmedSearch = search.trim()
  const activeCount =
    (ownerFilter !== 'all' ? 1 : 0) + (tagFilter !== null ? 1 : 0) + (trimmedSearch ? 1 : 0)

  const ownerLabel =
    ownerFilter === 'all'
      ? t('ztc.commandCenter.filterAll', 'All')
      : ownerFilter === ZTC_CARD_SHARED_OWNER_ID
        ? t('ztc.commandCenter.filterShared', 'Shared')
        : (bots.find((b) => b.id === ownerFilter)?.name ?? t('ztc.commandCenter.filterAll', 'All'))

  const summaryText =
    activeCount === 0
      ? t('pelago.briefing.filterAllPill', 'Filter · All')
      : ownerFilter !== 'all'
        ? ownerLabel
        : tagFilter
          ? `#${tagFilter}`
          : trimmedSearch

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing || isWebClientLocation()) {
        return
      }
      const { keybindings, activeModal } = useAppStore.getState()
      if (activeModal !== 'none') {
        return
      }
      if (!keybindingMatchesAction('page.search', event, getShortcutPlatform(), keybindings)) {
        return
      }
      if (openRef.current && searchRef.current) {
        event.preventDefault()
        searchRef.current.focus()
        searchRef.current.select()
        return
      }
      if (hasVisibleOverlay()) {
        return
      }
      const target =
        event.target instanceof Element
          ? event.target
          : event.target instanceof Node
            ? event.target.parentElement
            : null
      if (target && target !== document.body && target !== document.documentElement) {
        if (target.closest(BLOCKED_FIND_SCOPE) || isEditableTarget(target)) {
          return
        }
      }
      event.preventDefault()
      event.stopPropagation()
      setOpen(true)
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [])

  const chipClass = (active: boolean) =>
    cn(
      'inline-flex h-6 max-w-[9.5rem] cursor-pointer items-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
      active
        ? 'border-primary/60 bg-accent text-accent-foreground'
        : 'border-border bg-background text-foreground/85 hover:bg-accent/60'
    )

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-pelago-briefing-filter-trigger=""
          title={t('pelago.briefing.filterAria', 'Filter briefing cards')}
          aria-label={`${summaryText} — ${t('pelago.briefing.filterAria', 'Filter briefing cards')}`}
          className={cn(
            'inline-flex h-7 min-w-0 max-w-[12.5rem] items-center gap-1.5 rounded-full border px-2.5 text-2xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            activeCount > 0
              ? 'border-primary/60 bg-accent text-accent-foreground'
              : 'border-border/80 bg-card/85 text-foreground/85 hover:bg-accent hover:text-accent-foreground'
          )}
        >
          <Filter className="size-3 shrink-0 opacity-75" aria-hidden />
          <span className="truncate">{summaryText}</span>
          {activeCount > 0 ? (
            <span className="shrink-0 rounded-full bg-primary/15 px-1.5 text-3xs font-semibold text-foreground tabular-nums">
              {filteredCount}/{totalCount}
            </span>
          ) : null}
          <ChevronDown className="size-3 shrink-0 opacity-60" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        aria-labelledby={titleId}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          searchRef.current?.focus()
          searchRef.current?.select()
        }}
        className="w-80 max-w-[calc(100vw-1.5rem)]"
      >
        <div className="space-y-3 p-3">
          <div className="flex items-center justify-between gap-2">
            <span id={titleId} className="text-xs font-semibold text-foreground">
              {t('pelago.briefing.filterTitle', 'Filter cards')}
            </span>
            <div className="flex items-center gap-1.5">
              <Badge variant="secondary">
                <span className="tabular-nums">
                  {filteredCount}/{totalCount}
                </span>
              </Badge>
              {activeCount > 0 ? (
                <Button size="xs" variant="ghost" onClick={onReset}>
                  <RotateCcw className="size-3" aria-hidden />
                  <span>{t('pelago.briefing.filterReset', 'Reset')}</span>
                </Button>
              ) : null}
            </div>
          </div>

          <div className="relative flex h-7 items-center rounded-md border border-border bg-background px-2.5 focus-within:ring-2 focus-within:ring-ring">
            <Search
              className="pointer-events-none mr-1.5 size-3.5 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <input
              ref={searchRef}
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={t('ztc.commandCenter.searchPlaceholder', 'Filter cards…')}
              aria-label={t('ztc.commandCenter.searchAria', 'Filter dashboard cards')}
              className="min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            {search.length > 0 ? (
              <button
                type="button"
                aria-label={t('pelago.briefing.filterClearSearch', 'Clear search')}
                onClick={() => onSearchChange('')}
                className="ml-1 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <X className="size-3" aria-hidden />
              </button>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <div className="text-3xs font-medium text-muted-foreground">
              {t('pelago.briefing.filterOwnerGroup', 'Scope & employee')}
            </div>
            <div className="scrollbar-sleek flex max-h-32 flex-wrap gap-1 overflow-y-auto">
              <button
                type="button"
                aria-pressed={ownerFilter === 'all'}
                className={chipClass(ownerFilter === 'all')}
                onClick={() => onOwnerFilterChange('all')}
              >
                {t('ztc.commandCenter.filterAll', 'All')}
              </button>
              <button
                type="button"
                aria-pressed={ownerFilter === ZTC_CARD_SHARED_OWNER_ID}
                className={chipClass(ownerFilter === ZTC_CARD_SHARED_OWNER_ID)}
                onClick={() => onOwnerFilterChange(ZTC_CARD_SHARED_OWNER_ID)}
              >
                {t('ztc.commandCenter.filterShared', 'Shared')}
              </button>
              {bots.map((bot) => (
                <button
                  key={bot.id}
                  type="button"
                  aria-pressed={ownerFilter === bot.id}
                  className={chipClass(ownerFilter === bot.id)}
                  onClick={() => onOwnerFilterChange(bot.id)}
                >
                  <span className="truncate">{bot.name}</span>
                </button>
              ))}
            </div>
          </div>

          {allTags.length > 0 ? (
            <div className="space-y-1.5">
              <div className="text-3xs font-medium text-muted-foreground">
                {t('pelago.briefing.filterTagGroup', 'Tags')}
              </div>
              <div className="scrollbar-sleek flex max-h-28 flex-wrap gap-1 overflow-y-auto">
                {allTags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={tagFilter === tag}
                    className={chipClass(tagFilter === tag)}
                    onClick={() => onToggleTag(tag)}
                  >
                    <span className="truncate">#{tag}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  )
}
