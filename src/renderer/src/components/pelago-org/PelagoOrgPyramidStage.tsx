// Zoomable, pannable stage rendering L0 Owner, L1 Chief drop slot, L2+ departments & unassigned pool.
import { useEffect, useRef, useState } from 'react'
import { Crown, Plus, UserPlus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { DepartmentTreeNode } from '../../../../shared/ztc-bots/pelago-department-tree'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import type { OrgTreeNode } from '../../../../shared/ztc-bots/pelago-org-tree'
import { PelagoOrgUnassignedPool } from './PelagoOrgChartChrome'
import {
  DRAG_MIME_BOT,
  DRAG_MIME_DEPT,
  PyramidChildrenRow,
  PyramidEmployeePill,
  type PyramidTaskBadge
} from './PelagoOrgPyramidEmployeePill'
import { PelagoOrgPyramidNode } from './PelagoOrgPyramidNode'

export type PyramidStageProps = {
  zoom: number
  onZoomChange: (updater: (z: number) => number) => void
  terms: ResolvedPelagoOrgTerminology
  chiefBot: Bot | null
  deptRoots: readonly DepartmentTreeNode[]
  directUnderChiefTree: readonly OrgTreeNode[]
  poolBots: readonly Bot[]
  hasDepartments: boolean
  botById: ReadonlyMap<string, Bot>
  selectedBotId: string | null
  selectedDeptId: string | null
  focusBotId: string | null
  highlightedBotIds: ReadonlySet<string>
  highlightedDeptIds: ReadonlySet<string>
  collapsedDeptIds: ReadonlySet<string>
  taskStatsByBotId: ReadonlyMap<string, PyramidTaskBadge>
  onSelectBot: (botId: string) => void
  onSelectDept: (dept: PelagoDepartmentRecord) => void
  onHoverBot: (botId: string | null) => void
  onToggleCollapse: (deptId: string) => void
  onOpenChannel: (groupId: string) => void
  onAddSubDept: (parentDeptId: string | null) => void
  onAppointChief: (botId: string) => void
  onDropBotToChief: (botId: string) => void
  onDropBotToDept: (botId: string, deptId: string, asHead: boolean) => void
  onDropDeptToDept: (childDeptId: string, parentDeptId: string | null) => void
  onDropUnassign: (botId: string) => void
}

export function PelagoOrgPyramidStage(props: PyramidStageProps): React.JSX.Element {
  const t = useTranslate()
  const viewportRef = useRef<HTMLDivElement>(null)
  const panRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(
    null
  )
  const [panning, setPanning] = useState(false)
  const [chiefDropActive, setChiefDropActive] = useState(false)
  const { onZoomChange } = props

  useEffect(() => {
    const el = viewportRef.current
    if (!el) {
      return
    }
    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        onZoomChange((z) =>
          Math.min(1.4, Math.max(0.6, +(z + (event.deltaY < 0 ? 0.08 : -0.08)).toFixed(2)))
        )
      }
    }
    el.addEventListener('wheel', handleWheel, { passive: false })
    return () => el.removeEventListener('wheel', handleWheel)
  }, [onZoomChange])

  const renderDirectSubNode = (node: OrgTreeNode): React.JSX.Element | null => {
    const bot = props.botById.get(node.botId)
    if (!bot) {
      return null
    }
    const childItems = node.children
      .map((child) => {
        const element = renderDirectSubNode(child)
        return element
          ? { key: child.botId, highlighted: props.highlightedBotIds.has(child.botId), element }
          : null
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    return (
      <div className="flex flex-col items-center">
        <div className="w-48">
          <PyramidEmployeePill
            bot={bot}
            terms={props.terms}
            selected={props.selectedBotId === bot.id}
            highlighted={props.highlightedBotIds.has(bot.id)}
            taskBadge={props.taskStatsByBotId.get(bot.id)}
            onClick={() => props.onSelectBot(bot.id)}
            onHover={props.onHoverBot}
          />
        </div>
        {childItems.length > 0 ? (
          <PyramidChildrenRow
            count={childItems.length}
            parentHighlighted={props.highlightedBotIds.has(bot.id)}
            items={childItems}
          />
        ) : null}
      </div>
    )
  }

  const nodeCallbacks = {
    selectedBotId: props.selectedBotId,
    selectedDeptId: props.selectedDeptId,
    highlightedBotIds: props.highlightedBotIds,
    highlightedDeptIds: props.highlightedDeptIds,
    collapsedDeptIds: props.collapsedDeptIds,
    taskStatsByBotId: props.taskStatsByBotId,
    botById: props.botById,
    terms: props.terms,
    onSelectBot: props.onSelectBot,
    onSelectDept: props.onSelectDept,
    onHoverBot: props.onHoverBot,
    onToggleCollapse: props.onToggleCollapse,
    onOpenChannel: props.onOpenChannel,
    onAddSubDept: (parentId: string) => props.onAddSubDept(parentId),
    onDropBotToDept: props.onDropBotToDept,
    onDropDeptToDept: (childId: string, parentId: string) =>
      props.onDropDeptToDept(childId, parentId)
  }

  const directItems = props.directUnderChiefTree
    .map((node) => {
      const element = renderDirectSubNode(node)
      return element
        ? {
            key: `bot:${node.botId}`,
            highlighted: props.highlightedBotIds.has(node.botId),
            element
          }
        : null
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)

  const pyramidItems = [
    ...props.deptRoots.map((node) => ({
      key: `dept:${node.department.deptId}`,
      highlighted: props.highlightedDeptIds.has(node.department.deptId),
      element: <PelagoOrgPyramidNode node={node} cb={nodeCallbacks} />
    })),
    ...directItems
  ]

  const stopPan = () => {
    panRef.current = null
    setPanning(false)
  }

  return (
    <div
      ref={viewportRef}
      role="region"
      aria-label={t('ztc.org.pyramid.stageAria', 'Interactive organization chart canvas')}
      onMouseDown={(event) => {
        if (event.button !== 0 || !viewportRef.current) {
          return
        }
        const targetEl = event.target as HTMLElement | null
        if (targetEl?.closest('button, a, input, select, textarea, [draggable="true"]')) {
          return
        }
        panRef.current = {
          x: event.clientX,
          y: event.clientY,
          scrollLeft: viewportRef.current.scrollLeft,
          scrollTop: viewportRef.current.scrollTop
        }
        setPanning(true)
      }}
      onMouseMove={(event) => {
        if (panRef.current && viewportRef.current) {
          viewportRef.current.scrollLeft =
            panRef.current.scrollLeft - (event.clientX - panRef.current.x)
          viewportRef.current.scrollTop =
            panRef.current.scrollTop - (event.clientY - panRef.current.y)
        }
      }}
      onMouseUp={stopPan}
      onMouseLeave={stopPan}
      className={cn(
        'scrollbar-sleek max-h-[72vh] min-h-72 overflow-auto bg-muted/15 px-6 py-6 select-none',
        panning ? 'cursor-grabbing' : 'cursor-grab'
      )}
    >
      {/* CSS zoom scales layout scroll bounds natively in Chromium so left/bottom edges never clip. */}
      <div
        className="mx-auto flex w-max min-w-full flex-col items-center"
        style={{ zoom: props.zoom }}
      >
        <div className="flex items-center gap-2 rounded-full border border-border bg-card px-4 py-1.5 shadow-xs">
          <Crown className="size-3.5 text-ztc-chart-3" />
          <span className="text-xs font-semibold text-foreground">{props.terms.ownerLabel}</span>
          <Badge variant="outline">L0</Badge>
        </div>
        <div className={cn('h-5 w-px', props.focusBotId ? 'bg-primary' : 'bg-border')} />

        <div
          onDragOver={(event) => {
            if (
              event.dataTransfer.types.includes(DRAG_MIME_BOT) ||
              event.dataTransfer.types.includes(DRAG_MIME_DEPT)
            ) {
              event.preventDefault()
              event.dataTransfer.dropEffect = 'move'
              setChiefDropActive(true)
            }
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setChiefDropActive(false)
            }
          }}
          onDrop={(event) => {
            event.preventDefault()
            setChiefDropActive(false)
            const botId = event.dataTransfer.getData(DRAG_MIME_BOT)
            if (botId) {
              if (!props.chiefBot) {
                props.onAppointChief(botId)
              } else if (botId !== props.chiefBot.id) {
                props.onDropBotToChief(botId)
              }
              return
            }
            const deptId = event.dataTransfer.getData(DRAG_MIME_DEPT)
            if (deptId) {
              props.onDropDeptToDept(deptId, null)
            }
          }}
          className={cn(
            'w-64 rounded-xl border bg-card p-2.5 shadow-xs transition-all motion-reduce:transition-none',
            chiefDropActive ? 'border-primary ring-2 ring-primary/40' : 'border-primary/40'
          )}
        >
          <div className="mb-1.5 flex items-center justify-between px-0.5 text-3xs font-medium text-muted-foreground">
            <span>{props.terms.chiefLabel}</span>
            <Badge variant="default">L1</Badge>
          </div>
          {props.chiefBot ? (
            <PyramidEmployeePill
              bot={props.chiefBot}
              terms={props.terms}
              isHead
              selected={props.selectedBotId === props.chiefBot.id}
              highlighted={props.highlightedBotIds.has(props.chiefBot.id)}
              taskBadge={props.taskStatsByBotId.get(props.chiefBot.id)}
              onClick={() => props.onSelectBot(props.chiefBot!.id)}
              onHover={props.onHoverBot}
            />
          ) : (
            <div className="flex items-center justify-center gap-1.5 rounded-md border border-dashed border-border px-2 py-2 text-center text-2xs text-muted-foreground">
              <UserPlus className="size-3.5 shrink-0" />
              <span>
                {t('ztc.org.pyramid.noChief', 'Drag or click a bot to appoint {{label}}', {
                  label: props.terms.chiefLabel
                })}
              </span>
            </div>
          )}
        </div>

        {pyramidItems.length > 0 ? (
          <PyramidChildrenRow
            count={pyramidItems.length}
            parentHighlighted={
              props.highlightedBotIds.size > 0 || props.highlightedDeptIds.size > 0
            }
            items={pyramidItems}
          />
        ) : (
          <div className="mt-5 flex flex-col items-center gap-1.5 rounded-lg border border-dashed border-border/90 bg-card/60 px-6 py-4 text-center">
            <p className="text-xs font-medium text-foreground">
              {t('ztc.org.pyramid.noDeptsYet', 'No {{unit}} created yet', {
                unit: props.terms.departmentLabel
              })}
            </p>
            <p className="text-2xs text-muted-foreground">
              {t(
                'ztc.org.pyramid.noDeptsHint',
                'Create {{unit}} units to build a company pyramid with auto-synced channels.',
                { unit: props.terms.departmentLabel }
              )}
            </p>
            <Button
              size="xs"
              variant="outline"
              className="mt-1"
              onClick={() => props.onAddSubDept(null)}
            >
              <Plus className="size-3" />
              <span>
                {t('ztc.org.dept.newBtn', 'New {{unit}}', { unit: props.terms.departmentLabel })}
              </span>
            </Button>
          </div>
        )}

        {props.poolBots.length > 0 || props.hasDepartments ? (
          <PelagoOrgUnassignedPool
            bots={props.poolBots}
            terms={props.terms}
            selectedBotId={props.selectedBotId}
            highlightedBotIds={props.highlightedBotIds}
            taskStatsByBotId={props.taskStatsByBotId}
            onSelectBot={props.onSelectBot}
            onHoverBot={props.onHoverBot}
            onDropUnassign={props.onDropUnassign}
          />
        ) : null}
      </div>
    </div>
  )
}
