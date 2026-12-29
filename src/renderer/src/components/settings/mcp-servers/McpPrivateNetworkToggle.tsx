import React, { useId } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { useTranslate } from '@/i18n/use-translate'

export function McpPrivateNetworkToggle({
  checked,
  disabled = false,
  onChange
}: {
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}): React.JSX.Element {
  const id = useId()
  const t = useTranslate()
  return (
    <div className="flex items-start gap-2.5 pt-1">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        className="mt-0.5"
        onCheckedChange={(next) => onChange(next === true)}
      />
      <label htmlFor={id} className="space-y-0.5 text-xs leading-snug select-none">
        <span className="block font-medium text-foreground">
          {t(
            'settings.mcpServers.connection.allowPrivateNetwork',
            'Allow private / LAN network access'
          )}
        </span>
        <span className="block text-muted-foreground">
          {t(
            'settings.mcpServers.connection.allowPrivateNetworkHint',
            'Turn on only if an internal address points to your private network (such as 10.x, 192.168.x, or Tailscale). Cloud metadata addresses stay blocked.'
          )}
        </span>
      </label>
    </div>
  )
}
