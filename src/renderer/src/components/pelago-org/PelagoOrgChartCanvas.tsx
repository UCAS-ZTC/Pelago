// Top-of-page Company Pyramid Organization Chart shell: header, tidy banner, stage, inspector & dialogs.
import { useCallback, useMemo, useState } from 'react'
import { openBotTemplates } from '@/components/bots/templates/bot-templates-open'
import { useBotGroups } from '@/lib/bot-group-list'
import { openBotSettings } from '@/components/bots/bot-settings-open'
import {
  requestPelagoBotSettingsSheetClose,
  usePelagoBotSettingsSheetRequest
} from '@/pelago-shell/pelago-context-drawer-events'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { countDelegationsInProgress } from '../../../../shared/ztc-bots/pelago-delegation-in-progress'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { buildDepartmentTreeNodes } from '../../../../shared/ztc-bots/pelago-department-tree'
import type {
  PelagoOrgTerminology,
  ResolvedPelagoOrgTerminology
} from '../../../../shared/ztc-bots/pelago-org-terminology'
import type { OrgTreeNode } from '../../../../shared/ztc-bots/pelago-org-tree'
import {
  PelagoOrgChartHeader,
  PelagoOrgTidyBanner,
  PelagoOrgUnassignedPool
} from './PelagoOrgChartChrome'
import { PelagoOrgInspectorOverlays } from './PelagoOrgInspectorOverlays'
import { PelagoOrgPyramidStage } from './PelagoOrgPyramidStage'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import {
  computeDetachedOwnerBots,
  computeDirectUnderChiefTree,
  computePyramidTaskStats,
  computeReportingHighlight,
  resolveDisplayChiefBot
} from './pelago-org-pyramid-metrics'
import { usePelagoOrgCanvasActions } from './use-pelago-org-canvas-actions'

export function PelagoOrgChartCanvas(props: {
  hostId: string
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  tree: readonly OrgTreeNode[]
  departments: readonly PelagoDepartmentRecord[]
  delegations: readonly PelagoDelegationRecord[]
  terms: ResolvedPelagoOrgTerminology
  rawTerminology?: PelagoOrgTerminology | null
  viewMode: 'pyramid' | 'list'
  fillHeight?: boolean
  hideHeader?: boolean
  statusMeta?: string
  suppressCreateDeptDialog?: boolean
  createDeptParentId?: string | null
  onCreateDeptParentIdChange?: (parentId: string | null | undefined) => void
  zoom: number
  autoFit: boolean
  collapsedDeptIds: Set<string>
  onZoomChange: (next: number | ((z: number) => number)) => void
  onAutoFitChange: (next: boolean) => void
  onCollapsedDeptIdsChange: (updater: (prev: Set<string>) => Set<string>) => void
  onViewModeChange: (mode: 'pyramid' | 'list') => void
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const { hostId, target, bots, departments, delegations, terms, onChanged } = props
  const { onAutoFitChange, onZoomChange } = props
  const allGroups = useBotGroups()

  const [fitSeq, setFitSeq] = useState(0)
  const handleManualZoom = useCallback(
    (next: number | ((z: number) => number)) => {
      onAutoFitChange(false)
      onZoomChange(next)
    },
    [onAutoFitChange, onZoomChange]
  )
  const handleEnableAutoFit = useCallback(() => {
    onAutoFitChange(true)
    setFitSeq((n) => n + 1)
  }, [onAutoFitChange])
  const [hoveredBotId, setHoveredBotId] = useState<string | null>(null)
  const [inspectedDeptId, setInspectedDeptId] = useState<string | null>(null)
  const shownSettings = usePelagoBotSettingsSheetRequest()
  const [internalCreateDeptParentId, setInternalCreateDeptParentId] = useState<string | null>()
  const createDeptParentId = props.onCreateDeptParentIdChange
    ? props.createDeptParentId
    : internalCreateDeptParentId
  const setCreateDeptParentId = props.onCreateDeptParentIdChange ?? setInternalCreateDeptParentId
  const openRootCreateDept = () => setCreateDeptParentId(null)
  const handleCreateEmployeeInDept = useCallback(
    (dept: PelagoDepartmentRecord) =>
      openBotTemplates(undefined, {
        departmentId: dept.deptId,
        departmentName: dept.name,
        hostId
      }),
    [hostId]
  )
  const [tidyDismissed, setTidyDismissed] = useState(false)

  const botById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot])), [bots])
  const chiefBot = useMemo(() => resolveDisplayChiefBot(bots), [bots])
  const deptTree = useMemo(() => buildDepartmentTreeNodes(departments, bots), [departments, bots])
  const hostGroups = useMemo(
    () => allGroups.filter((g) => g.hostId === hostId),
    [allGroups, hostId]
  )
  const taskStatsByBotId = useMemo(() => computePyramidTaskStats(delegations), [delegations])
  const activeDelegationCount = useMemo(
    () => countDelegationsInProgress(delegations),
    [delegations]
  )
  const detachedOwnerBots = useMemo(
    () => computeDetachedOwnerBots(bots, departments),
    [bots, departments]
  )
  const directUnderChiefTree = useMemo(
    () => computeDirectUnderChiefTree(chiefBot, bots, departments, props.tree),
    [bots, chiefBot, departments, props.tree]
  )

  // The employee whose settings are open, whatever opened them.
  const selectedBotId =
    shownSettings?.bot.hostId === hostId && botById.has(shownSettings.bot.id)
      ? shownSettings.bot.id
      : null
  const selectBot = (botId: string): void => {
    if (botId !== selectedBotId) {
      openBotSettings(botId)
    }
  }
  const selectDept = (dept: PelagoDepartmentRecord): void => {
    void requestPelagoBotSettingsSheetClose().then((closed) => {
      if (closed) {
        setInspectedDeptId(dept.deptId)
      }
    })
  }
  const inspectedDept = departments.find((d) => d.deptId === inspectedDeptId) ?? null
  const focusBotId = hoveredBotId ?? selectedBotId
  const { highlightedBotIds, highlightedDeptIds } = useMemo(
    () => computeReportingHighlight(focusBotId, botById, bots, departments),
    [botById, bots, departments, focusBotId]
  )

  const actions = usePelagoOrgCanvasActions({
    hostId,
    target,
    botById,
    chiefBot,
    departments,
    detachedOwnerBots,
    hostGroups,
    terms,
    onChanged
  })

  const poolBots = deptTree.unassignedBotIds
    .map((id) => botById.get(id))
    .filter((entry): entry is Bot => entry !== undefined)

  return (
    <>
      <section
        data-pelago-org-card=""
        className={cn(
          'flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs',
          props.fillHeight && 'min-h-0 flex-1'
        )}
      >
        <PelagoOrgChartHeader
          terms={terms}
          deptCount={departments.length}
          botCount={bots.length}
          activeDelegationCount={activeDelegationCount}
          viewMode={props.viewMode}
          hasCollapsed={props.collapsedDeptIds.size > 0}
          compact={props.hideHeader}
          statusMeta={props.statusMeta}
          onViewModeChange={props.onViewModeChange}
          onToggleCollapseAll={() =>
            props.onCollapsedDeptIdsChange((prev) =>
              prev.size > 0 ? new Set() : new Set(departments.map((d) => d.deptId))
            )
          }
          onCreateDept={openRootCreateDept}
        />

        {chiefBot && detachedOwnerBots.length > 0 && !tidyDismissed ? (
          <PelagoOrgTidyBanner
            detachedCount={detachedOwnerBots.length}
            chiefName={chiefBot.name}
            terms={terms}
            busy={actions.tidying}
            onAttachAll={() => void actions.handleAttachAllToChief()}
            onCreateDept={openRootCreateDept}
            onDismiss={() => setTidyDismissed(true)}
          />
        ) : null}

        <PelagoOrgPyramidStage
          hostId={hostId}
          target={target}
          rawTerminology={props.rawTerminology}
          fillHeight={props.fillHeight}
          onChanged={onChanged}
          zoom={props.zoom}
          autoFit={props.autoFit}
          fitSeq={fitSeq}
          onZoomChange={handleManualZoom}
          onAutoFitZoom={onZoomChange}
          onEnableAutoFit={handleEnableAutoFit}
          terms={terms}
          chiefBot={chiefBot}
          deptRoots={deptTree.roots}
          directUnderChiefTree={directUnderChiefTree}
          botById={botById}
          selectedBotId={selectedBotId}
          selectedDeptId={inspectedDept?.deptId ?? null}
          focusBotId={focusBotId}
          highlightedBotIds={highlightedBotIds}
          highlightedDeptIds={highlightedDeptIds}
          collapsedDeptIds={props.collapsedDeptIds}
          taskStatsByBotId={taskStatsByBotId}
          onSelectBot={selectBot}
          onSelectDept={selectDept}
          onHoverBot={setHoveredBotId}
          onToggleCollapse={(deptId) =>
            props.onCollapsedDeptIdsChange((prev) => {
              const next = new Set(prev)
              return next.delete(deptId) ? next : next.add(deptId)
            })
          }
          onOpenChannel={actions.handleOpenChannel}
          onAddSubDept={(parentId) => setCreateDeptParentId(parentId)}
          onAddEmployee={handleCreateEmployeeInDept}
          onAppointChief={actions.handleAppointChief}
          onDropBotToChief={actions.handleDropBotToChief}
          onDropBotToDept={actions.handleDropBotToDept}
          onDropDeptToDept={actions.handleDropDeptToDept}
        />

        {poolBots.length > 0 || departments.length > 0 ? (
          <PelagoOrgUnassignedPool
            bots={poolBots}
            terms={terms}
            selectedBotId={selectedBotId}
            highlightedBotIds={highlightedBotIds}
            taskStatsByBotId={taskStatsByBotId}
            onSelectBot={selectBot}
            onHoverBot={setHoveredBotId}
            onDropUnassign={actions.handleDropUnassign}
          />
        ) : null}
      </section>

      <PelagoOrgInspectorOverlays
        hostId={hostId}
        target={target}
        bots={bots}
        departments={departments}
        terms={terms}
        inspectedDept={inspectedDept}
        createDeptParentId={props.suppressCreateDeptDialog ? undefined : createDeptParentId}
        onCloseInspector={() => setInspectedDeptId(null)}
        onOpenChannel={actions.handleOpenChannel}
        onStartCreateDept={(parentId) => setCreateDeptParentId(parentId)}
        onCreateEmployeeInDept={handleCreateEmployeeInDept}
        onCloseCreateDept={() => setCreateDeptParentId(undefined)}
        onChanged={onChanged}
      />
    </>
  )
}
