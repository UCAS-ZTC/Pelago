import { RailPageNav } from '@/components/rail-page/RailPageToolbar'
import { useTranslate } from '@/i18n/use-translate'
import { usePelagoPageTabs } from '@/pelago-shell/PelagoPageTabs'
import type { AutomationsPageController } from './use-automations-page-controller'

export function useAutomationsListChrome(
  controller: AutomationsPageController,
  /** Listed work besides the scheduled tasks. */
  otherCount: number
) {
  const t = useTranslate()
  const { local, list, navigation } = controller
  const { hostCatalog } = list
  const { isLoading } = local
  const label = t('auto.components.automations.AutomationsPage.77c2778945', 'Automations')
  const allHostsLoaded =
    hostCatalog.resolution.effective.kind === 'all' &&
    !local.listFilter.hostStableKeys?.length &&
    hostCatalog.loadCounts.failedHostCount === 0 &&
    hostCatalog.entries.every(
      (entry) =>
        entry.catalogState === 'removed' ||
        (entry.catalogState === 'authoritative' && entry.authorityHealth === 'fresh')
    )
  const count =
    !isLoading &&
    allHostsLoaded &&
    !list.scopedExternal.loading &&
    list.scopedExternal.failures.length === 0 &&
    !list.externalManagersUnchecked
      ? // Every listed automation, before search and filters (waits are never listed).
        list.searchCounts.hostRowCount + otherCount
      : null
  const pageTabs = usePelagoPageTabs()
  // The runs are a part of this page, not a page of their own: only it knows which of the two is open.
  const tabs = (current: 'automations' | 'runs'): React.ReactNode =>
    pageTabs ? (
      <RailPageNav
        label={pageTabs.label}
        items={pageTabs.items.map((item) =>
          item.key === 'automations'
            ? { ...item, current: current === 'automations', onSelect: navigation.showList }
            : item.key === 'runs'
              ? {
                  ...item,
                  current: current === 'runs',
                  itemProps: { 'data-contextual-tour-target': 'automations-runs' },
                  onSelect: () => {
                    hostCatalog.selectHost({ kind: 'all' })
                    navigation.showRuns()
                  }
                }
              : item
        )}
      />
    ) : null
  return { label, count, tabs }
}
