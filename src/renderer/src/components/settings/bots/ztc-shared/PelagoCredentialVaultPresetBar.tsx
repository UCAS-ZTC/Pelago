// Quick-start office & enterprise API template selector bar for PelagoCredentialVaultForm (R2-1).
import { Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  PELAGO_VAULT_SERVICE_PRESETS,
  type VaultServicePreset,
  type VaultServicePresetId
} from './pelago-credential-vault-presets'

export function PelagoCredentialVaultPresetBar({
  activePresetId,
  onSelectPreset
}: {
  activePresetId: VaultServicePresetId | null
  onSelectPreset: (preset: VaultServicePreset) => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-muted/20 p-2.5">
      <div className="flex items-center gap-1.5 text-2xs font-medium text-foreground">
        <Sparkles className="size-3 shrink-0 text-primary" aria-hidden />
        <span>{t('pelago.vault.presetsTitle', 'Quick Office API Templates')}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {PELAGO_VAULT_SERVICE_PRESETS.map((preset) => (
          <Button
            key={preset.id}
            type="button"
            size="xs"
            variant={activePresetId === preset.id ? 'secondary' : 'outline'}
            aria-pressed={activePresetId === preset.id}
            onClick={() => onSelectPreset(preset)}
          >
            {t(preset.chipKey, preset.chipFallback)}
          </Button>
        ))}
      </div>
      <p className="text-3xs text-muted-foreground">
        {t(
          'pelago.vault.presetsHint',
          'Pick a template to prefill Allowed Hosts, auth protocol, and read-only test endpoint — then enter your API key or App Secret below.'
        )}
      </p>
    </div>
  )
}
