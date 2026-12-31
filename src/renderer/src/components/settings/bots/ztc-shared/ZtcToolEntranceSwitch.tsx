// Company switch: Codex and Antigravity employees call Pelago's tools themselves instead of typing commands.
import { useTranslate } from '@/i18n/use-translate'
import { SettingsSwitchRow } from '@/components/settings/form-controls/SettingsFormControls'

export function ZtcToolEntranceSwitch({
  frameless,
  checked,
  disabled,
  onChange
}: {
  frameless: boolean | undefined
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <SettingsSwitchRow
      className={
        frameless
          ? 'rounded-lg border border-border/70 bg-muted/20 px-3.5 py-2.5 pelago-inset-well'
          : 'gap-x-8'
      }
      label={t(
        'ztc.shared.defaults.toolEntrance',
        "Codex and Antigravity employees use Pelago's tools directly"
      )}
      description={t(
        'ztc.shared.defaults.toolEntranceDesc',
        'They call a tool instead of typing a command. While something waits for your approval they stop, and go on by themselves once you approve. Open chats change over the next time they start.'
      )}
      checked={checked}
      disabled={disabled}
      onChange={() => onChange(!checked)}
    />
  )
}
