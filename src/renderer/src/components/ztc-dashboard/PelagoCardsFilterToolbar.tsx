// Compact card owner, tag, and search toolbar for Pelago Home when live cards exist.
import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import { ZTC_CARD_SHARED_OWNER_ID } from '../../../../shared/ztc-cards/ztc-card-types'
import { RailPageSearch } from '../rail-page/RailPageSearch'
import { RailPageToolbar } from '../rail-page/RailPageToolbar'

export function PelagoCardsFilterToolbar({
  bots,
  allTags,
  ownerFilter,
  tagFilter,
  search,
  onOwnerFilterChange,
  onToggleTag,
  onSearchChange
}: {
  bots: readonly Bot[]
  allTags: readonly string[]
  ownerFilter: string
  tagFilter: string | null
  search: string
  onOwnerFilterChange: (owner: string) => void
  onToggleTag: (tag: string) => void
  onSearchChange: (value: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const searchRef = useRef<HTMLInputElement>(null)
  return (
    <RailPageToolbar
      start={
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="xs"
            aria-pressed={ownerFilter === 'all'}
            variant={ownerFilter === 'all' ? 'secondary' : 'ghost'}
            onClick={() => onOwnerFilterChange('all')}
          >
            {t('ztc.commandCenter.filterAll', 'All')}
          </Button>
          <Button
            size="xs"
            aria-pressed={ownerFilter === ZTC_CARD_SHARED_OWNER_ID}
            variant={ownerFilter === ZTC_CARD_SHARED_OWNER_ID ? 'secondary' : 'ghost'}
            onClick={() => onOwnerFilterChange(ZTC_CARD_SHARED_OWNER_ID)}
          >
            {t('ztc.commandCenter.filterShared', 'Shared')}
          </Button>
          {bots.map((bot) => (
            <Button
              key={bot.id}
              size="xs"
              aria-pressed={ownerFilter === bot.id}
              variant={ownerFilter === bot.id ? 'secondary' : 'ghost'}
              onClick={() => onOwnerFilterChange(bot.id)}
            >
              {bot.name}
            </Button>
          ))}
          {allTags.map((tag) => (
            <Button
              key={tag}
              size="xs"
              aria-pressed={tagFilter === tag}
              variant={tagFilter === tag ? 'secondary' : 'outline'}
              onClick={() => onToggleTag(tag)}
            >
              #{tag}
            </Button>
          ))}
        </div>
      }
      end={
        <RailPageSearch inputRef={searchRef} hasValue={search.length > 0}>
          <Input
            ref={searchRef}
            density="compact"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t('ztc.commandCenter.searchPlaceholder', 'Filter cards…')}
            aria-label={t('ztc.commandCenter.searchAria', 'Filter dashboard cards')}
            className="min-w-40 flex-1 max-w-xs"
          />
        </RailPageSearch>
      }
    />
  )
}
