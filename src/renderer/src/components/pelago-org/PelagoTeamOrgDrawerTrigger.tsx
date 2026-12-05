// Narrow-viewport slide-over trigger for PelagoTeamOrgSidebar inside ZtcDashboardPage when embedded pane folds (<46rem).
import { useState } from 'react'
import { PanelLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoOrgRpcTarget, PelagoOrgStateSnapshot } from './pelago-org-client'
import { PelagoTeamOrgSidebar } from './PelagoTeamOrgSidebar'

export function PelagoTeamOrgDrawerTrigger({
  hostId,
  target,
  bots,
  orgState,
  onRefreshOrg,
  onNavigateTeamSection
}: {
  hostId: ExecutionHostId
  target?: PelagoOrgRpcTarget
  bots: readonly Bot[]
  orgState?: PelagoOrgStateSnapshot | null
  onRefreshOrg?: () => Promise<void>
  onNavigateTeamSection: (section: ZtcDashboardSection) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)

  return (
    <div className="hidden @max-[46rem]/rail-page:flex">
      <Button
        size="xs"
        variant="outline"
        aria-label={t('ztc.team.sidebar.aria', 'Bot Team Org Tree')}
        onClick={() => setOpen(true)}
      >
        <PanelLeft className="size-3.5" />
        <span>{t('ztc.team.sidebar.title', 'Bot Team')}</span>
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" showCloseButton={false}>
          <SheetTitle className="sr-only">
            {t('ztc.team.sidebar.aria', 'Bot Team Org Tree')}
          </SheetTitle>
          <SheetDescription className="sr-only">
            {t('ztc.team.sidebar.aria', 'Bot Team Org Tree')}
          </SheetDescription>
          <PelagoTeamOrgSidebar
            key={`drawer:${hostId}`}
            hostId={hostId}
            target={target}
            bots={bots}
            orgState={orgState}
            onRefreshOrg={onRefreshOrg}
            variant="sidebar"
            onNavigateTeamSection={(section) => {
              setOpen(false)
              onNavigateTeamSection(section)
            }}
          />
        </SheetContent>
      </Sheet>
    </div>
  )
}
