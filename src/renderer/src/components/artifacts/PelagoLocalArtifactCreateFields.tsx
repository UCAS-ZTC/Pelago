// Mode switcher, source input selector, and Verify/Extract form fields for PelagoLocalArtifactCreateDialog.
import { FileCheck2, FileText, FolderOpen, Sparkles } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { PELAGO_ROUTABLE_TIERS } from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  pelagoTierActiveClass,
  pelagoTierLabel
} from '@/components/settings/bots/ztc-shared/pelago-model-registry-labels'
import type {
  ArtifactCreateMode,
  ArtifactExtractModelTier,
  ArtifactSourceInputMode
} from './pelago-local-artifact-create-helpers'

const TAB_ACTIVE_CLASS =
  'flex items-center justify-between gap-2 rounded-lg border border-primary bg-accent/70 px-3 py-2 text-left text-xs font-medium text-foreground'
const TAB_IDLE_CLASS =
  'flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-left text-xs text-muted-foreground hover:bg-accent/40'
const TEXTAREA_CLASS =
  'w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

export function PelagoLocalArtifactCreateModeTabs({
  mode,
  busy,
  onSelectMode
}: {
  mode: ArtifactCreateMode
  busy: boolean
  onSelectMode: (mode: ArtifactCreateMode) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="tablist"
      aria-label={t('pelago.artifacts.createModeAria', 'Verification mode')}
      className="grid grid-cols-2 gap-2"
    >
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'verify'}
        disabled={busy}
        onClick={() => onSelectMode('verify')}
        className={mode === 'verify' ? TAB_ACTIVE_CLASS : TAB_IDLE_CLASS}
      >
        <span className="inline-flex items-center gap-1.5">
          <FileCheck2 className="size-3.5 shrink-0" aria-hidden />
          <span>{t('pelago.artifacts.modeVerify', 'Check quotes (no AI)')}</span>
        </span>
        <Badge variant="secondary">{t('pelago.artifacts.badgeOffline', 'Offline')}</Badge>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'extract'}
        disabled={busy}
        onClick={() => onSelectMode('extract')}
        className={mode === 'extract' ? TAB_ACTIVE_CLASS : TAB_IDLE_CLASS}
      >
        <span className="inline-flex items-center gap-1.5">
          <Sparkles className="size-3.5 shrink-0" aria-hidden />
          <span>{t('pelago.artifacts.modeExtract', 'Extract with AI and cite')}</span>
        </span>
        <Badge variant="outline">{t('pelago.artifacts.badgeModelFabric', 'Model')}</Badge>
      </button>
    </div>
  )
}

export function PelagoLocalArtifactSourceToggle({
  sourceMode,
  busy,
  onSelectSourceMode
}: {
  sourceMode: ArtifactSourceInputMode
  busy: boolean
  onSelectSourceMode: (next: ArtifactSourceInputMode) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="space-y-1.5">
      <Label>{t('pelago.artifacts.sourceInputLabel', 'Source Input')}</Label>
      <div
        role="radiogroup"
        aria-label={t('pelago.artifacts.sourceInputLabel', 'Source Input')}
        className="grid grid-cols-2 gap-1.5"
      >
        <Button
          type="button"
          size="xs"
          role="radio"
          aria-checked={sourceMode === 'file'}
          variant={sourceMode === 'file' ? 'default' : 'outline'}
          disabled={busy}
          onClick={() => onSelectSourceMode('file')}
        >
          <FolderOpen className="size-3" aria-hidden />
          {t('pelago.artifacts.sourceModeFile', 'Local File')}
        </Button>
        <Button
          type="button"
          size="xs"
          role="radio"
          aria-checked={sourceMode === 'text'}
          variant={sourceMode === 'text' ? 'default' : 'outline'}
          disabled={busy}
          onClick={() => onSelectSourceMode('text')}
        >
          <FileText className="size-3" aria-hidden />
          {t('pelago.artifacts.sourceModeText', 'Paste Text')}
        </Button>
      </div>
    </div>
  )
}

export function PelagoLocalArtifactCreateModeFields({
  mode,
  busy,
  claimsText,
  instructions,
  classesText,
  modelTier,
  customModelSpec,
  onClaimsChange,
  onInstructionsChange,
  onClassesChange,
  onModelTierChange,
  onCustomModelSpecChange
}: {
  mode: ArtifactCreateMode
  busy: boolean
  claimsText: string
  instructions: string
  classesText: string
  modelTier: ArtifactExtractModelTier
  customModelSpec: string
  onClaimsChange: (next: string) => void
  onInstructionsChange: (next: string) => void
  onClassesChange: (next: string) => void
  onModelTierChange: (next: ArtifactExtractModelTier) => void
  onCustomModelSpecChange: (next: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  if (mode === 'verify') {
    return (
      <div className="space-y-1.5">
        <Label htmlFor="pelago-artifact-claims">
          {t('pelago.artifacts.claimsLabel', 'Claims or quotes to verify (one per line)')}
        </Label>
        <textarea
          id="pelago-artifact-claims"
          rows={4}
          value={claimsText}
          onChange={(e) => onClaimsChange(e.target.value)}
          disabled={busy}
          placeholder={t(
            'pelago.artifacts.claimsPlaceholder',
            'metric: $4.2M Q1 revenue\nrisk: Vendor renewal due May 15'
          )}
          className={TEXTAREA_CLASS}
        />
        <p className="text-2xs text-muted-foreground">
          {t(
            'pelago.artifacts.claimsHint',
            'One per line. You can also write "category: exact quote". The check runs on this computer, uses no model credit and needs no API key.'
          )}
        </p>
      </div>
    )
  }

  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor="pelago-artifact-instructions">
          {t('pelago.artifacts.instructionsLabel', 'Extraction instructions')}
        </Label>
        <textarea
          id="pelago-artifact-instructions"
          rows={3}
          value={instructions}
          onChange={(e) => onInstructionsChange(e.target.value)}
          disabled={busy}
          placeholder={t(
            'pelago.artifacts.instructionsPlaceholder',
            'Extract key metrics, dates, owners, and risks with exact source quotes.'
          )}
          className={TEXTAREA_CLASS}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pelago-artifact-classes">
          {t('pelago.artifacts.classesLabel', 'Schema categories (optional, comma-separated)')}
        </Label>
        <Input
          id="pelago-artifact-classes"
          value={classesText}
          onChange={(e) => onClassesChange(e.target.value)}
          disabled={busy}
          placeholder={t('pelago.artifacts.classesPlaceholder', 'metric, date, risk, owner')}
        />
      </div>
      <div className="space-y-1.5">
        <Label>{t('pelago.artifacts.modelTierLabel', 'Extraction Model Tier')}</Label>
        <div
          role="radiogroup"
          aria-label={t('pelago.artifacts.modelTierLabel', 'Extraction Model Tier')}
          className="flex flex-wrap items-center gap-1.5"
        >
          <button
            type="button"
            role="radio"
            aria-checked={!customModelSpec.trim() && modelTier === 'auto'}
            disabled={busy}
            onClick={() => {
              onModelTierChange('auto')
              onCustomModelSpecChange('')
            }}
            className={cn(
              'rounded-md border px-2 py-0.5 text-2xs transition-colors',
              !customModelSpec.trim() && modelTier === 'auto'
                ? 'border-primary/50 bg-primary/10 font-medium text-primary'
                : 'border-border text-muted-foreground hover:text-foreground'
            )}
          >
            {t('pelago.artifacts.modelTierAuto', 'Auto')}
          </button>
          {PELAGO_ROUTABLE_TIERS.map((tier) => {
            const active = !customModelSpec.trim() && modelTier === tier
            return (
              <button
                key={tier}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={busy}
                onClick={() => {
                  onModelTierChange(tier)
                  onCustomModelSpecChange('')
                }}
                className={cn(
                  'rounded-md border px-2 py-0.5 text-2xs transition-colors',
                  active
                    ? pelagoTierActiveClass(tier)
                    : 'border-border text-muted-foreground hover:text-foreground'
                )}
              >
                {pelagoTierLabel(t, tier)}
              </button>
            )
          })}
        </div>
        <Input
          variant="code"
          density="compact"
          aria-label={t('pelago.artifacts.customModelSpecLabel', 'Custom model spec (optional)')}
          value={customModelSpec}
          onChange={(e) => onCustomModelSpecChange(e.target.value)}
          disabled={busy}
          placeholder={t(
            'pelago.artifacts.customModelSpecPlaceholder',
            'Or pin provider@model (e.g. openai@gpt-5-mini)'
          )}
        />
      </div>
    </>
  )
}
