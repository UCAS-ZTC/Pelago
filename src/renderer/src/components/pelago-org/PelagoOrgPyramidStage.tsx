// Zoomable, pannable stage rendering L0 Owner, L1 Chief drop slot, L2+ departments & unassigned pool.
import { useEffect, useRef, useState } from 'react'
import { Plus, UserPlus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { DepartmentTreeNode } from '../../../../shared/ztc-bots/pelago-department-tree'
import type {
  PelagoOrgTerminology,
  ResolvedPelagoOrgTerminology
} from '../../../../shared/ztc-bots/pelago-org-terminology'
import type { OrgTreeNode } from '../../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import { PelagoOrgUnassignedPool } from './PelagoOrgChartChrome'
import { PelagoOrgFloatingZoomPill } from './PelagoOrgFloatingZoomPill'
import { PelagoOrgFounderPill } from './PelagoOrgFounderPill'
import {
  DRAG_MIME_BOT,
  DRAG_MIME_DEPT,
  PyramidChildrenRow,
  PyramidEmployeePill,
  type PyramidTaskBadge
} from './PelagoOrgPyramidEmployeePill'
import { PelagoOrgPyramidNode } from './PelagoOrgPyramidNode'

export type PyramidStageProps = {
  hostId: string
  target: PelagoOrgRpcTarget
  rawTerminology?: PelagoOrgTerminology | null
  onChanged: () => Promise<void>
  zoom: number
  autoFit: boolean
  fitSeq: number
  onZoomChange: (updater: (z: number) => number) => void
  onAutoFitZoom: (next: number) => void
  onEnableAutoFit?: () => void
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
  const contentRef = useRef<HTMLDivElement>(null)
  const zoomRef = useRef(props.zoom)
  useEffect(() => {
    zoomRef.current = props.zoom
  }, [props.zoom])
  const panRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(
    null
  )
  const [panning, setPanning] = useState(false)
  const [chiefDropActive, setChiefDropActive] = useState(false)
  const { autoFit, fitSeq, onAutoFitZoom, onZoomChange } = props
  const hasBranches = props.deptRoots.length > 0 || props.directUnderChiefTree.length > 0

  useEffect(() => {
    if (!autoFit) {
      return
    }
    const viewportEl = viewportRef.current
    const contentEl = contentRef.current
    if (!viewportEl || !contentEl) {
      return
    }
    let rafId = 0
    const measure = () => {
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        const naturalW = contentEl.offsetWidth
        const naturalH = contentEl.offsetHeight
        if (naturalW <= 0 || naturalH <= 0) {
          return
        }
        const availW = Math.max(200, viewportEl.clientWidth - 64)
        const availH = Math.max(200, viewportEl.clientHeight - 64)
        const maxScale = hasBranches ? 1.18 : 1.12
        const raw = Math.min(availW / naturalW, availH / naturalH)
        const clamped = Math.min(maxScale, Math.max(0.6, raw))
        const next = Math.floor(clamped * 100) / 100
        if (Math.abs(next - zoomRef.current) >= 0.02) {
          onAutoFitZoom(next)
        }
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(viewportEl)
    observer.observe(contentEl)
    return () => {
      cancelAnimationFrame(rafId)
      observer.disconnect()
    }
  }, [autoFit, fitSeq, hasBranches, onAutoFitZoom])

  useEffect(() => {
    const el = viewportRef.current
    if (!el) {
      return
    }
    const isMac = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac')
    const handleWheel = (event: WheelEvent) => {
      if ((event.ctrlKey || (isMac && event.metaKey)) && event.deltaY !== 0) {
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
        <div className="w-[clamp(200px,18vw,256px)]">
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

  useEffect(() => {
    if (!panning) {
      return
    }
    const handleWindowMouseUp = () => {
      panRef.current = null
      setPanning(false)
    }
    window.addEventListener('mouseup', handleWindowMouseUp)
    window.addEventListener('blur', handleWindowMouseUp)
    return () => {
      window.removeEventListener('mouseup', handleWindowMouseUp)
      window.removeEventListener('blur', handleWindowMouseUp)
    }
  }, [panning])

  return (
    <div className="relative">
      <div
        ref={viewportRef}
        role="region"
        tabIndex={0}
        data-pelago-org-canvas=""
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
        onMouseUp={() => {
          panRef.current = null
          setPanning(false)
        }}
        className={cn(
          // Fixed responsive height decouples viewport clientHeight from zoomed content so Auto-Fit cannot ratchet down.
          'scrollbar-sleek flex h-[clamp(380px,58vh,660px)] flex-col overflow-auto bg-muted/20 px-6 py-6 outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          panning ? 'cursor-grabbing' : 'cursor-grab'
        )}
      >
        {/* CSS zoom scales layout scroll bounds natively in Chromium so left/bottom edges never clip. */}
        <div className="mx-auto my-auto w-max" style={{ zoom: props.zoom }}>
          <div ref={contentRef} className="flex w-max flex-col items-center pb-14">
            <PelagoOrgFounderPill
              hostId={props.hostId}
              target={props.target}
              rawTerminology={props.rawTerminology}
              onChanged={props.onChanged}
            />
            <div className={cn('h-6 w-px', props.focusBotId ? 'bg-primary' : 'bg-border')} />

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
                'w-[clamp(260px,24vw,340px)] rounded-xl border bg-card p-3.5 shadow-xs transition-all motion-reduce:transition-none',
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
              <div className="mt-6 flex w-[clamp(300px,42vw,540px)] flex-col items-center gap-2 rounded-xl border border-dashed border-border/90 bg-card/75 px-8 py-6 text-center shadow-xs">
                <p className="text-sm font-medium text-foreground">
                  {t('ztc.org.pyramid.noDeptsYet', 'No {{unit}} created yet', {
                    unit: props.terms.departmentLabel
                  })}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'ztc.org.pyramid.noDeptsHint',
                    'Create {{unit}} units to build a company pyramid with auto-synced channels.',
                    { unit: props.terms.departmentLabel }
                  )}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-1"
                  onClick={() => props.onAddSubDept(null)}
                >
                  <Plus className="size-3.5" />
                  <span>
                    {t('ztc.org.dept.newBtn', 'New {{unit}}', {
                      unit: props.terms.departmentLabel
                    })}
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
      </div>
      <PelagoOrgFloatingZoomPill
        zoom={props.zoom}
        autoFit={props.autoFit}
        onZoomChange={props.onZoomChange}
        onEnableAutoFit={props.onEnableAutoFit}
      />
    </div>
  )
}
