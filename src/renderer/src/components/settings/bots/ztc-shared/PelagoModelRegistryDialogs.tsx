// Top company-wide routing default controls strip + import/reset confirmation dialogs.
import React, { useId } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import {
  PELAGO_ROUTABLE_TIERS,
  PELAGO_ROUTING_MODES,
  type PelagoModelPolicy,
  type PelagoRoutableTier,
  type PelagoRoutingMode
} from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'
import { pelagoRoutingModeLabel, pelagoTierLabel } from './pelago-model-registry-labels'
import { PelagoCompanyBudgetCard } from './PelagoCompanyBudgetCard'

/** Nobody set a cap: the employee answers on its own model, and only its sub-agents stay cheap. */
const NO_EXTERNAL_CAP = 'none'

export function PelagoModelPolicyDefaultsBar({
  policy,
  readOnly,
  onUpdate
}: {
  policy: PelagoModelPolicy
  readOnly: boolean
  onUpdate: (patch: Partial<PelagoModelPolicy>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const idPrefix = useId()
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4 pelago-surface-card">
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <Label variant="dialog-muted" htmlFor={`${idPrefix}-mode`}>
              {t('ztc.modelRegistry.defaultMode', 'Models for sub-agents')}
            </Label>
            <Select
              disabled={readOnly}
              value={policy.routingMode ?? 'autonomous'}
              onValueChange={(value) => onUpdate({ routingMode: value as PelagoRoutingMode })}
            >
              <SelectTrigger id={`${idPrefix}-mode`} size="sm" className="min-w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PELAGO_ROUTING_MODES.map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {pelagoRoutingModeLabel(t, mode)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-1.5">
            <Label variant="dialog-muted" htmlFor={`${idPrefix}-ext`}>
              {t('ztc.modelRegistry.externalCap', 'Cap for messages from others')}
            </Label>
            <Select
              disabled={readOnly}
              value={policy.externalMaxTier ?? NO_EXTERNAL_CAP}
              onValueChange={(value) =>
                onUpdate({
                  externalMaxTier:
                    value === NO_EXTERNAL_CAP ? undefined : (value as PelagoRoutableTier)
                })
              }
            >
              <SelectTrigger id={`${idPrefix}-ext`} size="sm" className="min-w-28 w-auto">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_EXTERNAL_CAP}>
                  {t(
                    'ztc.modelRegistry.externalCapDefault',
                    'Not limited (sub-agents up to Balanced)'
                  )}
                </SelectItem>
                {PELAGO_ROUTABLE_TIERS.map((tier) => (
                  <SelectItem key={tier} value={tier}>
                    {pelagoTierLabel(t, tier)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <Switch
              id={`${idPrefix}-failover`}
              size="compact"
              disabled={readOnly}
              checked={policy.quotaFailover !== false}
              onCheckedChange={(checked) => onUpdate({ quotaFailover: checked })}
            />
            <Label variant="control" htmlFor={`${idPrefix}-failover`}>
              {t('ztc.modelRegistry.quotaFailover', 'Auto-switch when limited')}
            </Label>
          </div>
          <div className="flex items-center gap-1.5">
            <Switch
              id={`${idPrefix}-ckpt`}
              size="compact"
              disabled={readOnly}
              checked={policy.smartCheckpoint !== false}
              onCheckedChange={(checked) => onUpdate({ smartCheckpoint: checked })}
            />
            <Label variant="control" htmlFor={`${idPrefix}-ckpt`}>
              {t('ztc.modelRegistry.smartCheckpoint', 'Carry summary on switch')}
            </Label>
          </div>
          <div className="flex items-center gap-1.5">
            <Switch
              id={`${idPrefix}-esc`}
              size="compact"
              disabled={readOnly}
              checked={policy.escalateOnFailure !== false}
              onCheckedChange={(checked) => onUpdate({ escalateOnFailure: checked })}
            />
            <Label variant="control" htmlFor={`${idPrefix}-esc`}>
              {t('ztc.modelRegistry.autoEscalate', 'Try once more on failure')}
            </Label>
          </div>
        </div>
      </div>
      <PelagoCompanyBudgetCard policy={policy} readOnly={readOnly} onUpdate={onUpdate} />
    </section>
  )
}

export function PelagoModelImportConfirmDialog({
  open,
  ruleCount,
  busy,
  onClose,
  onConfirm
}: {
  open: boolean
  ruleCount: number
  busy: boolean
  onClose: () => void
  onConfirm: (mode: 'merge' | 'replace') => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy && !next) {
          onClose()
        }
      }}
    >
      <DialogContent size="confirm" busy={busy}>
        <DialogHeader>
          <DialogTitle>
            {t('ztc.modelRegistry.importDialog.title', 'Import model overrides')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'ztc.modelRegistry.importDialog.desc',
              'Found {{count}} rule(s). Merge keeps existing overrides and merges policy fields; Replace clears old rules first.',
              { count: ruleCount }
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onClose}>
            {t('ztc.modelRegistry.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => onConfirm('replace')}
          >
            {t('ztc.modelRegistry.importDialog.replace', 'Replace all')}
          </Button>
          <Button type="button" size="sm" disabled={busy} onClick={() => onConfirm('merge')}>
            {t('ztc.modelRegistry.importDialog.merge', 'Merge')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function PelagoModelResetConfirmDialog({
  open,
  busy,
  onOpenChange,
  onConfirm
}: {
  open: boolean
  busy: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy || next) {
          onOpenChange(next)
        }
      }}
    >
      <DialogContent size="confirm" busy={busy}>
        <DialogHeader>
          <DialogTitle>
            {t('ztc.modelRegistry.resetDialog.title', 'Reset all model overrides?')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'ztc.modelRegistry.resetDialog.desc',
              'This clears all custom tiers, specialty tags, pricing edits, batch rules, and backup chains, and restores built-in defaults.'
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            {t('ztc.modelRegistry.cancel', 'Cancel')}
          </Button>
          <Button type="button" variant="destructive" size="sm" disabled={busy} onClick={onConfirm}>
            {t('ztc.modelRegistry.resetDialog.confirm', 'Reset defaults')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
