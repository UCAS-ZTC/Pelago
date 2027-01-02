// Quiet one-line link in an employee's profile showing how many things run without asking; hidden when zero.
import { ChevronRight, ShieldCheck } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { setSharedPelagoHostId } from '../ztc-dashboard/use-pelago-host-selection'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import { namePelagoOrgStandingEmployee } from './pelago-org-rail-navigation'
import { countStandingPermissionsForBot } from './pelago-standing-client'
import { usePelagoStandingPermissions } from './use-pelago-standing-permissions'

export function PelagoEmployeeStandingLink({
  botId,
  target,
  offline = false,
  title,
  onOpen
}: {
  botId: string
  target: PelagoOrgRpcTarget
  offline?: boolean
  /** In the employee's settings: the row's name, with the count as its value. */
  title?: string
  onOpen: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const { permissions } = usePelagoStandingPermissions({ target, enabled: !offline })
  const count = countStandingPermissionsForBot(permissions, botId)

  if (count === 0) {
    return null
  }

  const countText = t('pelago.standing.employeeCountLink', '{{count}} permissions granted', { count })
  const openGranted = (): void => {
    // The records are kept on the computer the employee works on.
    setSharedPelagoHostId(getRuntimeTargetHostId(target))
    onOpen()
    namePelagoOrgStandingEmployee(botId)
  }
  const row =
    'flex w-full min-w-0 items-center justify-between gap-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none'

  return title ? (
    <button
      type="button"
      data-pelago-employee-standing-link=""
      onClick={openGranted}
      className={cn(row, 'border-t border-border py-5 text-sm font-medium text-foreground')}
    >
      <span className="min-w-0 break-words">{title}</span>
      <span className="flex shrink-0 items-center gap-1.5 text-[13px] text-primary">
        {countText}
        <ChevronRight className="size-3.5 shrink-0" aria-hidden />
      </span>
    </button>
  ) : (
    <button
      type="button"
      data-pelago-employee-standing-link=""
      onClick={openGranted}
      className={cn(
        row,
        'rounded-lg border border-border/80 bg-muted/20 px-3 py-2 text-xs text-foreground hover:bg-accent/50'
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <ShieldCheck className="size-3.5 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 break-words font-medium">{countText}</span>
      </span>
      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  )
}
