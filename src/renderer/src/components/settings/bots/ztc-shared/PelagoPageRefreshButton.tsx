// "Refresh" of a page under "Policies & Knowledge" or "Models & Tools": in the top bar, or above the page without one.
import { createPortal } from 'react-dom'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { usePelagoTopBarSlots } from '@/pelago-shell/pelago-topbar-context'

export function PelagoPageRefreshButton({
  inTopBar,
  busy,
  offline = false,
  onRefresh
}: {
  inTopBar: boolean
  busy: boolean
  offline?: boolean
  onRefresh: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const { endEl } = usePelagoTopBarSlots()
  const label = t('pelago.page.refresh', 'Refresh')
  const button = (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      className={inTopBar ? undefined : 'self-end'}
      title={label}
      aria-label={label}
      disabled={busy || offline}
      onClick={onRefresh}
    >
      <RefreshCw
        className={cn('size-3.5', busy && 'animate-spin motion-reduce:animate-none')}
        aria-hidden
      />
    </Button>
  )
  return inTopBar ? (endEl ? createPortal(button, endEl) : null) : button
}
