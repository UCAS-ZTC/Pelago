// The entrances about people, rules, models and tools, for a page that is shown without the left rail (Zen Focus).
import { BookOpen, GitBranch, Layers } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  goToPelagoPlace,
  pelagoGroupName,
  pelagoGroupOf,
  useCurrentPelagoPlace
} from '@/pelago-shell/pelago-page-places'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'

export function PelagoSectionTabsBar({
  section,
  needsActionCount,
  onOpenOrg
}: {
  section: ZtcDashboardSection
  needsActionCount: number
  onOpenOrg: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const group = pelagoGroupOf(useCurrentPelagoPlace())
  const isOrg = section === 'org'
  return (
    <div className="flex w-max flex-nowrap items-center gap-1">
      <Button
        size="toolbar"
        aria-current={isOrg ? 'page' : undefined}
        variant={isOrg ? 'secondary' : 'ghost'}
        onClick={onOpenOrg}
      >
        <GitBranch className="size-3.5" aria-hidden />
        <span>{t('pelago.nav.organization', 'Organization')}</span>
        {needsActionCount > 0 ? (
          <Badge
            variant="default"
            aria-label={t('pelago.briefing.needsActionCount', 'Needs your action: {{count}}', {
              count: needsActionCount
            })}
          >
            {needsActionCount}
          </Badge>
        ) : null}
      </Button>
      {(
        [
          ['policies', BookOpen, 'policies'],
          ['models-tools', Layers, 'models']
        ] as const
      ).map(([id, Icon, first]) => (
        <Button
          key={id}
          size="toolbar"
          aria-current={group === id ? 'page' : undefined}
          variant={group === id ? 'secondary' : 'ghost'}
          onClick={() => goToPelagoPlace(first)}
        >
          <Icon className="size-3.5" aria-hidden />
          <span>{pelagoGroupName(id, t)}</span>
        </Button>
      ))}
    </div>
  )
}
