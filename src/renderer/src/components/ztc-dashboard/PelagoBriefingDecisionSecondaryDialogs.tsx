// Focused dialogs for external CLI asks, scheduled-task needs-owner notices, and restart-check findings.
import { ArrowRight, Check, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'
import { PelagoNeedsYouAutomationActions } from './PelagoNeedsYouAutomationActions'
import { PelagoRestartCheckInboxRow } from './PelagoRestartCheckInboxRow'
import type { PelagoNeedsYouItem } from './pelago-needs-you-inbox-items'

export function PelagoBriefingDecisionSecondaryDialogs({
  item,
  hostId,
  target,
  busyIds,
  onClose,
  onOpenPlace,
  onNavigateSection,
  onRefreshOrg,
  onResolveCliAsk,
  onResolveAutomationNeedsOwner,
  onPauseBotSchedulesToday,
  onResumeBotSchedulesToday
}: {
  item: PelagoNeedsYouItem
  hostId: ExecutionHostId
  target: PelagoOrgRpcTarget
  busyIds: ReadonlySet<string>
  onClose: () => void
  onOpenPlace: (item: PelagoNeedsYouItem) => void
  onNavigateSection: (section: ZtcDashboardSection) => void
  onRefreshOrg: () => Promise<void>
  onResolveCliAsk: (
    askId: string,
    decision: 'allow' | 'deny',
    expectedScreenAskId: string
  ) => Promise<boolean>
  onResolveAutomationNeedsOwner: (automationId: string) => Promise<boolean>
  onPauseBotSchedulesToday: (botId: string, dayKey: string, sourceAutomationId: string) => Promise<boolean>
  onResumeBotSchedulesToday: (botId: string, dayKey: string) => Promise<boolean>
}): React.JSX.Element | null {
  const t = useTranslate()

  if (item.kind === 'external-cli-ask') {
    const busy = busyIds.has(item.id)
    return (
      <Dialog open onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}>
        <DialogContent
          size="confirm"
          busy={busy}
          data-pelago-briefing-cli-ask-dialog={item.ask.askId}
          className="sm:max-w-lg"
        >
          <DialogHeader>
            <DialogTitle>{item.title}</DialogTitle>
            <DialogDescription>{item.subtitle}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Badge variant="referenceLabel" data-pelago-screen-ask-id={item.screenAskId}>
              <span>{item.screenAskId}</span>
            </Badge>
            {item.ask.command ? (
              <pre className="scrollbar-sleek max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted/30 p-2.5 font-mono text-xs text-foreground">
                {item.ask.command}
              </pre>
            ) : null}
            {item.ask.detail ? (
              <p className="text-xs leading-relaxed text-muted-foreground">{item.ask.detail}</p>
            ) : null}
          </div>
          <DialogFooter
            start={
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  onClose()
                  onOpenPlace(item)
                }}
              >
                <span>{t('ztc.home.inbox.openSession', 'Jump to Session')}</span>
                <ArrowRight className="size-3" aria-hidden />
              </Button>
            }
          >
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              data-pelago-cli-ask-deny={item.ask.askId}
              onClick={() =>
                void Promise.resolve(
                  onResolveCliAsk(item.ask.askId, 'deny', item.screenAskId)
                ).then((ok) => {
                  if (ok) {
                    onClose()
                  }
                })
              }
            >
              <X className="size-3.5" aria-hidden />
              <span>{t('ztc.org.proposals.reject', 'Reject')}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busy}
              data-pelago-cli-ask-allow={item.ask.askId}
              onClick={() =>
                void Promise.resolve(
                  onResolveCliAsk(item.ask.askId, 'allow', item.screenAskId)
                ).then((ok) => {
                  if (ok) {
                    onClose()
                  }
                })
              }
            >
              <Check className="size-3.5" aria-hidden />
              <span>{t('ztc.org.proposals.approve', 'Approve')}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  if (item.kind === 'automation-needs-owner') {
    const busy = busyIds.has(item.id)
    return (
      <Dialog open onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}>
        <DialogContent
          size="confirm"
          busy={busy}
          data-pelago-briefing-automation-dialog={item.record.automationId}
          className="sm:max-w-lg"
        >
          <DialogHeader>
            <DialogTitle>{item.title}</DialogTitle>
            <DialogDescription>{item.subtitle}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <PelagoNeedsYouAutomationActions
              record={item.record}
              busy={busy}
              onResolve={(automationId) =>
                void Promise.resolve(onResolveAutomationNeedsOwner(automationId)).then((ok) => {
                  if (ok) {
                    onClose()
                  }
                })
              }
              onPauseBotToday={(botId, dayKey, sourceAutomationId) =>
                void onPauseBotSchedulesToday(botId, dayKey, sourceAutomationId)
              }
              onResumeBotToday={(botId, dayKey) => void onResumeBotSchedulesToday(botId, dayKey)}
            />
          </div>
          <DialogFooter
            start={
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  onClose()
                  onOpenPlace(item)
                }}
              >
                <span>{t('pelago.briefing.spend.anomaly.viewTask', 'View task')}</span>
                <ArrowRight className="size-3" aria-hidden />
              </Button>
            }
          >
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onClose}>
              {t('auto.components.ui.sheet.1189e9fe0a', 'Close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  if (item.kind === 'restart-check') {
    return (
      <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
        <DialogContent
          size="list"
          data-pelago-briefing-restart-check-dialog=""
          className="flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden sm:max-w-2xl"
        >
          <DialogHeader className="shrink-0">
            <DialogTitle>{item.title}</DialogTitle>
            <DialogDescription>{item.subtitle}</DialogDescription>
          </DialogHeader>
          <ul className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
            <PelagoRestartCheckInboxRow
              findings={item.findings}
              hostId={hostId}
              target={target}
              selected={false}
              onFocusRow={() => {}}
              onNavigateSection={(section) => {
                onClose()
                onNavigateSection(section)
              }}
              onRefreshOrg={onRefreshOrg}
            />
          </ul>
          <DialogFooter className="shrink-0">
            <Button type="button" size="sm" variant="outline" onClick={onClose}>
              {t('auto.components.ui.sheet.1189e9fe0a', 'Close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  return null
}
