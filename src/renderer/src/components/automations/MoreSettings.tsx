// Folds the settings most people never touch, and says how many of them have been changed.
import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

export function MoreSettings({
  label,
  changed = 0,
  children
}: {
  /** What is inside, when "More settings" would not say enough. */
  label?: string
  /** Settings inside that differ from their defaults, so a folded one is no surprise. */
  changed?: number
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="self-start text-muted-foreground"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronRight
          className={cn('size-3 transition-transform', open && 'rotate-90')}
          aria-hidden
        />
        <span>{label ?? t('pelago.automatic.moreSettings', 'More settings')}</span>
        {changed > 0 ? (
          <span className="tabular-nums">
            · {t('pelago.automatic.settingsChanged', '{{count}} changed', { count: changed })}
          </span>
        ) : null}
      </Button>
      {open ? <div className="flex min-w-0 flex-col gap-2.5">{children}</div> : null}
    </div>
  )
}
