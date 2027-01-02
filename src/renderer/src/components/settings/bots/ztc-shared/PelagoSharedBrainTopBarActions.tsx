// Portaled PelagoTopBar action buttons and accessible inline fallback tab strip (for Zen Focus) for Shared Brain.
import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Plus, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { usePelagoTopBarSlots } from '@/pelago-shell/pelago-topbar-context'
import type { ZtcSharedHubTab } from '@/store/slices/ui/ui-slice-contract-core'

export function PelagoSharedBrainInlineTabs({
  currentTab,
  hasDepartments,
  hasApprovals = false,
  hostPicker,
  loading,
  offline = false,
  onSelectTab,
  onRefresh
}: {
  currentTab: ZtcSharedHubTab
  hasDepartments: boolean
  hasApprovals?: boolean
  hostPicker?: ReactNode
  loading: boolean
  offline?: boolean
  onSelectTab: (tab: ZtcSharedHubTab) => void
  onRefresh: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const deptTabs: { id: ZtcSharedHubTab; label: string }[] = hasDepartments
    ? [{ id: 'departments', label: t('pelago.shared.tabDeptMemory', 'Dept Memory') }]
    : []
  const approvalTabs: { id: ZtcSharedHubTab; label: string }[] = hasApprovals
    ? [{ id: 'approvals', label: t('pelago.shared.tabApprovalRules', 'Approval rules') }]
    : []
  const tabs: { id: ZtcSharedHubTab; label: string }[] = [
    { id: 'memory', label: t('ztc.shared.tabMemory', 'Shared Memory') },
    { id: 'instructions', label: t('ztc.shared.tabInstructions', 'Company Rules') },
    ...deptTabs,
    { id: 'vault', label: t('pelago.shared.tabVault', 'Tools and keys') },
    { id: 'defaults', label: t('ztc.shared.tabDefaults', 'Skills & Defaults') },
    { id: 'models', label: t('ztc.shared.tabModels', 'Model Routing') },
    ...approvalTabs
  ]
  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    let next: number | null = null
    if (event.key === 'ArrowRight') {
      next = (index + 1) % tabs.length
    } else if (event.key === 'ArrowLeft') {
      next = (index - 1 + tabs.length) % tabs.length
    } else if (event.key === 'Home') {
      next = 0
    } else if (event.key === 'End') {
      next = tabs.length - 1
    }
    if (next === null) {
      return
    }
    event.preventDefault()
    onSelectTab(tabs[next].id)
    tabRefs.current[next]?.focus()
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div
        className="flex flex-wrap items-center gap-1"
        role="tablist"
        aria-label={t('ztc.shared.title', 'Shared Brain')}
      >
        {tabs.map((tab, index) => {
          const selected = currentTab === tab.id
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[index] = el
              }}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onKeyDown={(event) => handleKeyDown(event, index)}
              onClick={() => onSelectTab(tab.id)}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                selected
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
              )}
            >
              {tab.label}
            </button>
          )
        })}
      </div>
      <div className="flex items-center gap-1.5">
        {hostPicker}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t('ztc.shared.refreshAria', 'Refresh Shared Brain')}
          disabled={loading || offline}
          onClick={onRefresh}
        >
          <RefreshCw
            className={cn('size-3.5', loading && 'animate-spin motion-reduce:animate-none')}
            aria-hidden
          />
        </Button>
      </div>
    </div>
  )
}

export function PelagoSharedBrainTopBarActions({
  enabled,
  showAddMemory,
  loading,
  offline = false,
  onAddMemory,
  onRefresh
}: {
  enabled: boolean
  showAddMemory: boolean
  loading: boolean
  offline?: boolean
  onAddMemory: () => void
  onRefresh: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const { endEl, availableWidth, hasInlineSubNav } = usePelagoTopBarSlots()

  if (!enabled || !endEl) {
    return null
  }

  const refreshLabel = t('ztc.shared.refreshAria', 'Refresh Shared Brain')
  const writeMemoryLabel = t('pelago.shared.writeMemoryBtn', 'Add memory')
  const canShowWrite = showAddMemory && (availableWidth === null || availableWidth >= 240)
  const canShowWriteText =
    availableWidth !== null && availableWidth >= (hasInlineSubNav ? 860 : 420)

  return createPortal(
    <div className="flex shrink-0 items-center gap-1">
      {canShowWrite ? (
        <Button
          type="button"
          size={canShowWriteText ? 'xs' : 'icon-xs'}
          disabled={offline}
          title={writeMemoryLabel}
          aria-label={writeMemoryLabel}
          onClick={onAddMemory}
        >
          <Plus className="size-3" aria-hidden />
          {canShowWriteText ? <span>{writeMemoryLabel}</span> : null}
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        title={refreshLabel}
        aria-label={refreshLabel}
        disabled={loading || offline}
        onClick={onRefresh}
      >
        <RefreshCw
          className={cn('size-3.5', loading && 'animate-spin motion-reduce:animate-none')}
          aria-hidden
        />
      </Button>
    </div>,
    endEl
  )
}
