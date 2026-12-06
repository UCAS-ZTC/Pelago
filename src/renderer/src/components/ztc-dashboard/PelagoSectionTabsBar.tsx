// Team domain 3-tab navigation bar (Org & Governance / Shared Brain / Playbooks & Templates).
import { Compass, GitBranch, Layers } from 'lucide-react'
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
    <div className="flex w-max flex-nowrap items-center gap-1">
      <Button
        size="toolbar"
        aria-current={section === 'org' ? 'page' : undefined}
        variant={section === 'org' ? 'secondary' : 'ghost'}
        onClick={() => onSelectSection('org')}
      >
        <GitBranch className="size-3.5" aria-hidden />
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
        aria-current={section === 'shared' ? 'page' : undefined}
        variant={section === 'shared' ? 'secondary' : 'ghost'}
        onClick={() => onSelectSection('shared')}
      >
        <Layers className="size-3.5" aria-hidden />
        <span>{t('ztc.commandCenter.tabs.shared', 'Shared Hub')}</span>
      </Button>
      <Button
        size="toolbar"
        aria-current={section === 'guide' ? 'page' : undefined}
        variant={section === 'guide' ? 'secondary' : 'ghost'}
        onClick={() => onSelectSection('guide')}
      >
        <Compass className="size-3.5" aria-hidden />
        <span>{t('ztc.commandCenter.tabs.guide', 'Playbooks')}</span>
      </Button>
    </div>
  )
}
