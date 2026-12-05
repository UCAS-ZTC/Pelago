// Section navigation tabs bar for the Pelago Command Center.
import { Compass, GitBranch, Layers, LayoutDashboard, Zap } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'

export function PelagoSectionTabsBar({
  section,
  pendingApprovalCount,
  onSelectSection
}: {
  section: ZtcDashboardSection
  pendingApprovalCount: number
  onSelectSection: (section: ZtcDashboardSection) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button
        size="toolbar"
        variant={section === 'cards' ? 'secondary' : 'ghost'}
        onClick={() => onSelectSection('cards')}
      >
        <LayoutDashboard className="size-3.5" />
        <span>{t('ztc.commandCenter.tabs.cards', 'Cards')}</span>
      </Button>
      <Button
        size="toolbar"
        variant={section === 'org' ? 'secondary' : 'ghost'}
        onClick={() => onSelectSection('org')}
      >
        <GitBranch className="size-3.5" />
        <span>{t('ztc.commandCenter.tabs.org', 'Org & Governance')}</span>
        {pendingApprovalCount > 0 ? (
          <Badge
            variant="default"
            aria-label={t(
              'ztc.commandCenter.readiness.pendingApprovals',
              '{{count}} pending approvals',
              { count: pendingApprovalCount }
            )}
          >
            {pendingApprovalCount}
          </Badge>
        ) : null}
      </Button>
      <Button
        size="toolbar"
        variant={section === 'events' ? 'secondary' : 'ghost'}
        onClick={() => onSelectSection('events')}
      >
        <Zap className="size-3.5" />
        <span>{t('ztc.commandCenter.tabs.events', 'Event Rules & Stream')}</span>
      </Button>
      <Button
        size="toolbar"
        variant={section === 'shared' ? 'secondary' : 'ghost'}
        onClick={() => onSelectSection('shared')}
      >
        <Layers className="size-3.5" />
        <span>{t('ztc.commandCenter.tabs.shared', 'Shared Hub')}</span>
      </Button>
      <Button
        size="toolbar"
        variant={section === 'guide' ? 'secondary' : 'ghost'}
        onClick={() => onSelectSection('guide')}
      >
        <Compass className="size-3.5" />
        <span>{t('ztc.commandCenter.tabs.guide', 'Playbooks')}</span>
      </Button>
    </div>
  )
}
