// Top-of-page Company Pyramid Organization Chart shell: header, tidy banner, stage, inspector & dialogs.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { openBotGroup } from '@/lib/bot-group-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { buildDepartmentTreeNodes } from '../../../../shared/ztc-bots/pelago-department-tree'
import type { PelagoGovernancePolicy } from '../../../../shared/ztc-bots/pelago-org-schema'
import type {
  PelagoOrgTerminology,
  ResolvedPelagoOrgTerminology
} from '../../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg, type OrgTreeNode } from '../../../../shared/ztc-bots/pelago-org-tree'
import { PelagoOrgChartHeader, PelagoOrgTidyBanner } from './PelagoOrgChartChrome'
import { PelagoOrgInspectorOverlays } from './PelagoOrgInspectorOverlays'
import { PelagoOrgPyramidStage } from './PelagoOrgPyramidStage'
import {
  assignPelagoBotOrg,
  assignPelagoDepartmentMembers,
  upsertPelagoDepartment,
  type PelagoOrgRpcTarget
} from './pelago-org-client'
import {
  ACTIVE_DELEGATION_STATUSES,
  collectOrgSubtreeIds,
  computeDetachedOwnerBots,
  computeDirectUnderChiefTree,
  computePyramidTaskStats,
  computeReportingHighlight,
  resolveDisplayChiefBot
} from './pelago-org-pyramid-metrics'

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
  const t = useTranslate()
  const allGroups = useBotGroups()
  const hostIdRef = useRef(hostId)
  useEffect(() => {
    hostIdRef.current = hostId
  }, [hostId])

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
  const [dispatchBot, setDispatchBot] = useState<{ id: string; name: string } | null>(null)
  const [tidying, setTidying] = useState(false)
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

  const runToast = (promise: Promise<unknown>, successMsg?: string) => {
    const startedHost = hostId
    void promise
      .then(async () => {
        if (hostIdRef.current !== startedHost) {
          return
        }
        if (successMsg) {
          toast.success(successMsg)
        }
        await onChanged()
      })
      .catch((err: unknown) => {
        if (hostIdRef.current !== startedHost) {
          return
        }
        toast.error(
          err instanceof Error ? err.message : t('ztc.org.assignFailed', 'Failed to update org.')
        )
      })
  }

  // Clear stale headBotId when dragging a non-chief department head out of their source department.
  const clearSourceHeadAssignments = async (botId: string, keepDeptId: string | null) => {
    const bot = botById.get(botId)
    if (bot && normalizeBotOrg(bot).role === 'chief') {
      return
    }
    const ledDepts = departments.filter(
      (entry) => entry.headBotId === botId && entry.deptId !== keepDeptId
    )
    for (const src of ledDepts) {
      await upsertPelagoDepartment({ deptId: src.deptId, name: src.name, headBotId: null }, target)
    }
  }

  const handleOpenChannel = (groupId: string) => {
    const group = hostGroups.find((entry) => entry.id === groupId)
    if (!group) {
      toast.error(t('ztc.team.sidebar.openGroupFailed', 'Could not open group chat right now.'))
      return
    }
    void openBotGroup(group).catch((err: unknown) =>
      toast.error(
        err instanceof Error
          ? err.message
          : t('ztc.team.sidebar.openGroupFailed', 'Could not open group chat right now.')
      )
    )
  }

  const handleDropBotToDept = (botId: string, deptId: string, asHead: boolean) => {
    const dept = departments.find((entry) => entry.deptId === deptId)
    if (!dept) {
      return
    }
    runToast(
      (async () => {
        if (asHead) {
          await clearSourceHeadAssignments(botId, deptId)
          await upsertPelagoDepartment(
            { deptId, name: dept.name, headBotId: botId, promoteHeadToLead: true },
            target
          )
        } else {
          await clearSourceHeadAssignments(botId, deptId)
          await assignPelagoDepartmentMembers(
            { deptId, botIds: [botId], followDepartmentLine: true },
            target
          )
        }
      })(),
      asHead
        ? t('ztc.org.pyramid.appointedHead', 'Appointed {{lead}} for {{dept}}.', {
            lead: terms.leadLabel,
            dept: dept.name
          })
        : t('ztc.org.pyramid.movedToDept', 'Moved {{member}} into {{dept}}.', {
            member: terms.memberLabel,
            dept: dept.name
          })
    )
  }

  const handleDropDeptToDept = (childDeptId: string, parentDeptId: string | null) => {
    const child = departments.find((entry) => entry.deptId === childDeptId)
    if (child && child.parentDeptId !== parentDeptId) {
      runToast(
        upsertPelagoDepartment({ deptId: child.deptId, name: child.name, parentDeptId }, target),
        t('ztc.org.dept.saved', 'Department updated.')
      )
    }
  }

  const handleAttachAllToChief = async () => {
    if (!chiefBot || detachedOwnerBots.length === 0) {
      return
    }
    const startedHost = hostId
    setTidying(true)
    let updated = 0
    await runWithFinally(
      async () => {
        try {
          for (const bot of detachedOwnerBots) {
            if (hostIdRef.current !== startedHost) {
              return
            }
            await assignPelagoBotOrg({ botId: bot.id, managerBotId: chiefBot.id }, target)
            updated += 1
          }
          if (hostIdRef.current === startedHost) {
            toast.success(
              t('ztc.org.pyramid.attachedToChief', 'Assigned {{count}} bot(s) under {{chief}}.', {
                count: updated,
                chief: chiefBot.name
              })
            )
            await onChanged()
          }
        } catch (err) {
          if (hostIdRef.current === startedHost) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('ztc.org.assignFailed', 'Failed to update org.')
            )
            if (updated > 0) {
              await onChanged()
            }
          }
        }
      },
      () => {
        if (hostIdRef.current === startedHost) {
          setTidying(false)
        }
      }
    )
  }

  const poolBots = deptTree.unassignedBotIds
    .map((id) => botById.get(id))
    .filter((entry): entry is Bot => entry !== undefined && !renderedDirectBotIds.has(entry.id))

  return (
    <>
      <section className="flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs">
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
            busy={tidying}
            onAttachAll={() => void handleAttachAllToChief()}
            onCreateDept={openRootCreateDept}
            onDismiss={() => setTidyDismissed(true)}
          />
        ) : null}

        <PelagoOrgPyramidStage
          hostId={hostId}
          target={target}
          rawTerminology={props.rawTerminology}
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
          poolBots={poolBots}
          hasDepartments={departments.length > 0}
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
          onOpenChannel={handleOpenChannel}
          onAddSubDept={(parentId) => setCreateDeptParentId(parentId)}
          onAppointChief={(botId) =>
            runToast(
              clearSourceHeadAssignments(botId, null).then(() =>
                assignPelagoBotOrg(
                  {
                    botId,
                    role: 'chief',
                    departmentId: null,
                    managerBotId: null,
                    demoteExistingChief: true
                  },
                  target
                )
              ),
              t('ztc.org.edit.saved', 'Organization profile updated.')
            )
          }
          onDropBotToChief={(botId) => {
            if (!chiefBot) {
              return
            }
            runToast(
              clearSourceHeadAssignments(botId, null).then(() =>
                assignPelagoBotOrg({ botId, departmentId: null, managerBotId: chiefBot.id }, target)
              ),
              t('ztc.org.pyramid.movedUnderChief', 'Assigned directly under {{chief}}.', {
                chief: chiefBot.name
              })
            )
          }}
          onDropBotToDept={handleDropBotToDept}
          onDropDeptToDept={handleDropDeptToDept}
          onDropUnassign={(botId) =>
            runToast(
              clearSourceHeadAssignments(botId, null).then(() =>
                assignPelagoDepartmentMembers(
                  { deptId: null, botIds: [botId], followDepartmentLine: false },
                  target
                )
              ),
              t('ztc.org.pyramid.unassignedDone', 'Removed from {{unit}}.', {
                unit: terms.departmentLabel
              })
            )
          }
        />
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
        onOpenChannel={handleOpenChannel}
        onStartCreateDept={(parentId) => setCreateDeptParentId(parentId)}
        onCloseCreateDept={() => setCreateDeptParentId(undefined)}
        onStartDispatch={(b) => setDispatchBot(b)}
        onCloseDispatch={() => setDispatchBot(null)}
        onChanged={onChanged}
      />
    </>
  )
}
