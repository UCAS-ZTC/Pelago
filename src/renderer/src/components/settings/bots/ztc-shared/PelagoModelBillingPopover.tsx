// Inline billing kind / quota weight / API pricing popover editor for a model catalog row.
import React, { useId, useState } from 'react'
import { Coins } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import {
  PELAGO_BILLING_KINDS,
  type PelagoBillingKind,
  type PelagoModelCatalogEntry,
  type PelagoModelPricing
} from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  formatBillingCompact,
  parsePelagoBillingPatch,
  pelagoBillingLabel
} from './pelago-model-registry-labels'

type BillingPatch = {
  billingKind?: PelagoBillingKind
  quotaWeight?: number
  pricingOverride?: PelagoModelPricing | null
}

function BillingForm({
  entry,
  readOnly,
  onSave,
  onClose
}: {
  entry: PelagoModelCatalogEntry
  readOnly: boolean
  onSave: (patch: BillingPatch) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const rowId = useId()
  const [billingKind, setBillingKind] = useState<PelagoBillingKind>(entry.billingKind)
  const [quotaWeight, setQuotaWeight] = useState(String(entry.quotaWeight))
  const [inputUsd, setInputUsd] = useState(entry.pricing ? String(entry.pricing.inputPer1MUsd) : '')
  const [outputUsd, setOutputUsd] = useState(
    entry.pricing ? String(entry.pricing.outputPer1MUsd) : ''
  )
  const [billingError, setBillingError] = useState<string | null>(null)

  const handleSave = (): void => {
    if (readOnly) {
      return
    }
    const parsed = parsePelagoBillingPatch(t, billingKind, quotaWeight, inputUsd, outputUsd)
    if (!parsed.ok) {
      setBillingError(parsed.error)
      return
    }
    onSave(parsed.patch)
    onClose()
  }

  return (
    <div className="space-y-2.5">
      <p className="text-2xs font-medium text-foreground">
        {t('ztc.modelRegistry.billing.editTitle', 'Billing & cost basis')}
      </p>
      <Select
        value={billingKind}
        onValueChange={(value) => {
          setBillingKind(value as PelagoBillingKind)
          setBillingError(null)
        }}
      >
        <SelectTrigger
          size="xs"
          density="compact"
          className="w-full"
          aria-label={t('ztc.modelRegistry.customDialog.billing', 'Billing')}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PELAGO_BILLING_KINDS.map((kind) => (
            <SelectItem key={kind} value={kind}>
              {pelagoBillingLabel(t, kind)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {billingKind === 'subscription' ? (
        <div className="space-y-1">
          <Label variant="dialog-muted" htmlFor={`${rowId}-weight`}>
            {t('ztc.modelRegistry.billing.quotaWeight', 'Quota weight (e.g. 0.25x, 1x, 5x)')}
          </Label>
          <Input
            id={`${rowId}-weight`}
            density="compact"
            type="number"
            min="0"
            max="50"
            step="0.25"
            aria-invalid={billingError !== null}
            value={quotaWeight}
            onChange={(event) => {
              setQuotaWeight(event.target.value)
              setBillingError(null)
            }}
          />
        </div>
      ) : null}
      {billingKind === 'api' ? (
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label variant="dialog-muted" htmlFor={`${rowId}-in`}>
              {t('ztc.modelRegistry.billing.inputUsd', 'Input $/1M')}
            </Label>
            <Input
              id={`${rowId}-in`}
              density="compact"
              type="number"
              min="0"
              max="10000"
              step="0.01"
              aria-invalid={billingError !== null}
              value={inputUsd}
              onChange={(event) => {
                setInputUsd(event.target.value)
                setBillingError(null)
              }}
            />
          </div>
          <div className="space-y-1">
            <Label variant="dialog-muted" htmlFor={`${rowId}-out`}>
              {t('ztc.modelRegistry.billing.outputUsd', 'Output $/1M')}
            </Label>
            <Input
              id={`${rowId}-out`}
              density="compact"
              type="number"
              min="0"
              max="10000"
              step="0.01"
              aria-invalid={billingError !== null}
              value={outputUsd}
              onChange={(event) => {
                setOutputUsd(event.target.value)
                setBillingError(null)
              }}
            />
          </div>
        </div>
      ) : null}
      {billingError ? <p className="text-3xs text-destructive">{billingError}</p> : null}
      <div className="flex justify-end gap-1.5">
        <Button type="button" size="toolbar" variant="ghost" onClick={onClose}>
          {t('ztc.modelRegistry.cancel', 'Cancel')}
        </Button>
        <Button type="button" size="toolbar" disabled={readOnly} onClick={handleSave}>
          {t('ztc.modelRegistry.billing.apply', 'Apply')}
        </Button>
      </div>
    </div>
  )
}

export function PelagoModelBillingPopover({
  entry,
  readOnly,
  offline,
  onSave
}: {
  entry: PelagoModelCatalogEntry
  readOnly: boolean
  offline?: boolean
  onSave: (patch: BillingPatch) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={Boolean(offline)}
          aria-label={t('ztc.modelRegistry.billing.aria', 'Billing for {{model}}', {
            model: entry.displayName
          })}
        >
          <Coins className="size-3 text-muted-foreground" aria-hidden="true" />
          <span className="font-mono text-3xs tabular-nums">{formatBillingCompact(t, entry)}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8} className="w-60">
        {open ? (
          <div className="p-3">
            <BillingForm
              entry={entry}
              readOnly={readOnly}
              onSave={onSave}
              onClose={() => setOpen(false)}
            />
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
