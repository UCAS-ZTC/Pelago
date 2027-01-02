// The memory of one department, under "Policies & Knowledge > Memory". Leaving it asks first when a change is not saved.
import { useRef, useState } from 'react'
import { usePelagoUnsavedConfirm } from '@/components/settings/bots/ztc-shared/use-pelago-unsaved-confirm'
import { useTranslate } from '@/i18n/use-translate'
import { clearScopedDraft } from '@/lib/drafts/encrypted-scoped-drafts'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { PelagoDepartmentMemoryTab } from './PelagoDepartmentMemoryTab'
import { PelagoMemoryScopeChoice } from './PelagoMemoryScopeChoice'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

export function PelagoDepartmentMemorySection({
  hostId,
  target,
  departments,
  deptId,
  offline = false,
  onSelect
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  departments: readonly PelagoDepartmentRecord[]
  /** A department that is gone shows the first one. */
  deptId: string | null
  offline?: boolean
  /** Null: the memory of the whole company. */
  onSelect: (deptId: string | null) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const [isDirty, setIsDirty] = useState(false)
  const isAsking = useRef(false)
  const shown = departments.find((dept) => dept.deptId === deptId) ?? departments[0]
  if (!shown) {
    return null
  }

  const mayLeave = async (): Promise<boolean> => {
    if (!isDirty) {
      return true
    }
    if (isAsking.current) {
      return false
    }
    isAsking.current = true
    try {
      const confirmed = await confirmDiscard({
        title: t('ztc.org.dept.discardMemoryTitle', 'Discard unsaved department memory?'),
        description: t(
          'ztc.org.dept.discardMemoryDesc',
          'You have unsaved edits in the department memory that will be lost.'
        )
      })
      if (confirmed) {
        clearScopedDraft('dept-memory', [hostId, shown.deptId])
      }
      return confirmed
    } finally {
      isAsking.current = false
    }
  }
  const select = async (next: string | null): Promise<void> => {
    if (next !== shown.deptId && (await mayLeave())) {
      setIsDirty(false)
      onSelect(next)
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <PelagoMemoryScopeChoice
        departments={departments}
        deptId={shown.deptId}
        onSelect={(next) => void select(next)}
      />
      <div
        data-pelago-dept-memory-inline=""
        className="flex min-h-[20rem] min-w-0 flex-1 flex-col rounded-xl border border-border bg-card px-5 pt-2 pb-5 pelago-surface-card"
      >
        {offline ? (
          <p className="pt-3 text-2xs text-muted-foreground">
            {t('pelago.shared.rail.offline', 'Offline')}
          </p>
        ) : (
          <PelagoDepartmentMemoryTab
            // Made anew under the same id, a department starts with its own text, not with the former draft.
            key={`${hostId}:${shown.deptId}:${shown.createdAt}`}
            deptId={shown.deptId}
            deptName={shown.name}
            target={target}
            fillHeight
            onDirtyChange={setIsDirty}
          />
        )}
      </div>
    </div>
  )
}
