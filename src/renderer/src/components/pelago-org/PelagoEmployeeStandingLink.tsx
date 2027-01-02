// Quiet one-line link in an employee's profile showing how many things run without asking; hidden when zero.
import { ChevronRight, ShieldCheck } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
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
  onOpen
}: {
  botId: string
  target: PelagoOrgRpcTarget
  offline?: boolean
  onOpen: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const { permissions } = usePelagoStandingPermissions({ target, enabled: !offline })
  const count = countStandingPermissionsForBot(permissions, botId)

  if (count === 0) {
    return null
  }

  return (
    <button
      type="button"
      data-pelago-employee-standing-link=""
      onClick={() => {
        // The records are kept on the computer the employee works on.
        setSharedPelagoHostId(getRuntimeTargetHostId(target))
        onOpen()
        namePelagoOrgStandingEmployee(botId)
      }}
      className="flex w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-border/80 bg-muted/20 px-3 py-2 text-left text-xs text-foreground transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
    >
      <span className="flex min-w-0 items-center gap-2">
        <ShieldCheck className="size-3.5 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 break-words font-medium">
          {t('pelago.standing.employeeCountLink', '{{count}} permissions granted', { count })}
        </span>
      </span>
      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  )
}
