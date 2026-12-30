// Compact mini org-chart preview rendered inside each blueprint card on Step 3 of the welcome wizard.
import { Crown } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { departmentAccentBarClass } from '../pelago-org/pelago-org-display'
import type { BlueprintDeptSpec } from './pelago-company-blueprints'

const MAX_PREVIEW_ROOT_DEPTS = 2
const MAX_PREVIEW_CHILD_DEPTS = 3

/** Selects preview department pills and counts any remainder so diagram + overflow always match total count. */
export function selectBlueprintPreviewDepartments(
  departments: readonly BlueprintDeptSpec[],
  maxRoots = MAX_PREVIEW_ROOT_DEPTS,
  maxChildren = MAX_PREVIEW_CHILD_DEPTS
): {
  visibleRoots: readonly BlueprintDeptSpec[]
  visibleChildren: readonly BlueprintDeptSpec[]
  hiddenCount: number
} {
  const roots = departments.filter((d) => d.parentDeptId === null)
  const children = departments.filter((d) => d.parentDeptId !== null)
  const visibleRoots = roots.slice(0, maxRoots)
  const visibleChildren = children.slice(0, maxChildren)
  const hiddenCount = Math.max(
    0,
    departments.length - visibleRoots.length - visibleChildren.length
  )
  return { visibleRoots, visibleChildren, hiddenCount }
}

export function PelagoWelcomeBlueprintPreview({
  chiefShortLabel,
  departments,
  maxRoots = MAX_PREVIEW_ROOT_DEPTS,
  maxChildren = MAX_PREVIEW_CHILD_DEPTS
}: {
  chiefShortLabel: string
  departments: readonly BlueprintDeptSpec[]
  maxRoots?: number
  maxChildren?: number
}): React.JSX.Element {
  const t = useTranslate()
  const { visibleRoots, visibleChildren, hiddenCount } = selectBlueprintPreviewDepartments(
    departments,
    maxRoots,
    maxChildren
  )
  return (
    <span
      className="flex w-full flex-col items-center gap-1 rounded-lg border border-border/70 bg-muted/25 p-2 text-3xs"
      aria-hidden
    >
      <span
        title={chiefShortLabel}
        className="inline-flex max-w-full items-center gap-1 rounded border border-primary/35 bg-card px-2 py-0.5 font-medium text-foreground"
      >
        <Crown className="size-2.5 shrink-0 text-ztc-chart-3" />
        <span className="max-w-48 truncate">{chiefShortLabel}</span>
      </span>
      {visibleRoots.length > 0 ? (
        <>
          <span className="h-1.5 w-px bg-border" />
          <span className="flex flex-wrap justify-center gap-1">
            {visibleRoots.map((root) => {
              const rootName = t(root.nameKey, root.nameFallback)
              return (
                <span
                  key={root.deptId}
                  data-pelago-blueprint-dept={root.deptId}
                  title={rootName}
                  className="inline-flex max-w-full items-center gap-1 rounded border border-border bg-card px-1.5 py-0.5 text-foreground"
                >
                  {visibleRoots.length > 1 ? (
                    <span
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        departmentAccentBarClass(root.accentToken)
                      )}
                    />
                  ) : null}
                  <span className="truncate">{rootName}</span>
                </span>
              )
            })}
          </span>
        </>
      ) : null}
      {visibleChildren.length > 0 || hiddenCount > 0 ? (
        <span className="mt-0.5 flex flex-wrap justify-center gap-1">
          {visibleChildren.map((child) => {
            const childName = t(child.nameKey, child.nameFallback)
            return (
              <span
                key={child.deptId}
                data-pelago-blueprint-dept={child.deptId}
                title={childName}
                className="inline-flex max-w-44 items-center gap-1 rounded border border-border/80 bg-background px-1.5 py-0.5 text-muted-foreground"
              >
                <span
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    departmentAccentBarClass(child.accentToken)
                  )}
                />
                <span className="truncate">{childName}</span>
              </span>
            )
          })}
          {hiddenCount > 0 ? (
            <span
              data-pelago-blueprint-more=""
              className="inline-flex items-center rounded border border-dashed border-border/80 bg-background px-1.5 py-0.5 text-muted-foreground"
            >
              {t('pelago.onboarding.blueprint.moreUnits', '{{count}} more', {
                count: hiddenCount
              })}
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  )
}
