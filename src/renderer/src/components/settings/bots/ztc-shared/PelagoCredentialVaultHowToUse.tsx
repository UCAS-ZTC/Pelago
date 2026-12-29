// "How to use it": the one text of a saved service that employees and their AI model read.
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { PELAGO_VAULT_MAX_HOW_TO_USE } from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'

export function PelagoCredentialVaultHowToUse({
  value,
  holdsKey,
  onChange
}: {
  value: string
  holdsKey: boolean
  onChange: (value: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor="vault-how-to-use">
        {t('pelago.vault.howToUse.label', 'How to use it (employees see this)')}
      </Label>
      <Textarea
        id="vault-how-to-use"
        rows={3}
        maxLength={PELAGO_VAULT_MAX_HOW_TO_USE}
        aria-invalid={holdsKey}
        aria-describedby="vault-how-to-use-note"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t(
          'pelago.vault.howToUse.placeholder',
          'What the service is for, what to send and what comes back. You can paste an example from its documentation.'
        )}
      />
      <p
        id="vault-how-to-use-note"
        className={holdsKey ? 'text-3xs text-destructive' : 'text-3xs text-muted-foreground'}
      >
        {holdsKey
          ? t('pelago.vault.howToUse.holdsKey', 'The key stands in the text for employees. Take it out; Pelago adds it by itself.')
          : t('pelago.vault.howToUse.hint', 'Employees and the AI model read this text. Never write the key here.')}
      </p>
    </div>
  )
}
