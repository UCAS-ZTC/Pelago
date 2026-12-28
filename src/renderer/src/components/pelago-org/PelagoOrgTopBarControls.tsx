// Portaled single-row PelagoTopBar controls for the Organization chart, sized by actual TopBar inner width.
import { createPortal } from 'react-dom'
import {
  Building2,
  Flame,
  GitBranch,
  LayoutList,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { usePelagoTopBarSlots } from '@/pelago-shell/pelago-topbar-context'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'

export const ORG_TOPBAR_MIN_WIDTH = 700
export const ORG_TOPBAR_POLICY_PILL_WIDTH = 1140

export function PelagoOrgTopBarControls({
  enabled,
  topBarInnerWidth,
  viewMode,
  policyBadgeText,
  timeoutMinutes,
  chiefGroupTriage,
  terms,
  policyExpanded,
  loading,
  onViewModeChange,
  onOpenTerms,
  onOpenHotspotTeam,
  onTogglePolicy,
  onCreateDept,
  onRefresh
}: {
  enabled: boolean
  topBarInnerWidth: number
  viewMode: 'pyramid' | 'list'
  policyBadgeText: string
  timeoutMinutes: number
  chiefGroupTriage: boolean
  terms: ResolvedPelagoOrgTerminology
  policyExpanded: boolean
  loading: boolean
  onViewModeChange: (mode: 'pyramid' | 'list') => void
  onOpenTerms: () => void
  onOpenHotspotTeam?: () => void
  onTogglePolicy: () => void
  onCreateDept: () => void
  onRefresh: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const { startEl, endEl } = usePelagoTopBarSlots()

  if (!enabled || !startEl || !endEl) {
    return null
  }

  const showCtaLabel = topBarInnerWidth >= 720
  const showSecondaryLabels = topBarInnerWidth >= 760
  const showPolicyPill = topBarInnerWidth >= ORG_TOPBAR_POLICY_PILL_WIDTH

  const termsLabel = t('ztc.org.terms.btnLabel', 'Terminology ({{chief}})', {
    chief: terms.chiefLabel
  })
  const governanceLabel = t('ztc.org.strip.governanceBtn', 'Approval settings')
  const newDeptLabel = t('ztc.org.dept.newBtn', 'New {{unit}}', { unit: terms.departmentLabel })
  const refreshLabel = t('ztc.commandCenter.refresh', 'Refresh dashboard')
  const timeoutText = t('ztc.org.strip.timeout', 'Alert after {{min}} min', { min: timeoutMinutes })
  const triageText = chiefGroupTriage
    ? t('ztc.org.strip.triageOn', 'Lead replies first')
    : t('ztc.org.strip.triageOff', 'All-member replies')

  const startNode = (
    <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
      <div
        role="group"
        aria-label={t('pelago.org.viewModeAria', 'Organization view mode')}
        className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-sidebar-border/80 bg-sidebar-foreground/[0.06] p-0.5"
      >
        <button
          type="button"
          aria-pressed={viewMode === 'pyramid'}
          onClick={() => onViewModeChange('pyramid')}
          className={cn(
            'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-2xs font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none',
            viewMode === 'pyramid'
              ? 'bg-card text-foreground shadow-2xs dark:bg-sidebar-accent dark:text-sidebar-accent-foreground'
              : 'text-sidebar-foreground/70 hover:text-sidebar-foreground'
          )}
        >
          <GitBranch className="size-3 shrink-0" aria-hidden />
          <span>{t('ztc.org.pyramid.viewGraph', 'Org Chart')}</span>
        </button>
        <button
          type="button"
          aria-pressed={viewMode === 'list'}
          onClick={() => onViewModeChange('list')}
          className={cn(
            'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-2xs font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none',
            viewMode === 'list'
              ? 'bg-card text-foreground shadow-2xs dark:bg-sidebar-accent dark:text-sidebar-accent-foreground'
              : 'text-sidebar-foreground/70 hover:text-sidebar-foreground'
          )}
        >
          <LayoutList className="size-3 shrink-0" aria-hidden />
          <span>{t('ztc.org.pyramid.viewList', 'List')}</span>
        </button>
      </div>

      {showPolicyPill ? (
        <span
          title={`${policyBadgeText} · ${timeoutText} · ${triageText}`}
          className="inline-flex min-w-0 max-w-[18rem] items-center gap-1.5 rounded-full border border-sidebar-border/80 bg-card/85 px-2.5 py-0.5 text-3xs text-muted-foreground tabular-nums"
        >
          <ShieldCheck className="size-3 shrink-0 text-primary" aria-hidden />
          <span className="truncate font-medium text-foreground">{policyBadgeText}</span>
          <span className="shrink-0" aria-hidden>
            ·
          </span>
          <span className="shrink-0 whitespace-nowrap">{timeoutText}</span>
        </span>
      ) : null}
    </div>
  )

  const endNode = (
    <div className="flex shrink-0 items-center gap-1">
      {onOpenHotspotTeam ? (
        <Button
          type="button"
          size={showSecondaryLabels ? 'xs' : 'icon-xs'}
          variant="outline"
          title={t('w209.hotspotTeamTitle', '30-Day Git Hotspot Team Builder')}
          aria-label={t('w209.hotspotTeamTitle', '30-Day Git Hotspot Team Builder')}
          data-hotspot-team-trigger=""
          onClick={onOpenHotspotTeam}
        >
          <Flame className="size-3 text-primary" aria-hidden />
          {showSecondaryLabels ? <span>{t('w209.hotspotTeamShort', 'Hotspot Team')}</span> : null}
        </Button>
      ) : null}
      <Button
        type="button"
        size={showSecondaryLabels ? 'xs' : 'icon-xs'}
        variant="outline"
        title={termsLabel}
        aria-label={termsLabel}
        onClick={onOpenTerms}
      >
        <Building2 className="size-3" aria-hidden />
        {showSecondaryLabels ? <span>{t('pelago.org.termsShort', 'Terminology')}</span> : null}
      </Button>
      <Button
        type="button"
        size={showSecondaryLabels ? 'xs' : 'icon-xs'}
        variant={policyExpanded ? 'secondary' : 'outline'}
        aria-expanded={policyExpanded}
        title={governanceLabel}
        aria-label={governanceLabel}
        onClick={onTogglePolicy}
      >
        <SlidersHorizontal className="size-3" aria-hidden />
        {showSecondaryLabels ? <span>{governanceLabel}</span> : null}
      </Button>
      <Button
        type="button"
        size={showCtaLabel ? 'xs' : 'icon-xs'}
        title={newDeptLabel}
        aria-label={newDeptLabel}
        onClick={onCreateDept}
      >
        <Plus className="size-3" aria-hidden />
        {showCtaLabel ? <span>{newDeptLabel}</span> : null}
      </Button>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        disabled={loading}
        title={refreshLabel}
        aria-label={refreshLabel}
        onClick={onRefresh}
      >
        <RefreshCw
          className={cn('size-3', loading && 'animate-spin motion-reduce:animate-none')}
          aria-hidden
        />
      </Button>
    </div>
  )

  return (
    <>
      {createPortal(startNode, startEl)}
      {createPortal(endNode, endEl)}
    </>
  )
}
