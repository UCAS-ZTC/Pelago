// Recursive Company Pyramid Department container card with vertical overflow branching and drag-and-drop.
import { useState } from 'react'
import { ChevronDown, ChevronRight, GripVertical, MessageSquare, Plus, UserPlus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import {
  PELAGO_MAX_DEPARTMENT_DEPTH,
  type PelagoDepartmentRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'
import type { DepartmentTreeNode } from '../../../../shared/ztc-bots/pelago-department-tree'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import {
  DRAG_MIME_BOT,
  DRAG_MIME_DEPT,
  PYRAMID_CONNECTOR_BG,
  PYRAMID_CONNECTOR_BORDER,
  PyramidChildrenRow,
  PyramidEmployeePill,
  type PyramidTaskBadge
} from './PelagoOrgPyramidEmployeePill'
import { departmentAccentBarClass, departmentKindDisplayLabel } from './pelago-org-display'
import { usePelagoOrgSearchJump } from './pelago-org-panel-state'

export type PyramidNodeCallbacks = {
  selectedBotId: string | null
  selectedDeptId: string | null
  highlightedBotIds: ReadonlySet<string>
  highlightedDeptIds: ReadonlySet<string>
  collapsedDeptIds: ReadonlySet<string>
  taskStatsByBotId: ReadonlyMap<string, PyramidTaskBadge>
  botById: ReadonlyMap<string, Bot>
  terms: ResolvedPelagoOrgTerminology
  onSelectBot: (botId: string) => void
  onSelectDept: (dept: PelagoDepartmentRecord) => void
  onHoverBot: (botId: string | null) => void
  onToggleCollapse: (deptId: string) => void
  onOpenChannel: (groupId: string) => void
  onAddSubDept: (parentDeptId: string) => void
  onAddEmployee: (dept: PelagoDepartmentRecord) => void
  onDropBotToDept: (botId: string, deptId: string, asHead: boolean) => void
  onDropDeptToDept: (childDeptId: string, parentDeptId: string) => void
}

const VERTICAL_BRANCH_THRESHOLD = 4

export function PelagoOrgPyramidNode({
  node,
  cb
}: {
  node: DepartmentTreeNode
  cb: PyramidNodeCallbacks
}): React.JSX.Element {
  const t = useTranslate()
  const searchJump = usePelagoOrgSearchJump()
  const { department: dept } = node
  const [dropZone, setDropZone] = useState<'none' | 'card' | 'head'>('none')

  const headBot = node.headBotId ? (cb.botById.get(node.headBotId) ?? null) : null
  const members = node.directMemberBotIds
    .map((id) => cb.botById.get(id))
    .filter((entry): entry is Bot => Boolean(entry))
  const collapsed = cb.collapsedDeptIds.has(dept.deptId)
  const selected = cb.selectedDeptId === dept.deptId
  const isSearchMatch = searchJump.matchedDeptIds.has(dept.deptId)
  const isJumped =
    searchJump.selectedJump?.kind === 'dept' && searchJump.selectedJump.id === dept.deptId
  const highlighted = cb.highlightedDeptIds.has(dept.deptId) || isSearchMatch
  const hasChildren = node.children.length > 0
  const useVerticalChildren = node.children.length > VERTICAL_BRANCH_THRESHOLD
  const canAddSubDept = node.depth < PELAGO_MAX_DEPARTMENT_DEPTH

  const deptActiveCount = [node.headBotId, ...node.directMemberBotIds].reduce(
    (sum, id) => (id ? sum + (cb.taskStatsByBotId.get(id)?.active ?? 0) : sum),
    0
  )

  const acceptDrag = (e: React.DragEvent, zone: 'card' | 'head') => {
    const types = e.dataTransfer.types
    if (types.includes(DRAG_MIME_BOT) || (zone === 'card' && types.includes(DRAG_MIME_DEPT))) {
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      setDropZone(zone)
    }
  }

  const clearIfLeft = (e: React.DragEvent) => {
    if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) {
      setDropZone('none')
    }
  }

  const handleDrop = (e: React.DragEvent, asHead: boolean) => {
    const botId = e.dataTransfer.getData(DRAG_MIME_BOT)
    if (botId) {
      e.preventDefault()
      e.stopPropagation()
      setDropZone('none')
      cb.onDropBotToDept(botId, dept.deptId, asHead)
      return
    }
    // Always re-parent a dragged department even if dropped over the head slot (which highlighted the card).
    const childDeptId = e.dataTransfer.getData(DRAG_MIME_DEPT)
    if (childDeptId) {
      e.preventDefault()
      e.stopPropagation()
      setDropZone('none')
      if (childDeptId !== dept.deptId) {
        cb.onDropDeptToDept(childDeptId, dept.deptId)
      }
    }
  }

  const openChannelLabel = t('ztc.org.dept.openChannel', 'Open Channel')
  const addEmployeeLabel = t('pelago.dept.newEmployeeTooltip', 'Create employee in {{dept}}', {
    dept: dept.name
  })
  const addSubLabel = t('ztc.org.dept.addSubNamed', 'Add sub-{{unit}}', {
    unit: cb.terms.departmentLabel
  })
  const toggleLabel = collapsed
    ? t('ztc.org.pyramid.expand', 'Expand')
    : t('ztc.org.pyramid.collapse', 'Collapse')

  return (
    <div className="flex flex-col items-center">
      <div
        data-pelago-org-dept-node={dept.deptId}
        onDragOver={(e) => acceptDrag(e, 'card')}
        onDragLeave={clearIfLeft}
        onDrop={(e) => handleDrop(e, false)}
        className={cn(
          'flex w-[clamp(248px,25cqi,336px)] flex-col overflow-hidden rounded-xl border bg-card shadow-xs transition-all motion-reduce:transition-none',
          selected || isJumped
            ? 'border-primary ring-2 ring-primary/30'
            : dropZone === 'card'
              ? 'border-primary bg-primary/5 ring-2 ring-primary/40'
              : highlighted
                ? 'border-primary/70'
                : 'border-border'
        )}
      >
        <div className={cn('h-1.5 w-full', departmentAccentBarClass(dept.accentToken))} />
        <div className="flex items-center gap-1 border-b border-border/60 px-2.5 py-2.5">
          <span
            draggable
            data-pelago-dept-drag-handle={dept.deptId}
            title={t('ztc.org.pyramid.dragDeptHandle', 'Drag to move {{unit}}', {
              unit: cb.terms.departmentLabel
            })}
            onDragStart={(e) => {
              e.stopPropagation()
              e.dataTransfer.setData(DRAG_MIME_DEPT, dept.deptId)
              e.dataTransfer.effectAllowed = 'move'
            }}
            className="flex size-5 shrink-0 cursor-grab items-center justify-center rounded text-muted-foreground/70 hover:bg-accent hover:text-foreground active:cursor-grabbing [&_svg]:pointer-events-none"
          >
            <GripVertical className="size-3" aria-hidden />
          </span>
          <button
            type="button"
            onClick={() => cb.onSelectDept(dept)}
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded-xs text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <span
              title={dept.name}
              className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground"
            >
              {dept.name}
            </span>
            <Badge variant="secondary">
              <span className="max-w-32 truncate">
                {departmentKindDisplayLabel(dept, cb.terms, t)}
              </span>
            </Badge>
          </button>
          <span className="shrink-0 text-3xs font-medium text-muted-foreground tabular-nums">
            {node.totalBotCount}
          </span>
          {dept.linkedGroupId ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    cb.onOpenChannel(dept.linkedGroupId!)
                  }}
                  aria-label={`${openChannelLabel}: ${dept.name}`}
                  className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <MessageSquare className="size-3" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">{openChannelLabel}</TooltipContent>
            </Tooltip>
          ) : null}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  cb.onAddEmployee(dept)
                }}
                aria-label={addEmployeeLabel}
                className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:bg-accent hover:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <UserPlus className="size-3" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top">{addEmployeeLabel}</TooltipContent>
          </Tooltip>
          {canAddSubDept ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    cb.onAddSubDept(dept.deptId)
                  }}
                  aria-label={`${addSubLabel}: ${dept.name}`}
                  className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <Plus className="size-3" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">{addSubLabel}</TooltipContent>
            </Tooltip>
          ) : null}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  cb.onToggleCollapse(dept.deptId)
                }}
                aria-expanded={!collapsed}
                aria-label={`${toggleLabel}: ${dept.name}`}
                className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                {collapsed ? (
                  <ChevronRight className="size-3" />
                ) : (
                  <ChevronDown className="size-3" />
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent side="top">{toggleLabel}</TooltipContent>
          </Tooltip>
        </div>

        {collapsed ? (
          <button
            type="button"
            aria-expanded={false}
            aria-label={`${toggleLabel}: ${dept.name}`}
            onClick={() => cb.onToggleCollapse(dept.deptId)}
            className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-3xs text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <span className="truncate">
              {headBot
                ? `${cb.terms.leadLabel}: ${headBot.name}`
                : t('ztc.org.dept.vacantHead', 'Vacant')}
            </span>
            <span className="shrink-0 tabular-nums">
              {deptActiveCount > 0
                ? t('ztc.org.pyramid.activeSummary', '{{count}} active', { count: deptActiveCount })
                : hasChildren
                  ? t('ztc.org.pyramid.subSummary', '{{count}} sub-units', {
                      count: node.children.length
                    })
                  : null}
            </span>
          </button>
        ) : (
          <div className="flex flex-col gap-2 p-2.5">
            <div
              onDragOver={(e) => acceptDrag(e, 'head')}
              onDragLeave={clearIfLeft}
              onDrop={(e) => handleDrop(e, true)}
              className={cn(
                'rounded-md transition-colors motion-reduce:transition-none',
                dropZone === 'head' && 'ring-2 ring-primary'
              )}
            >
              {headBot ? (
                <PyramidEmployeePill
                  bot={headBot}
                  terms={cb.terms}
                  isHead
                  selected={cb.selectedBotId === headBot.id}
                  highlighted={cb.highlightedBotIds.has(headBot.id)}
                  hasExplicitOverride={Boolean(normalizeBotOrg(headBot).managerBotId)}
                  taskBadge={cb.taskStatsByBotId.get(headBot.id)}
                  onClick={() => cb.onSelectBot(headBot.id)}
                  onHover={cb.onHoverBot}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => cb.onSelectDept(dept)}
                  className="flex w-full items-center justify-center gap-1 rounded-md border border-dashed border-border/80 px-2 py-1.5 text-3xs text-muted-foreground outline-none hover:border-primary/50 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <UserPlus className="size-3" />
                  <span>
                    {t('ztc.org.dept.appointHead', 'Appoint {{lead}}', {
                      lead: cb.terms.leadLabel
                    })}
                  </span>
                </button>
              )}
            </div>
            {members.length > 0 ? (
              <div className="flex flex-col gap-1 border-t border-border/50 pt-1.5">
                {members.map((bot) => (
                  <PyramidEmployeePill
                    key={bot.id}
                    bot={bot}
                    terms={cb.terms}
                    selected={cb.selectedBotId === bot.id}
                    highlighted={cb.highlightedBotIds.has(bot.id)}
                    hasExplicitOverride={Boolean(normalizeBotOrg(bot).managerBotId)}
                    taskBadge={cb.taskStatsByBotId.get(bot.id)}
                    onClick={() => cb.onSelectBot(bot.id)}
                    onHover={cb.onHoverBot}
                  />
                ))}
              </div>
            ) : headBot ? (
              <div className="px-1 pt-0.5 text-center text-3xs text-muted-foreground">
                {t('ztc.org.pyramid.dropMembersHint', 'Drag {{member}} here to assign', {
                  member: cb.terms.memberLabel
                })}
              </div>
            ) : null}
            <button
              type="button"
              onClick={() => cb.onAddEmployee(dept)}
              className="flex w-full items-center justify-center gap-1 rounded-md border border-dashed border-border/70 px-2 py-1 text-3xs text-muted-foreground outline-none transition-colors hover:border-primary/50 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none"
            >
              <Plus className="size-3" />
              <span>{t('pelago.dept.newEmployeeBtn', 'New Employee')}</span>
            </button>
          </div>
        )}
      </div>

      {hasChildren && !collapsed ? (
        useVerticalChildren ? (
          <div className="flex flex-col items-center">
            <div className={cn('h-4 w-px', highlighted ? 'bg-primary' : PYRAMID_CONNECTOR_BG)} />
            <div className={cn('relative flex flex-col gap-3 border-l pt-2 pl-4', PYRAMID_CONNECTOR_BORDER)}>
              {/* Connect the centered parent stem cleanly to the left vertical rail at any child width. */}
              <span
                aria-hidden
                className={cn(
                  'pointer-events-none absolute top-0 left-0 h-px w-1/2',
                  highlighted ? 'bg-primary' : PYRAMID_CONNECTOR_BG
                )}
              />
              {node.children.map((child) => (
                <div key={child.department.deptId} className="relative">
                  <span
                    aria-hidden
                    className={cn(
                      'pointer-events-none absolute top-5 -left-4 h-px w-4',
                      PYRAMID_CONNECTOR_BG
                    )}
                  />
                  <PelagoOrgPyramidNode node={child} cb={cb} />
                </div>
              ))}
            </div>
          </div>
        ) : (
          <PyramidChildrenRow
            count={node.children.length}
            parentHighlighted={highlighted}
            items={node.children.map((child) => ({
              key: child.department.deptId,
              highlighted: cb.highlightedDeptIds.has(child.department.deptId),
              element: <PelagoOrgPyramidNode node={child} cb={cb} />
            }))}
          />
        )
      ) : null}
    </div>
  )
}
