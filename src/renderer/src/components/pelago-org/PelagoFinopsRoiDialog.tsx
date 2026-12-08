// Owner-only confirmation dialog for tightening FinOps tier-cap routing policies.
import { Loader2 } from 'lucide-react'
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

export type PelagoRoiApplyMode = 'cap_balanced' | 'cap_economy'

export function PelagoFinopsRoiApplyDialog({
  open,
  employeeName,
  applyMode,
  applying,
  onApplyModeChange,
  onClose,
  onConfirm
}: {
  open: boolean
  employeeName: string
  applyMode: PelagoRoiApplyMode
  applying: boolean
  onApplyModeChange: (mode: PelagoRoiApplyMode) => void
  onClose: () => void
  onConfirm: () => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !applying) {
          onClose()
        }
      }}
    >
      <DialogContent size="confirm" busy={applying}>
        <DialogHeader>
          <DialogTitle>
            {t('pelago.finops.roi.confirmTitle', 'Apply routing tier cap?')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.finops.roi.confirmDesc',
              'Owner-only action. Tightens {{name}}’s maxTier cap while preserving existing budgets and custom task rules (never widens a stricter cap).',
              { name: employeeName }
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 py-1 text-xs">
          <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-2.5">
            <input
              type="radio"
              name="pelago-roi-apply-mode"
              checked={applyMode === 'cap_balanced'}
              disabled={applying}
              onChange={() => onApplyModeChange('cap_balanced')}
              className="mt-0.5"
            />
            <span className="space-y-0.5">
              <span className="block font-medium text-foreground">
                {t('pelago.finops.roi.modeCapBalanced', 'Cap max tier at Balanced (Recommended)')}
              </span>
              <span className="block text-2xs text-muted-foreground">
                {t(
                  'pelago.finops.roi.modeCapBalancedDesc',
                  'Sets routingMode = policy and maxTier = balanced for routed background turns, subruns, and failover switches.'
                )}
              </span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-2.5">
            <input
              type="radio"
              name="pelago-roi-apply-mode"
              checked={applyMode === 'cap_economy'}
              disabled={applying}
              onChange={() => onApplyModeChange('cap_economy')}
              className="mt-0.5"
            />
            <span className="space-y-0.5">
              <span className="block font-medium text-foreground">
                {t('pelago.finops.roi.modeCapEconomy', 'Cap max tier at Economy (Strictest)')}
              </span>
              <span className="block text-2xs text-muted-foreground">
                {t(
                  'pelago.finops.roi.modeCapEconomyDesc',
                  'Sets routingMode = policy and maxTier = economy to keep routed tasks on lowest-cost models.'
                )}
              </span>
            </span>
          </label>
          <p className="text-3xs text-muted-foreground">
            {t(
              'pelago.finops.roi.directChatNote',
              'Note: if this employee’s default direct-chat model is manually set to Frontier, update it separately in employee settings.'
            )}
          </p>
        </div>
        <DialogFooter>
          <Button type="button" size="sm" variant="ghost" disabled={applying} onClick={onClose}>
            {t('pelago.common.cancel', 'Cancel')}
          </Button>
          <Button type="button" size="sm" disabled={applying} onClick={onConfirm}>
            {applying ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            <span>{t('pelago.finops.roi.confirmBtn', 'Confirm & Apply')}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
