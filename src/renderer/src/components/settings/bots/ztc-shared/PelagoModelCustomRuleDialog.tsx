// Modal dialog for creating an exact custom model (`agent::modelId`) or wildcard glob rule (`opencode::ollama/*`).
import React, { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { filterBotAgentsByPelagoPolicy } from '../../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import { tuiAgentDisplayName } from '../../../../../../shared/agent-launch/catalog/tui-agent-display-names'
import { BOT_AGENTS } from '../../../../../../shared/bots/bot-record-schemas'
import {
  isValidModelOverridePattern,
  PELAGO_BILLING_KINDS,
  PELAGO_MAX_MODEL_NOTE_LENGTH,
  PELAGO_MODEL_SPECIALTIES,
  PELAGO_MODEL_TIERS,
  type PelagoBillingKind,
  type PelagoModelSpecialty,
  type PelagoModelTier
} from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  parsePelagoBillingPatch,
  pelagoBillingLabel,
  pelagoSpecialtyLabel,
  pelagoTierLabel,
  type CustomModelRuleInput
} from './pelago-model-registry-labels'

export type { CustomModelRuleInput }

function CustomRuleForm({
  busy,
  onCancel,
  onSubmit
}: {
  busy: boolean
  onCancel: () => void
  onSubmit: (rule: CustomModelRuleInput) => Promise<boolean>
}): React.JSX.Element {
  const t = useTranslate()
  const idPrefix = useId()
  const enabledExternalAgents = useAppStore((s) => s.settings?.pelagoEnabledExternalAgents)
  const [matchKind, setMatchKind] = useState<'exact' | 'glob'>('exact')
  const [agent, setAgent] = useState<string>('pelago-direct')
  const visibleBotAgents = filterBotAgentsByPelagoPolicy(
    BOT_AGENTS,
    enabledExternalAgents ?? [],
    agent !== '*' ? [agent] : undefined
  )
  const [modelPattern, setModelPattern] = useState('')
  const [tier, setTier] = useState<PelagoModelTier>('economy')
  const [specialties, setSpecialties] = useState<PelagoModelSpecialty[]>([])
  const [billingKind, setBillingKind] = useState<PelagoBillingKind>('api')
  const [quotaWeight, setQuotaWeight] = useState('1')
  const [inputUsd, setInputUsd] = useState('')
  const [outputUsd, setOutputUsd] = useState('')
  const [billingError, setBillingError] = useState<string | null>(null)
  const [note, setNote] = useState('')

  const trimmedModel = modelPattern.trim()
  const fullPattern = `${agent}::${trimmedModel}`
  const isValid = isValidModelOverridePattern(fullPattern, matchKind)
  const validationHint =
    trimmedModel.length > 0 && !isValid
      ? matchKind === 'exact' && (trimmedModel.includes('*') || trimmedModel.includes('?'))
        ? t(
            'ztc.modelRegistry.customDialog.errWildcardInExact',
            'Patterns with * or ? need Rule type "Batch match (*)".'
          )
        : t(
            'ztc.modelRegistry.customDialog.errInvalidPattern',
            'Invalid pattern (cannot contain "::" or control characters).'
          )
      : null

  const toggleSpec = (spec: PelagoModelSpecialty): void => {
    setSpecialties((prev) =>
      prev.includes(spec) ? prev.filter((item) => item !== spec) : [...prev, spec]
    )
  }

  const onBillingInput =
    (setter: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
      setter(e.target.value)
      setBillingError(null)
    }

  const handleSave = async (): Promise<void> => {
    if (!isValid || busy) {
      return
    }
    const parsedBilling = parsePelagoBillingPatch(t, billingKind, quotaWeight, inputUsd, outputUsd)
    if (!parsedBilling.ok) {
      setBillingError(parsedBilling.error)
      return
    }
    setBillingError(null)
    const ok = await onSubmit({
      pattern: fullPattern,
      matchKind,
      tier,
      specialties,
      ...parsedBilling.patch,
      note: note.trim() || null
    })
    if (ok) {
      onCancel()
    }
  }

  return (
    <>
      <div className="space-y-3 text-xs">
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label htmlFor={`${idPrefix}-kind`} variant="dialog-muted">
              {t('ztc.modelRegistry.customDialog.matchKind', 'Rule type')}
            </Label>
            <Select
              disabled={busy}
              value={matchKind}
              onValueChange={(value) => {
                const next = value as 'exact' | 'glob'
                setMatchKind(next)
                if (next === 'exact' && agent === '*') {
                  setAgent('pelago-direct')
                }
              }}
            >
              <SelectTrigger id={`${idPrefix}-kind`} size="sm" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="exact">
                  {t('ztc.modelRegistry.customDialog.exact', 'Exact model')}
                </SelectItem>
                <SelectItem value="glob">
                  {t('ztc.modelRegistry.customDialog.glob', 'Batch match (*)')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label htmlFor={`${idPrefix}-agent`} variant="dialog-muted">
              {t('ztc.modelRegistry.customDialog.harness', 'Model source')}
            </Label>
            <Select disabled={busy} value={agent} onValueChange={setAgent}>
              <SelectTrigger id={`${idPrefix}-agent`} size="sm" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {matchKind === 'glob' ? (
                  <SelectItem value="*">
                    {t('ztc.modelRegistry.customDialog.anyHarness', '* (Any provider)')}
                  </SelectItem>
                ) : null}
                {visibleBotAgents.map((id) => (
                  <SelectItem key={id} value={id}>
                    {tuiAgentDisplayName(id) ?? id} ({id})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-pattern`} variant="dialog-muted">
            {matchKind === 'glob'
              ? t('ztc.modelRegistry.customDialog.globLabel', 'Model name pattern (supports *)')
              : t('ztc.modelRegistry.customDialog.modelLabel', 'Model name')}
          </Label>
          <Input
            id={`${idPrefix}-pattern`}
            disabled={busy}
            value={modelPattern}
            aria-invalid={validationHint !== null}
            placeholder={matchKind === 'glob' ? t('pelago.modelRegistry.customDialog.globPlaceholder', 'ollama/* or *flash*') : 'deepseek/deepseek-v3'}
            onChange={(event) => setModelPattern(event.target.value)}
          />
          {validationHint ? (
            <p className="text-3xs text-destructive">{validationHint}</p>
          ) : (
            <span className="block truncate font-mono text-3xs text-muted-foreground">
              {t('ztc.modelRegistry.customDialog.preview', 'Key: {{pattern}}', {
                pattern: fullPattern
              })}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label htmlFor={`${idPrefix}-tier`} variant="dialog-muted">
              {t('ztc.modelRegistry.customDialog.tier', 'Tier')}
            </Label>
            <Select
              disabled={busy}
              value={tier}
              onValueChange={(value) => setTier(value as PelagoModelTier)}
            >
              <SelectTrigger id={`${idPrefix}-tier`} size="sm" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PELAGO_MODEL_TIERS.map((item) => (
                  <SelectItem key={item} value={item}>
                    {pelagoTierLabel(t, item)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label htmlFor={`${idPrefix}-billing`} variant="dialog-muted">
              {t('ztc.modelRegistry.customDialog.billing', 'Billing')}
            </Label>
            <Select
              disabled={busy}
              value={billingKind}
              onValueChange={(value) => {
                setBillingKind(value as PelagoBillingKind)
                setBillingError(null)
              }}
            >
              <SelectTrigger id={`${idPrefix}-billing`} size="sm" className="w-full">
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
          </div>
        </div>

        {billingKind === 'subscription' ? (
          <div className="space-y-1">
            <Label htmlFor={`${idPrefix}-weight`} variant="dialog-muted">
              {t('ztc.modelRegistry.billing.quotaWeight', 'Quota weight (e.g. 0.25x, 1x, 5x)')}
            </Label>
            <Input
              id={`${idPrefix}-weight`}
              disabled={busy}
              type="number"
              min="0"
              max="50"
              step="0.25"
              value={quotaWeight}
              aria-invalid={billingError !== null}
              onChange={onBillingInput(setQuotaWeight)}
            />
          </div>
        ) : null}

        {billingKind === 'api' ? (
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor={`${idPrefix}-in`} variant="dialog-muted">
                {t('ztc.modelRegistry.billing.inputUsdOptional', 'Input $/1M (optional)')}
              </Label>
              <Input
                id={`${idPrefix}-in`}
                disabled={busy}
                type="number"
                min="0"
                max="10000"
                step="0.01"
                value={inputUsd}
                aria-invalid={billingError !== null}
                onChange={onBillingInput(setInputUsd)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${idPrefix}-out`} variant="dialog-muted">
                {t('ztc.modelRegistry.billing.outputUsdOptional', 'Output $/1M (optional)')}
              </Label>
              <Input
                id={`${idPrefix}-out`}
                disabled={busy}
                type="number"
                min="0"
                max="10000"
                step="0.01"
                value={outputUsd}
                aria-invalid={billingError !== null}
                onChange={onBillingInput(setOutputUsd)}
              />
            </div>
          </div>
        ) : null}
        {billingError ? (
          <p
            role="alert"
            className="text-3xs text-[color-mix(in_srgb,var(--destructive)_82%,var(--foreground))]"
          >
            {billingError}
          </p>
        ) : null}

        <div className="space-y-1.5">
          <span className="block text-2xs text-muted-foreground">
            {t('ztc.modelRegistry.specialty.pickTitle', 'Specialty tags')}
          </span>
          <div className="grid grid-cols-2 gap-1.5 rounded-md border border-border/70 p-2">
            {PELAGO_MODEL_SPECIALTIES.map((spec) => (
              <label key={spec} className="flex cursor-pointer items-center gap-1.5 text-2xs">
                <Checkbox
                  disabled={busy}
                  checked={specialties.includes(spec)}
                  onCheckedChange={() => toggleSpec(spec)}
                />
                <span>{pelagoSpecialtyLabel(t, spec)}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-note`} variant="dialog-muted">
            {t('ztc.modelRegistry.customDialog.note', 'Short tip for employees')}
          </Label>
          <Input
            id={`${idPrefix}-note`}
            disabled={busy}
            value={note}
            maxLength={PELAGO_MAX_MODEL_NOTE_LENGTH}
            placeholder={t(
              'ztc.modelRegistry.customDialog.notePlaceholder',
              'e.g. Free local Ollama — use for drafting & triage'
            )}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      </div>

      <DialogFooter>
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
          {t('ztc.modelRegistry.cancel', 'Cancel')}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={busy || !isValid}
          onClick={() => void handleSave()}
        >
          {t('ztc.modelRegistry.customDialog.save', 'Save rule')}
        </Button>
      </DialogFooter>
    </>
  )
}

export function PelagoModelCustomRuleDialog({
  open,
  busy,
  onOpenChange,
  onSubmit
}: {
  open: boolean
  busy: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (rule: CustomModelRuleInput) => Promise<boolean>
}): React.JSX.Element {
  const t = useTranslate()
  const handleOpenChange = (next: boolean): void => {
    if (!busy || next) {
      onOpenChange(next)
    }
  }
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent size="form" scrollable busy={busy}>
        <DialogHeader>
          <DialogTitle>
            {t('ztc.modelRegistry.customDialog.title', 'Add Custom Model or Batch Rule')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'ztc.modelRegistry.customDialog.desc',
              "Add a model name that wasn't listed automatically, or use * to put a group of models into the same tier (for example ollama/*)."
            )}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <CustomRuleForm busy={busy} onCancel={() => onOpenChange(false)} onSubmit={onSubmit} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
