// The whole result of one delegated task over the page the reader is on: report, files, accept and send back.
import { useState } from 'react'
import { ArrowRight, Check } from 'lucide-react'
import { PelagoEvidenceDrawer } from '@/components/pelago-evidence/PelagoEvidenceDrawer'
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
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { ZtcEvidenceRef } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoDelegationReport } from './PelagoDelegationReport'
import { PelagoDelegationReworkButton } from './PelagoDelegationReworkButton'
import { labelDelegationStatus } from './PelagoDelegationRow'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import {
  canAcceptDelegation,
  canSendBackDelegation,
  type PelagoDelegationAction
} from './use-pelago-delegation-actions'

export function PelagoDelegationResultDialog({
  item,
  assigneeName,
  target,
  busy,
  onAction,
  onCodeAccepted,
  onOpenOrganization,
  onClose
}: {
  item: PelagoDelegationRecord
  assigneeName: string
  target: PelagoOrgRpcTarget
  busy: boolean
  /** True once the host took the action; the dialog closes then. */
  onAction: (action: PelagoDelegationAction, feedback?: string) => Promise<boolean>
  onCodeAccepted: () => void
  onOpenOrganization: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [evidence, setEvidence] = useState<ZtcEvidenceRef | null>(null)
  const act = async (action: PelagoDelegationAction, feedback?: string): Promise<boolean> => {
    const done = await onAction(action, feedback)
    if (done) {
      onClose()
    }
    return done
  }
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        size="list"
        showCloseButton
        data-pelago-delegation-result={item.delegationId}
        className="flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden sm:max-w-2xl"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>
            <span className="line-clamp-3">{item.title}</span>
          </DialogTitle>
          <DialogDescription>
            {assigneeName} · {labelDelegationStatus(item.status, t)}
          </DialogDescription>
        </DialogHeader>
        <div
          tabIndex={0}
          role="region"
          aria-label={t('pelago.needsYou.resultRegion', 'Result')}
          className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <PelagoDelegationReport
            item={item}
            expanded
            roomy
            canOpenLocalFile={target.kind === 'local'}
            onInspectArtifact={setEvidence}
            onCodeAccepted={onCodeAccepted}
          />
        </div>
        <DialogFooter
          className="shrink-0"
          start={
            <Button type="button" size="sm" variant="ghost" onClick={onOpenOrganization}>
              <span>
                {t('pelago.needsYou.openInOrganization', 'Show on the organization page')}
              </span>
              <ArrowRight className="size-3" aria-hidden />
            </Button>
          }
        >
          {canSendBackDelegation(item) ? (
            <PelagoDelegationReworkButton
              item={item}
              busy={busy}
              size="sm"
              onSend={(feedback) => act('reject', feedback)}
            />
          ) : null}
          {canAcceptDelegation(item) ? (
            <Button type="button" size="sm" disabled={busy} onClick={() => void act('accept')}>
              <Check className="size-3" aria-hidden />
              <span>{t('ztc.org.delegation.accept', 'Accept')}</span>
            </Button>
          ) : null}
        </DialogFooter>
        <PelagoEvidenceDrawer
          evidence={evidence}
          title={item.title}
          target={target}
          onClose={() => setEvidence(null)}
        />
      </DialogContent>
    </Dialog>
  )
}
