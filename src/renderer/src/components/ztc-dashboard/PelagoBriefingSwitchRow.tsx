import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

/** A switch of the briefing settings with its name and what it does. */
export function PelagoBriefingSwitchRow({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange
}: {
  id: string
  label: string
  hint?: string
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <Label htmlFor={id} variant="control">
          {label}
        </Label>
        {hint ? <p className="text-2xs text-muted-foreground">{hint}</p> : null}
      </div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  )
}
