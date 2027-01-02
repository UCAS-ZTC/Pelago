// The tabs of an entrance, at the top of its page, and below them one line for who came by an old way.
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { RailPageNav, type RailPageNavItem } from '@/components/rail-page/RailPageToolbar'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import {
  goToPelagoPlace,
  pelagoGroupName,
  pelagoGroupOf,
  pelagoPlaceName,
  pelagoPlacesOfGroup,
  useCurrentPelagoPlace
} from './pelago-page-places'
import { PelagoMovedNote } from './PelagoMovedNote'

/** The column of a page with tabs: 1140 px and the gutters. */
export const PELAGO_PAGE_COLUMN = 'mx-auto w-full max-w-[74.25rem] px-(--rail-page-gutter)'
const WIDE_COLUMN = 'mx-auto w-full max-w-[min(108rem,100%)] px-(--rail-page-gutter)'

/** The tabs of the page in view; none where the page stands alone. */
export function usePelagoPageTabs(): { label: string; items: RailPageNavItem[] } | null {
  const t = useTranslate()
  const place = useCurrentPelagoPlace()
  const cloudCompatEnabled = useAppStore((s) => s.settings?.pelagoCloudCompatEnabled === true)
  const pluginSystemEnabled = useAppStore((s) => s.settings?.pluginSystemEnabled === true)
  const group = pelagoGroupOf(place)
  if (!group) {
    return null
  }
  const places = pelagoPlacesOfGroup(group, {
    isWebClient: isWebClientLocation(),
    cloudCompatEnabled,
    pluginSystemEnabled
  })
  return {
    label: pelagoGroupName(group, t),
    items: places.map((id) => ({
      key: id,
      label: pelagoPlaceName(id, t),
      current: id === place,
      onSelect: () => goToPelagoPlace(id)
    }))
  }
}

export function PelagoPageTabs(): React.JSX.Element | null {
  const tabs = usePelagoPageTabs()
  const group = pelagoGroupOf(useCurrentPelagoPlace())
  if (!tabs) {
    return null
  }
  const column = group === 'automations' ? WIDE_COLUMN : PELAGO_PAGE_COLUMN
  return (
    // The same room for a scrollbar as the page below has, so that both columns have the same edges.
    <div data-pelago-page-tabs="" className="scrollbar-sleek shrink-0 overflow-y-hidden [scrollbar-gutter:stable]">
      <div className={cn(column, group === 'automations' ? undefined : 'pt-3')}>
        <div className="border-b border-border">
          <div className="scrollbar-none h-10.5 overflow-x-auto overflow-y-hidden">
            <RailPageNav label={tabs.label} items={tabs.items} />
          </div>
        </div>
        <PelagoMovedNote />
      </div>
    </div>
  )
}
