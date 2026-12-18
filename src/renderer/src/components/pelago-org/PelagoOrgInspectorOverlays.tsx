// Right-side Sheet overlay and modal dialogs owned by PelagoOrgChartCanvas.
import { hasCustomTitleBar } from '@/app-shell/chrome/app-window-chrome'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernancePolicy } from '../../../../shared/ztc-bots/pelago-org-schema'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { PelagoDepartmentEditorDialog } from './PelagoDepartmentEditorDialog'
import { PelagoDispatchDialog } from './PelagoDispatchDialog'
import { PelagoOrgBotInspector } from './PelagoOrgBotInspector'
import { PelagoOrgDepartmentInspector } from './PelagoOrgDepartmentInspector'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

export function PelagoOrgInspectorOverlays({
  hostId,
  target,
  bots,
  departments,
  policy,
  terms,
  inspectedBot,
  inspectedDept,
  createDeptParentId,
  dispatchBot,
  onCloseInspector,
  onOpenChannel,
  onStartCreateDept,
  onCreateEmployeeInDept,
  onCloseCreateDept,
  onStartDispatch,
  onCloseDispatch,
  onChanged
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  policy: PelagoGovernancePolicy
  terms: ResolvedPelagoOrgTerminology
  inspectedBot: Bot | null
  inspectedDept: PelagoDepartmentRecord | null
  createDeptParentId: string | null | undefined
  dispatchBot: { id: string; name: string } | null
  onCloseInspector: () => void
  onOpenChannel: (groupId: string) => void
  onStartCreateDept: (parentDeptId: string | null) => void
  onCreateEmployeeInDept: (dept: PelagoDepartmentRecord) => void
  onCloseCreateDept: () => void
  onStartDispatch: (bot: { id: string; name: string }) => void
  onCloseDispatch: () => void
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <Sheet
        open={inspectedBot !== null || inspectedDept !== null}
        onOpenChange={(open) => !open && onCloseInspector()}
      >
        <SheetContent
          side="right"
          className={cn(hasCustomTitleBar && 'pt-9 [&>[data-slot=sheet-close]]:top-11')}
        >
          <SheetTitle className="sr-only">
            {inspectedBot?.name ??
              inspectedDept?.name ??
              t('ztc.org.inspector.fallbackTitle', 'Inspector')}
          </SheetTitle>
          <SheetDescription className="sr-only">
            {t('ztc.org.inspector.srDesc', 'Organization inspector panel')}
          </SheetDescription>
          {inspectedBot ? (
            <PelagoOrgBotInspector
              key={`${hostId}:${inspectedBot.id}`}
              bot={inspectedBot}
              bots={bots}
              departments={departments}
              policy={policy}
              terms={terms}
              target={target}
              onDispatch={onStartDispatch}
              onChanged={onChanged}
              onClose={onCloseInspector}
            />
          ) : inspectedDept ? (
            <PelagoOrgDepartmentInspector
              key={`${hostId}:${inspectedDept.deptId}`}
              department={inspectedDept}
              bots={bots}
              departments={departments}
              terms={terms}
              target={target}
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
      <PelagoDispatchDialog
        key={dispatchBot?.id ?? 'closed'}
        bot={dispatchBot}
        target={target}
        onClose={onCloseDispatch}
        onDispatched={onChanged}
      />
    </>
  )
}
