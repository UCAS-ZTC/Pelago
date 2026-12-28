// Department-scoped MEMORY.md hub directory embedded inside Team Shared Memory tab, reusing PelagoDepartmentMemoryTab.
import { useRef, useState } from 'react'
import { AlertCircle, Building2, FileText, GitBranch, Loader2 } from 'lucide-react'
import { usePelagoUnsavedConfirm } from '@/components/settings/bots/ztc-shared/use-pelago-unsaved-confirm'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { clearScopedDraft } from '@/lib/drafts/encrypted-scoped-drafts'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { PelagoDepartmentMemoryTab } from './PelagoDepartmentMemoryTab'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import {
  departmentAccentBarClass,
  departmentKindDisplayLabel,
  usePelagoOrgTerminology
} from './pelago-org-display'

export function PelagoDepartmentMemoriesHubSection({
  hostId,
  target,
  departments,
  loading,
  error,
  offline,
  frame = 'divider',
  onOpenOrg
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  departments: readonly PelagoDepartmentRecord[]
  loading?: boolean
  error?: string | null
  offline?: boolean
  frame?: 'card' | 'bare' | 'divider'
  onOpenOrg: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const terms = usePelagoOrgTerminology(undefined, hostId)
  // Bind selection to hostId + updatedAt epoch of opened dept so deleted-then-recreated depts never pop back open unexpectedly.
  const [selection, setSelection] = useState<{
    hostId: string
    deptId: string
    createdAt: number
  } | null>(null)
  const [editorDirty, setEditorDirty] = useState(false)
  const confirmingRef = useRef(false)
  const isCardFrame = frame === 'card'
  const activeDept =
    selection && selection.hostId === hostId
      ? (departments.find(
          (entry) => entry.deptId === selection.deptId && entry.createdAt === selection.createdAt
        ) ?? null)
      : null
  const inlineDept = isCardFrame ? (activeDept ?? departments[0] ?? null) : null

  const confirmLeaveDirty = async (): Promise<boolean> => {
    if (!editorDirty) {
      return true
    }
    if (confirmingRef.current) {
      return false
    }
    confirmingRef.current = true
    try {
      const confirmed = await confirmDiscard({
        title: t('ztc.org.dept.discardMemoryTitle', 'Discard unsaved department memory?'),
        description: t(
          'ztc.org.dept.discardMemoryDesc',
          'You have unsaved edits in the department memory that will be lost.'
        )
      })
      if (confirmed) {
        const currentDeptId = isCardFrame ? inlineDept?.deptId : activeDept?.deptId
        if (currentDeptId) {
          clearScopedDraft('dept-memory', [hostId, currentDeptId])
        }
      }
      return confirmed
    } finally {
      confirmingRef.current = false
    }
  }

  const handleSelectDept = async (dept: PelagoDepartmentRecord): Promise<void> => {
    const currentId = isCardFrame ? inlineDept?.deptId : activeDept?.deptId
    if (currentId === dept.deptId) {
      return
    }
    if (!(await confirmLeaveDirty())) {
      return
    }
    setEditorDirty(false)
    setSelection({ hostId, deptId: dept.deptId, createdAt: dept.createdAt })
  }

  const handleCloseSheet = async (): Promise<void> => {
    if (!(await confirmLeaveDirty())) {
      return
    }
    setEditorDirty(false)
    setSelection(null)
  }

  const handleOpenOrg = async (): Promise<void> => {
    if (!(await confirmLeaveDirty())) {
      return
    }
    setEditorDirty(false)
    onOpenOrg()
  }

  return (
    <div
      className={cn(
        '@container flex min-w-0 flex-col gap-3',
        isCardFrame
          ? 'min-h-0 w-full flex-1 rounded-xl border border-border bg-card p-5 pelago-surface-card'
          : frame === 'divider'
            ? 'mt-4 border-t border-border pt-4'
            : undefined
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-foreground">
            <Building2 className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span>
              {t('ztc.shared.deptMemoriesTitle', '{{unit}}-Scoped Memories (MEMORY.md)', {
                unit: terms.departmentLabel
              })}
            </span>
            <Badge variant="secondary">{departments.length}</Badge>
          </div>
          <p className="max-w-[72ch] text-2xs leading-relaxed text-muted-foreground">
            {t(
              'ztc.shared.deptMemoriesDesc',
              'Each {{unit}} maintains an isolated MEMORY.md injected only into its members to save tokens and keep domain playbooks clean.',
              { unit: terms.departmentLabel }
            )}
          </p>
        </div>
        {departments.length > 0 ? (
          <Button type="button" size="xs" variant="outline" onClick={() => void handleOpenOrg()}>
            <GitBranch className="size-3" aria-hidden />
            <span>{t('ztc.shared.openOrgChartBtn', 'Manage in Org Chart')}</span>
          </Button>
        ) : null}
      </div>

      {loading && departments.length === 0 ? (
        <div className="flex items-center gap-2 rounded-lg border border-border/70 bg-muted/15 px-3 py-3 text-2xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          <span>{t('ztc.org.loading', 'Loading organization hierarchy…')}</span>
        </div>
      ) : error && departments.length === 0 ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-2xs text-destructive"
        >
          <AlertCircle className="size-3.5 shrink-0" aria-hidden />
          <span>{error}</span>
        </div>
      ) : departments.length === 0 ? (
        <div
          className={cn(
            'flex flex-col items-center justify-center gap-3.5 rounded-xl border border-border/75 px-6 py-10 text-center pelago-empty-stage',
            isCardFrame && 'min-h-[16rem] flex-1'
          )}
        >
          <div className="flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/15">
            <Building2 className="size-5" aria-hidden />
          </div>
          <p className="max-w-[48ch] text-xs leading-relaxed text-muted-foreground text-balance">
            {t(
              'ztc.shared.deptMemoriesEmpty',
              'No {{unit}} created yet. Create one in Org Chart or deploy a Company Blueprint to unlock scoped memories.',
              { unit: terms.departmentLabel }
            )}
          </p>
          <Button type="button" size="sm" onClick={() => void handleOpenOrg()}>
            <GitBranch className="size-3.5" aria-hidden />
            <span>{t('ztc.shared.openOrgChartBtn', 'Manage in Org Chart')}</span>
          </Button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-2">
            {departments.map((dept) => {
              const isSelected = inlineDept?.deptId === dept.deptId
              return (
                <button
                  key={dept.deptId}
                  type="button"
                  disabled={offline}
                  aria-pressed={isCardFrame ? isSelected : undefined}
                  onClick={() => void handleSelectDept(dept)}
                  className={cn(
                    'group flex w-full min-w-0 items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors outline-none hover:border-foreground/25 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none',
                    isCardFrame && isSelected
                      ? 'border-primary/50 bg-accent/60'
                      : 'border-border bg-muted/20'
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'h-7 w-1 shrink-0 rounded-full',
                      departmentAccentBarClass(dept.accentToken)
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-foreground">
                        {dept.name}
                      </span>
                      <Badge variant="secondary" className="max-w-32 shrink-0">
                        <span className="truncate">
                          {departmentKindDisplayLabel(dept, terms, t)}
                        </span>
                      </Badge>
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-3xs text-muted-foreground">
                      {`_departments/${dept.deptId}/MEMORY.md`}
                    </span>
                  </span>
                  <FileText
                    aria-hidden
                    className="size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground group-focus-visible:text-foreground"
                  />
                </button>
              )
            })}
          </div>

          {inlineDept ? (
            <div
              data-pelago-dept-memory-inline=""
              className="mt-1 flex min-h-[20rem] min-w-0 flex-1 flex-col rounded-xl border border-border/80 bg-muted/15 p-4 pelago-inset-well"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden
                    className={cn(
                      'h-4 w-1 shrink-0 rounded-full',
                      departmentAccentBarClass(inlineDept.accentToken)
                    )}
                  />
                  <h3 className="truncate text-sm font-semibold text-foreground">
                    {inlineDept.name}
                  </h3>
                  <Badge variant="secondary" className="shrink-0">
                    MEMORY.md
                  </Badge>
                </div>
                <span className="min-w-0 max-w-full truncate font-mono text-3xs text-muted-foreground">
                  {`_departments/${inlineDept.deptId}/MEMORY.md`}
                </span>
              </div>
              {offline ? (
                <p className="pt-3 text-2xs text-muted-foreground">
                  {t('pelago.shared.rail.offline', 'Offline')}
                </p>
              ) : (
                <PelagoDepartmentMemoryTab
                  key={`${hostId}:${inlineDept.deptId}`}
                  deptId={inlineDept.deptId}
                  deptName={inlineDept.name}
                  target={target}
                  fillHeight
                  onDirtyChange={setEditorDirty}
                />
              )}
            </div>
          ) : null}
        </>
      )}

      <Sheet
        open={!isCardFrame && activeDept !== null}
        onOpenChange={(open) => {
          if (!open) {
            void handleCloseSheet()
          }
        }}
      >
        <SheetContent
          side="right"
          onEscapeKeyDown={(event) => {
            if (editorDirty) {
              event.preventDefault()
              void handleCloseSheet()
            }
          }}
          onPointerDownOutside={(event) => {
            if (editorDirty) {
              event.preventDefault()
              void handleCloseSheet()
            }
          }}
        >
          <SheetTitle className="sr-only">
            {activeDept
              ? t('ztc.org.dept.memoryAria', '{{name}} MEMORY.md', { name: activeDept.name })
              : t('ztc.org.dept.tabMemory', 'Department Memory')}
          </SheetTitle>
          <SheetDescription className="sr-only">
            {t('ztc.shared.deptMemoriesSheetDesc', 'Edit scoped {{unit}} MEMORY.md', {
              unit: terms.departmentLabel
            })}
          </SheetDescription>
          {activeDept ? (
            <div className="flex h-full flex-col overflow-hidden">
              <div
                className={cn(
                  'h-1.5 w-full shrink-0',
                  departmentAccentBarClass(activeDept.accentToken)
                )}
              />
              <div className="flex items-center gap-2 border-b border-border px-4 py-3 pr-10">
                <h3 className="truncate text-sm font-semibold text-foreground">
                  {activeDept.name}
                </h3>
                <Badge variant="secondary">MEMORY.md</Badge>
              </div>
              <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto px-4 pb-4">
                <PelagoDepartmentMemoryTab
                  key={`${hostId}:${activeDept.deptId}`}
                  deptId={activeDept.deptId}
                  deptName={activeDept.name}
                  target={target}
                  onDirtyChange={setEditorDirty}
                />
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  )
}
