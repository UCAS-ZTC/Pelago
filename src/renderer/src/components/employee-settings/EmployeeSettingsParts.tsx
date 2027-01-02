// Layout shared by the tabs of an employee's settings: titled sections, labelled fields, switch rows and the footer.
import { useContext, useId } from 'react'
import { Loader2, Trash2 } from 'lucide-react'
import { SettingsControlsOffContext } from '@/components/bots/settings-view/BotSettingsRows'
import type { EmployeeSettingsSection } from '@/components/bots/settings-view/bot-settings-place'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

/** A titled part of a tab; `section` names it for links. */
export function EmployeeSettingsPart({
  title,
  section,
  separated = false,
  children,
  className
}: {
  title?: string
  section?: EmployeeSettingsSection
  /** A line above it, apart from the part before. */
  separated?: boolean
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <section
      data-employee-settings-section={section}
      className={cn('flex min-w-0 flex-col', separated ? 'border-t border-border pt-6' : null)}
    >
      {title ? (
        <h3 className="mb-4 text-[15px] leading-5 font-semibold text-foreground">{title}</h3>
      ) : null}
      <div className={cn('flex min-w-0 flex-col', className)}>{children}</div>
    </section>
  )
}

/** A label beside its control, above it where there is no room. */
export function EmployeeSettingsField({
  label,
  htmlFor,
  labelId,
  hint,
  children
}: {
  label: string
  /** The control's id; a group of controls takes `labelId` instead. */
  htmlFor?: string
  labelId?: string
  hint?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="grid grid-cols-[118px_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 @max-[420px]/settings-view:grid-cols-1">
      <Label htmlFor={htmlFor} id={labelId}>
        {label}
      </Label>
      {children}
      {hint ? (
        <p className="col-start-2 text-xs leading-4 text-muted-foreground @max-[420px]/settings-view:col-start-1">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export function EmployeeSettingsSwitch({
  label,
  detail,
  checked,
  disabled = false,
  onChange
}: {
  label: string
  detail?: string
  checked: boolean
  disabled?: boolean
  onChange: (on: boolean) => void
}): React.JSX.Element {
  const id = useId()
  const controlsOff = useContext(SettingsControlsOffContext)
  return (
    <div className="flex min-h-10.5 items-center justify-between gap-3.5">
      <div className="min-w-0 py-1">
        <Label htmlFor={id} variant="control">
          {label}
        </Label>
        {detail ? (
          <p id={`${id}-detail`} className="text-xs leading-4 text-muted-foreground">
            {detail}
          </p>
        ) : null}
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled || controlsOff}
        aria-describedby={detail ? `${id}-detail` : undefined}
        onCheckedChange={onChange}
      />
    </div>
  )
}

/** Why a save did not go through; what was filled in stays in the fields. */
export function EmployeeSettingsErrors({
  errors
}: {
  errors: readonly string[]
}): React.JSX.Element | null {
  return errors.length > 0 ? (
    <div
      role="alert"
      className="flex flex-col gap-1 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs leading-4 text-destructive"
    >
      {errors.map((error) => (
        <p key={error}>{error}</p>
      ))}
    </div>
  ) : null
}

/** Under the tabs that are saved: Delete, and Cancel and Save once something changed. */
export function EmployeeSettingsFooter({
  form,
  page,
  deleteDisabled,
  onDelete
}: {
  form: { dirty: boolean; saving: boolean; save: () => Promise<void>; discard: () => void }
  /** In Settings the footer stays at the window's bottom while the page scrolls. */
  page: boolean
  deleteDisabled: boolean
  onDelete: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const controlsOff = useContext(SettingsControlsOffContext)
  return (
    <div
      data-slot="employee-settings-footer"
      className={cn(
        'flex min-h-16 shrink-0 flex-wrap items-center gap-2.5 border-t border-border py-3',
        page ? 'sticky bottom-0 z-10 bg-background' : 'px-8 @max-[420px]/settings-view:px-4'
      )}
    >
      <Button
        type="button"
        variant="ghost-muted-destructive"
        size="sm"
        className="-ml-2.5"
        disabled={deleteDisabled || form.saving || controlsOff}
        onClick={onDelete}
      >
        <Trash2 />
        {t('pelago.org.inspector.deleteBtn', 'Delete Employee')}
      </Button>
      {form.dirty || form.saving ? (
        <div className="ml-auto flex items-center gap-2.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-w-19"
            disabled={form.saving}
            onClick={form.discard}
          >
            {t('pelago.common.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            className="min-w-19"
            disabled={form.saving || controlsOff}
            onClick={() => void form.save()}
          >
            {form.saving ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : null}
            {t('pelago.common.save', 'Save')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
