// Target-department banner & post-creation org assignment helper for creating an employee directly inside a department.
import { Building2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { botTarget } from '@/lib/bot-hosts'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import type { Bot } from '../../../../shared/bot-types'
import {
  canonicalExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { assignPelagoDepartmentMembers } from '../pelago-org/pelago-org-client'

export type PelagoTargetDepartment = {
  deptId: string
  name: string
  hostId: ExecutionHostId
}

export function isTargetDepartmentHostAllowed(
  hostId: ExecutionHostId,
  targetDepartment?: Pick<PelagoTargetDepartment, 'deptId' | 'hostId'>
): boolean {
  if (!targetDepartment) {
    return true
  }
  return canonicalExecutionHostId(hostId) === canonicalExecutionHostId(targetDepartment.hostId)
}

export function readModalTargetDepartment(
  modalData: Record<string, unknown>
): PelagoTargetDepartment | null {
  const deptId = typeof modalData.departmentId === 'string' ? modalData.departmentId.trim() : ''
  const name = typeof modalData.departmentName === 'string' ? modalData.departmentName.trim() : ''
  const hostId =
    typeof modalData.targetHostId === 'string'
      ? canonicalExecutionHostId(modalData.targetHostId)
      : null
  if (!deptId || !name || !hostId) {
    return null
  }
  return { deptId, name, hostId }
}

export function formatNewBotDepartmentOrigin(deptName: string, t: Translate): string {
  return t('pelago.dept.newEmployeeOrigin', 'Will be added directly to department “{{dept}}”.', {
    dept: deptName
  })
}

export function targetDepartmentTemplateOptions(
  targetDepartment?: Pick<PelagoTargetDepartment, 'deptId' | 'hostId'> & { name?: string }
): { departmentId: string; departmentName: string; hostId: ExecutionHostId } | undefined {
  if (!targetDepartment) {
    return undefined
  }
  return {
    departmentId: targetDepartment.deptId,
    departmentName: targetDepartment.name?.trim() || targetDepartment.deptId,
    hostId: targetDepartment.hostId
  }
}

export async function assignCreatedBotToDepartment(
  bot: Bot,
  targetDept: PelagoTargetDepartment,
  t: Translate
): Promise<void> {
  if (canonicalExecutionHostId(bot.hostId) !== canonicalExecutionHostId(targetDept.hostId)) {
    toast.error(
      t('pelago.dept.employeeAssignFailed', 'Created employee, but could not assign to {{dept}}.', {
        dept: targetDept.name
      })
    )
    return
  }
  try {
    if (bot.org?.departmentId !== targetDept.deptId) {
      await assignPelagoDepartmentMembers(
        { deptId: targetDept.deptId, botIds: [bot.id], followDepartmentLine: true },
        botTarget(bot)
      )
    }
    emitBotsChangedWindowEvent(bot.hostId)
    toast.success(
      t('pelago.dept.employeeAssigned', '“{{bot}}” joined {{dept}}.', {
        bot: bot.name,
        dept: targetDept.name
      })
    )
  } catch (err) {
    toast.error(
      err instanceof Error
        ? err.message
        : t('pelago.dept.employeeAssignFailed', 'Created employee, but could not assign to {{dept}}.', {
            dept: targetDept.name
          })
    )
  }
}

export function PelagoNewBotDepartmentBanner({
  department,
  onClear
}: {
  department: PelagoTargetDepartment
  onClear: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex items-center justify-between gap-2 border-b border-primary/20 bg-primary/5 px-6 py-2 text-xs">
      <div className="flex min-w-0 items-center gap-2">
        <Building2 className="size-3.5 shrink-0 text-primary" aria-hidden />
        <span className="truncate text-foreground">
          {t(
            'pelago.dept.newEmployeeBanner',
            'Hiring into “{{dept}}” — joins this department and its group chat.',
            { dept: department.name }
          )}
        </span>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t('pelago.dept.clearTargetDept', 'Detach from department')}
        onClick={onClear}
      >
        <X className="size-3.5" aria-hidden />
      </Button>
    </div>
  )
}
