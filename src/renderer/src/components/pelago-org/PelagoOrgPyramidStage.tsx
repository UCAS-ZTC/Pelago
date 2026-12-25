// Zoomable, pannable stage rendering L0 Owner, L1 Chief drop slot, L2+ departments & unassigned pool.
import { useState } from 'react'
import { Crown, Loader2, Plus, UserPlus } from 'lucide-react'
import { openBotTemplates } from '@/components/bots/templates/bot-templates-open'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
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
import { PelagoOrgFloatingZoomPill } from './PelagoOrgFloatingZoomPill'
import { PelagoOrgFounderPill } from './PelagoOrgFounderPill'
import {
  DRAG_MIME_BOT,
  DRAG_MIME_DEPT,
  PYRAMID_CONNECTOR_BG,
  PyramidChildrenRow,
  PyramidEmployeePill,
  type PyramidTaskBadge
} from './PelagoOrgPyramidEmployeePill'
import { PelagoOrgPyramidNode } from './PelagoOrgPyramidNode'
import {
  usePelagoOrgCanvasMutating,
  usePelagoOrgSearchJump
} from './pelago-org-panel-state'
import { usePelagoPyramidPanZoom } from './use-pelago-pyramid-pan-zoom'

export type PyramidStageProps = {
  hostId: string
  target: PelagoOrgRpcTarget
  rawTerminology?: PelagoOrgTerminology | null
  fillHeight?: boolean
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
  onAddEmployee: (dept: PelagoDepartmentRecord) => void
  onAppointChief: (botId: string) => void
  onHireChief?: () => void
  onDropBotToChief: (botId: string) => void
  onDropBotToDept: (botId: string, deptId: string, asHead: boolean) => void
  onDropDeptToDept: (childDeptId: string, parentDeptId: string | null) => void
}

export function PelagoOrgPyramidStage(props: PyramidStageProps): React.JSX.Element {
  const t = useTranslate()
  const searchJump = usePelagoOrgSearchJump()
  const isMutating = usePelagoOrgCanvasMutating(props.hostId)
  const [chiefDropActive, setChiefDropActive] = useState(false)
  const [chiefPickerOpen, setChiefPickerOpen] = useState(false)
  const availableBots = Array.from(props.botById.values())
  const handleHireChiefClick = () => {
    if (props.onHireChief) {
      props.onHireChief()
      return
    }
    openBotTemplates(undefined, { hostId: props.hostId })
  }
  const hasBranches = props.deptRoots.length > 0 || props.directUnderChiefTree.length > 0
  const { viewportRef, contentRef, panning, spaceHeld, handleViewportMouseDown } =
    usePelagoPyramidPanZoom({
      zoom: props.zoom,
      autoFit: props.autoFit,
      fitSeq: props.fitSeq,
      hasBranches,
      deptRoots: props.deptRoots,
      selectedJump: searchJump.selectedJump,
      onZoomChange: props.onZoomChange,
      onAutoFitZoom: props.onAutoFitZoom,
      onSelectBot: props.onSelectBot,
      onSelectDept: props.onSelectDept
    })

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
        <div className="w-[clamp(200px,22cqi,272px)]">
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
    onAddEmployee: props.onAddEmployee,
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

  return (
    <div
      className={cn(
        'relative @container',
        props.fillHeight ? 'min-h-[240px] flex-1' : 'min-h-[26rem] flex-1'
      )}
    >
      {isMutating ? (
        <div
          role="status"
          data-pelago-org-mutating=""
          className="pointer-events-none absolute top-3 right-3 z-20 flex items-center gap-1.5 rounded-full border border-border bg-card/95 px-2.5 py-1 text-3xs font-medium text-foreground shadow-sm backdrop-blur-sm"
        >
          <Loader2
            className="size-3 animate-spin text-primary motion-reduce:animate-none"
            aria-hidden
          />
          <span>{t('ztc.org.pyramid.updating', 'Updating organization…')}</span>
        </div>
      ) : null}
      <div
        ref={viewportRef}
        role="region"
        tabIndex={0}
        data-pelago-org-canvas=""
        data-pelago-pan-mode={panning ? 'panning' : spaceHeld ? 'space' : undefined}
        aria-label={t('ztc.org.pyramid.stageAria', 'Interactive organization chart canvas')}
        onMouseDown={handleViewportMouseDown}
        onAuxClick={(event) => {
          if (event.button === 1) {
            event.preventDefault()
          }
        }}
        className={cn(
          // Inset-0 decouples viewport clientHeight from zoomed content so Auto-Fit fills the stage without ratcheting.
          'scrollbar-sleek absolute inset-0 flex flex-col overflow-auto bg-muted/20 px-6 pt-6 pb-[calc(3.5rem+var(--pelago-floating-bar-reserve,0px))] outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          panning ? 'cursor-grabbing' : 'cursor-grab',
          spaceHeld && '[&_*]:cursor-grab',
          panning && '[&_*]:cursor-grabbing'
        )}
      >
        {/* CSS zoom scales layout scroll bounds natively in Chromium so left/bottom edges never clip. */}
        <div className="mx-auto my-auto w-max" style={{ zoom: props.zoom }}>
          <div ref={contentRef} className="flex w-max flex-col items-center pb-2">
            <PelagoOrgFounderPill
              hostId={props.hostId}
              target={props.target}
              rawTerminology={props.rawTerminology}
              onChanged={props.onChanged}
            />
            <div className={cn('h-7 w-0.5', props.focusBotId ? 'bg-primary' : PYRAMID_CONNECTOR_BG)} />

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
                if (
                  !(
                    event.relatedTarget instanceof Node &&
                    event.currentTarget.contains(event.relatedTarget)
                  )
                ) {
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
                'pelago-hero-card w-[clamp(268px,28cqi,364px)] rounded-xl border bg-card p-3.5 shadow-sm transition-all motion-reduce:transition-none',
                chiefDropActive
                  ? 'border-primary ring-2 ring-primary/45'
                  : 'border-primary/45 ring-4 ring-primary/[0.08]'
              )}
            >
              <div className="mb-2 flex items-center justify-between px-0.5 text-2xs font-semibold text-foreground/85">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-1.5 rounded-full bg-primary" aria-hidden />
                  <span>{props.terms.chiefLabel}</span>
                </span>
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
              ) : availableBots.length === 0 ? (
                <button
                  type="button"
                  data-pelago-org-empty-chief-slot=""
                  onClick={handleHireChiefClick}
                  className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border border-dashed border-primary/45 bg-primary/[0.04] px-2.5 py-2 text-center text-2xs font-medium text-foreground transition-colors hover:border-primary hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <UserPlus className="size-3.5 shrink-0 text-primary" aria-hidden />
                  <span>
                    {t('pelago.org.pyramid.hireChiefSlot', 'Hire & appoint {{label}}', {
                      label: props.terms.chiefLabel
                    })}
                  </span>
                </button>
              ) : (
                <Popover open={chiefPickerOpen} onOpenChange={setChiefPickerOpen}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      data-pelago-org-empty-chief-slot=""
                      className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border border-dashed border-border px-2.5 py-2 text-center text-2xs text-muted-foreground transition-colors hover:border-primary/60 hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <UserPlus className="size-3.5 shrink-0" aria-hidden />
                      <span>
                        {t('ztc.org.pyramid.noChief', 'Drag or click a bot to appoint {{label}}', {
                          label: props.terms.chiefLabel
                        })}
                      </span>
                    </button>
                  </PopoverTrigger>
                  <PopoverContent tone="panel" align="center" sideOffset={6} className="w-60">
                    <div className="p-1.5">
                      <p className="px-2 py-1 text-3xs font-medium text-muted-foreground">
                        {t('pelago.org.pyramid.pickChiefHeading', 'Select an employee as {{label}}', {
                          label: props.terms.chiefLabel
                        })}
                      </p>
                      <div className="scrollbar-sleek mt-1 flex max-h-48 flex-col gap-0.5 overflow-y-auto">
                        {availableBots.map((bot) => (
                          <button
                            key={bot.id}
                            type="button"
                            onClick={() => {
                              setChiefPickerOpen(false)
                              props.onAppointChief(bot.id)
                            }}
                            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-accent"
                          >
                            <Crown className="size-3 shrink-0 text-primary" aria-hidden />
                            <span className="min-w-0 flex-1 truncate">{bot.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>
              )}
            </div>

            {pyramidItems.length > 0 ? (
              <PyramidChildrenRow
                count={pyramidItems.length}
                maxPerRow={4}
                parentHighlighted={
                  props.highlightedBotIds.size > 0 || props.highlightedDeptIds.size > 0
                }
                items={pyramidItems}
              />
            ) : (
              <div className="pelago-empty-stage mt-6 flex w-[clamp(300px,48cqi,560px)] flex-col items-center gap-2 rounded-xl border border-border/80 px-8 py-6 text-center shadow-xs">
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
