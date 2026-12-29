import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'

/** The run list holds scheduled tasks only; this says where the other records are. */
export function RunsScopeNote(): React.JSX.Element {
  const t = useTranslate()
  const openZtcDashboardPage = useAppStore((s) => s.openZtcDashboardPage)
  return (
    <p className="flex flex-wrap items-center gap-x-1 pt-2 text-xs text-muted-foreground">
      <span>{t('pelago.automatic.runsScope', 'These are the runs of scheduled tasks. See also:')}</span>
      <Button type="button" variant="link" size="xs" onClick={() => openZtcDashboardPage('pipelines')}>
        {t('pelago.automatic.runsWorkflows', 'Workflow runs')}
      </Button>
      <Button type="button" variant="link" size="xs" onClick={() => openZtcDashboardPage('events')}>
        {t('pelago.automatic.runsEvents', 'Event history')}
      </Button>
    </p>
  )
}
