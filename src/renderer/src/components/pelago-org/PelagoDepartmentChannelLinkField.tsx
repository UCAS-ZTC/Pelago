// Linked BotGroup channel link/unlink/relink selector for PelagoOrgDepartmentInspector.
import { useMemo } from 'react'
import { Unlink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { useBotGroups } from '@/lib/bot-group-list'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

const NONE_VALUE = '__none__'

export function PelagoDepartmentChannelLinkField({
  departmentId,
  departments,
  target,
  linkedGroupId,
  initialLinkedGroupId,
  disabled,
  onChange
}: {
  departmentId: string
  departments: readonly PelagoDepartmentRecord[]
  target: PelagoOrgRpcTarget
  linkedGroupId: string | null
  initialLinkedGroupId: string | null
  disabled: boolean
  onChange: (nextGroupId: string | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const allGroups = useBotGroups(true)
  const targetHostId = getRuntimeTargetHostId(target)

  const eligibleGroups = useMemo(() => {
    const claimedByOtherDept = new Set(
      departments
        .filter((dept) => dept.deptId !== departmentId && Boolean(dept.linkedGroupId))
        .map((dept) => dept.linkedGroupId!)
    )
    return allGroups
      .filter((group) => group.hostId === targetHostId && !claimedByOtherDept.has(group.id))
      .toSorted((a, b) => a.name.localeCompare(b.name))
  }, [allGroups, departmentId, departments, targetHostId])

  const hasCurrentInList =
    linkedGroupId === null || eligibleGroups.some((group) => group.id === linkedGroupId)
  const unlinkingNow = initialLinkedGroupId !== null && linkedGroupId === null

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor="pelago-di-channel">
          {t('pelago.dept.linkedChannelLabel', 'Linked Channel')}
        </Label>
        {linkedGroupId ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={disabled}
            onClick={() => onChange(null)}
          >
            <Unlink className="size-3" aria-hidden />
            <span>{t('pelago.dept.unlinkChannelBtn', 'Unlink')}</span>
          </Button>
        ) : null}
      </div>
      <Select
        disabled={disabled}
        value={linkedGroupId ?? NONE_VALUE}
        onValueChange={(value) => onChange(value === NONE_VALUE ? null : value)}
      >
        <SelectTrigger id="pelago-di-channel" className="w-full" size="xs" density="compact">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE_VALUE}>
            {t('pelago.dept.noLinkedChannel', 'Unlinked (None)')}
          </SelectItem>
          {!hasCurrentInList && linkedGroupId ? (
            <SelectItem value={linkedGroupId}>{linkedGroupId}</SelectItem>
          ) : null}
          {eligibleGroups.map((group) => (
            <SelectItem key={group.id} value={group.id}>
              {group.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {unlinkingNow ? (
        <p className="text-3xs text-muted-foreground">
          {t(
            'pelago.dept.unlinkChannelHint',
            'Channel will be unlinked on Save (auto-sync switched off so a new channel is not recreated).'
          )}
        </p>
      ) : null}
    </div>
  )
}
