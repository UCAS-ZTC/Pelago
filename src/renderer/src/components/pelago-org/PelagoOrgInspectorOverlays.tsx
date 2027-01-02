// The department's right-side Sheet and the New department dialog owned by PelagoOrgChartCanvas.
import { useRef } from 'react'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { PelagoDepartmentEditorDialog } from './PelagoDepartmentEditorDialog'
import {
  PelagoOrgDepartmentInspector,
  type DeptInspectorDirtyGuardHandle
} from './PelagoOrgDepartmentInspector'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

export function PelagoOrgInspectorOverlays({
  hostId,
  target,
  bots,
  departments,
  terms,
  inspectedDept,
  createDeptParentId,
  onCloseInspector,
  onOpenChannel,
  onStartCreateDept,
  onCreateEmployeeInDept,
  onCloseCreateDept,
  onChanged
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  terms: ResolvedPelagoOrgTerminology
  inspectedDept: PelagoDepartmentRecord | null
  createDeptParentId: string | null | undefined
  onCloseInspector: () => void
  onOpenChannel: (groupId: string) => void
  onStartCreateDept: (parentDeptId: string | null) => void
  onCreateEmployeeInDept: (dept: PelagoDepartmentRecord) => void
  onCloseCreateDept: () => void
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const deptGuardRef = useRef<DeptInspectorDirtyGuardHandle | null>(null)

  const guardDeptDismiss = (event: { preventDefault: () => void }) => {
    const guard = inspectedDept ? deptGuardRef.current : null
    if (!guard) {
      return
    }
    if (guard.isBusy()) {
      event.preventDefault()
      return
    }
    if (guard.isDirty()) {
      event.preventDefault()
      guard.requestConfirm()
    }
  }

  return (
    <>
      <Sheet
        open={inspectedDept !== null}
        onOpenChange={(open) => {
          if (open) {
            return
          }
          const guard = inspectedDept ? deptGuardRef.current : null
          if (guard?.isBusy()) {
            return
          }
          if (guard?.isDirty()) {
            guard.requestConfirm()
            return
          }
          onCloseInspector()
        }}
      >
        <SheetContent
          side="right"
          onEscapeKeyDown={guardDeptDismiss}
          onPointerDownOutside={guardDeptDismiss}
          className="w-full sm:max-w-[min(44rem,52vw)]"
        >
          <SheetTitle className="sr-only">
            {inspectedDept?.name ?? t('ztc.org.inspector.fallbackTitle', 'Inspector')}
          </SheetTitle>
          <SheetDescription className="sr-only">
            {t('ztc.org.inspector.srDesc', 'Organization inspector panel')}
          </SheetDescription>
          {inspectedDept ? (
            <PelagoOrgDepartmentInspector
              key={`${hostId}:${inspectedDept.deptId}`}
              department={inspectedDept}
              bots={bots}
              departments={departments}
              terms={terms}
              target={target}
              dirtyGuardRef={deptGuardRef}
              onOpenChannel={onOpenChannel}
              onAddSubDept={(parentId) => {
                onCloseInspector()
                onStartCreateDept(parentId)
              }}
              onAddEmployee={() => {
                onCloseInspector()
                onCreateEmployeeInDept(inspectedDept)
              }}
              onChanged={onChanged}
              onClose={onCloseInspector}
            />
          ) : null}
        </SheetContent>
      </Sheet>

      <PelagoDepartmentEditorDialog
        open={createDeptParentId !== undefined}
        hostId={hostId}
        initialParentDeptId={createDeptParentId ?? null}
        target={target}
        bots={bots}
        departments={departments}
        terms={terms}
        onClose={onCloseCreateDept}
        onSaved={onChanged}
      />
    </>
  )
}
