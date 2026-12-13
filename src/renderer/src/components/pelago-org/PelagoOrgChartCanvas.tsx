// Top-of-page Company Pyramid Organization Chart shell: header, tidy banner, stage, inspector & dialogs.
import { useCallback, useMemo, useState } from 'react'
import { openBotTemplates } from '@/components/bots/templates/bot-templates-open'
import { useBotGroups } from '@/lib/bot-group-list'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { buildDepartmentTreeNodes } from '../../../../shared/ztc-bots/pelago-department-tree'
import type { PelagoGovernancePolicy } from '../../../../shared/ztc-bots/pelago-org-schema'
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
  ACTIVE_DELEGATION_STATUSES,
  collectOrgSubtreeIds,
  computeDetachedOwnerBots,
  computeDirectUnderChiefTree,
  computePyramidTaskStats,
  computeReportingHighlight,
  resolveDisplayChiefBot
} from './pelago-org-pyramid-metrics'
import { usePelagoOrgCanvasActions } from './use-pelago-org-canvas-actions'

type InspectorTarget = { kind: 'bot'; botId: string } | { kind: 'dept'; deptId: string } | null

export function PelagoOrgChartCanvas(props: {
  hostId: string
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  tree: readonly OrgTreeNode[]
  departments: readonly PelagoDepartmentRecord[]
  delegations: readonly PelagoDelegationRecord[]
  policy: PelagoGovernancePolicy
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
  const [inspector, setInspector] = useState<InspectorTarget>(null)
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
  const [dispatchBot, setDispatchBot] = useState<{ id: string; name: string } | null>(null)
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
    () => delegations.filter((d) => ACTIVE_DELEGATION_STATUSES.has(d.status)).length,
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
  const renderedDirectBotIds = useMemo(() => {
    const set = new Set<string>()
    collectOrgSubtreeIds(directUnderChiefTree, set)
    return set
  }, [directUnderChiefTree])

  const inspectedBot = inspector?.kind === 'bot' ? (botById.get(inspector.botId) ?? null) : null
  const inspectedDept =
    inspector?.kind === 'dept'
      ? (departments.find((d) => d.deptId === inspector.deptId) ?? null)
      : null
  const focusBotId = hoveredBotId ?? inspectedBot?.id ?? null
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
    .filter((entry): entry is Bot => entry !== undefined && !renderedDirectBotIds.has(entry.id))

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
          selectedBotId={inspectedBot?.id ?? null}
          selectedDeptId={inspectedDept?.deptId ?? null}
          focusBotId={focusBotId}
          highlightedBotIds={highlightedBotIds}
          highlightedDeptIds={highlightedDeptIds}
          collapsedDeptIds={props.collapsedDeptIds}
          taskStatsByBotId={taskStatsByBotId}
          onSelectBot={(botId) => setInspector({ kind: 'bot', botId })}
          onSelectDept={(dept) => setInspector({ kind: 'dept', deptId: dept.deptId })}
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
            selectedBotId={inspectedBot?.id ?? null}
            highlightedBotIds={highlightedBotIds}
            taskStatsByBotId={taskStatsByBotId}
            onSelectBot={(botId) => setInspector({ kind: 'bot', botId })}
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
        policy={props.policy}
        terms={terms}
        inspectedBot={inspectedBot}
        inspectedDept={inspectedDept}
        createDeptParentId={props.suppressCreateDeptDialog ? undefined : createDeptParentId}
        dispatchBot={dispatchBot}
        onCloseInspector={() => setInspector(null)}
        onOpenChannel={actions.handleOpenChannel}
        onStartCreateDept={(parentId) => setCreateDeptParentId(parentId)}
        onCreateEmployeeInDept={handleCreateEmployeeInDept}
        onCloseCreateDept={() => setCreateDeptParentId(undefined)}
        onStartDispatch={(b) => setDispatchBot(b)}
        onCloseDispatch={() => setDispatchBot(null)}
        onChanged={onChanged}
      />
    </>
  )
}
