// Department-scoped MEMORY.md hub directory embedded inside Team Shared Memory tab, reusing PelagoDepartmentMemoryTab.
import { useState } from 'react'
import { AlertCircle, Building2, FileText, GitBranch, Loader2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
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
  const terms = usePelagoOrgTerminology(undefined, hostId)
  // Bind selection to hostId + updatedAt epoch of opened dept so deleted-then-recreated depts never pop back open unexpectedly.
  const [selection, setSelection] = useState<{
    hostId: string
    deptId: string
    createdAt: number
  } | null>(null)
  const activeDept =
    selection && selection.hostId === hostId
      ? (departments.find(
          (entry) => entry.deptId === selection.deptId && entry.createdAt === selection.createdAt
        ) ?? null)
      : null

  return (
    <div
      className={cn(
        '@container flex flex-col gap-2.5',
        frame === 'card'
          ? 'rounded-xl border border-border bg-card p-4 shadow-xs'
          : frame === 'divider'
            ? 'mt-4 border-t border-border pt-4'
            : undefined
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-foreground">
            <Building2 className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span>
              {t('ztc.shared.deptMemoriesTitle', '{{unit}}-Scoped Memories (MEMORY.md)', {
                unit: terms.departmentLabel
              })}
            </span>
            <Badge variant="secondary">{departments.length}</Badge>
          </div>
          <p className="text-2xs text-muted-foreground">
            {t(
              'ztc.shared.deptMemoriesDesc',
              'Each {{unit}} maintains an isolated MEMORY.md injected only into its members to save tokens and keep domain playbooks clean.',
              { unit: terms.departmentLabel }
            )}
          </p>
        </div>
        <Button type="button" size="xs" variant="outline" onClick={onOpenOrg}>
          <GitBranch className="size-3" aria-hidden />
          <span>{t('ztc.shared.openOrgChartBtn', 'Manage in Org Chart')}</span>
        </Button>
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
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border bg-muted/15 px-3 py-3 text-2xs text-muted-foreground">
          <span>
            {t(
              'ztc.shared.deptMemoriesEmpty',
              'No {{unit}} created yet. Create one in Org Chart or deploy a Company Blueprint to unlock scoped memories.',
              { unit: terms.departmentLabel }
            )}
          </span>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2 @md:grid-cols-2 @2xl:grid-cols-3">
          {departments.map((dept) => (
            <button
              key={dept.deptId}
              type="button"
              disabled={offline}
              onClick={() =>
                setSelection({ hostId, deptId: dept.deptId, createdAt: dept.createdAt })
              }
              className="group flex items-center gap-2.5 rounded-lg border border-border bg-muted/20 px-3 py-2.5 text-left transition-colors outline-none hover:border-foreground/25 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none"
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
                  <Badge variant="secondary" className="max-w-16 shrink-0">
                    <span className="truncate">{departmentKindDisplayLabel(dept, terms, t)}</span>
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
          ))}
        </div>
      )}

      <Sheet
        open={activeDept !== null}
        onOpenChange={(open) => {
          if (!open) {
            setSelection(null)
          }
        }}
      >
        <SheetContent side="right">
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
                />
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  )
}
