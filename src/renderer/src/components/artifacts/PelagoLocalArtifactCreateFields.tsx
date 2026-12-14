// Mode switcher and Verify/Extract form fields for PelagoLocalArtifactCreateDialog.
import { FileCheck2, Sparkles } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import type { ArtifactCreateMode } from './pelago-local-artifact-create-helpers'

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
          <span>{t('pelago.artifacts.modeVerify', '0-Token Verify')}</span>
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
          <span>{t('pelago.artifacts.modeExtract', 'AI Grounded Extract')}</span>
        </span>
        <Badge variant="outline">{t('pelago.artifacts.badgeModelFabric', 'Model')}</Badge>
      </button>
    </div>
  )
}

export function PelagoLocalArtifactCreateModeFields({
  mode,
  busy,
  claimsText,
  instructions,
  classesText,
  onClaimsChange,
  onInstructionsChange,
  onClassesChange
}: {
  mode: ArtifactCreateMode
  busy: boolean
  claimsText: string
  instructions: string
  classesText: string
  onClaimsChange: (next: string) => void
  onInstructionsChange: (next: string) => void
  onClassesChange: (next: string) => void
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
            'Use optional "category: exact quote" syntax. Runs deterministically with 0 tokens and no API key.'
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
    </>
  )
}
