// Top-of-page Company Pyramid Organization Chart shell: header, tidy banner, stage, inspector & dialogs.
import { useEffect, useMemo, useRef, useState } from 'react'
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
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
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

export function PelagoOrgChartCanvas({
  hostId,
  target,
  bots,
  tree,
  departments,
  delegations,
  policy,
  terms,
  viewMode,
  onViewModeChange,
  onChanged
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  tree: readonly OrgTreeNode[]
  departments: readonly PelagoDepartmentRecord[]
  delegations: readonly PelagoDelegationRecord[]
  policy: PelagoGovernancePolicy
  terms: ResolvedPelagoOrgTerminology
  viewMode: 'pyramid' | 'list'
  onViewModeChange: (mode: 'pyramid' | 'list') => void
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const allGroups = useBotGroups()
  const hostIdRef = useRef(hostId)
  useEffect(() => {
    hostIdRef.current = hostId
  }, [hostId])

  const [zoom, setZoom] = useState(1)
  const [collapsedDeptIds, setCollapsedDeptIds] = useState<Set<string>>(() => new Set())
  const [hoveredBotId, setHoveredBotId] = useState<string | null>(null)
  const [inspector, setInspector] = useState<InspectorTarget>(null)
  const [createDeptParentId, setCreateDeptParentId] = useState<string | null | undefined>(undefined)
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
    () => computeDirectUnderChiefTree(chiefBot, bots, departments, tree),
    [bots, chiefBot, departments, tree]
  )
  const renderedDirectBotIds = useMemo(() => {
    const set = new Set<string>()
    collectOrgSubtreeIds(directUnderChiefTree, set)
    return set
  }, [directUnderChiefTree])

  const focusBotId = hoveredBotId ?? (inspector?.kind === 'bot' ? inspector.botId : null)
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

  const inspectedBot = inspector?.kind === 'bot' ? (botById.get(inspector.botId) ?? null) : null
  const inspectedDept =
    inspector?.kind === 'dept'
      ? (departments.find((d) => d.deptId === inspector.deptId) ?? null)
      : null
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
          viewMode={viewMode}
          zoom={zoom}
          hasCollapsed={collapsedDeptIds.size > 0}
          onViewModeChange={onViewModeChange}
          onZoomChange={setZoom}
          onToggleCollapseAll={() =>
            setCollapsedDeptIds((prev) =>
              prev.size > 0 ? new Set() : new Set(departments.map((d) => d.deptId))
            )
          }
          onCreateDept={() => {
            if (inspector && !inspectedBot && !inspectedDept) {
              setInspector(null)
            }
            setCreateDeptParentId(null)
          }}
        />

        {chiefBot && detachedOwnerBots.length > 0 && !tidyDismissed ? (
          <PelagoOrgTidyBanner
            detachedCount={detachedOwnerBots.length}
            chiefName={chiefBot.name}
            terms={terms}
            busy={tidying}
            onAttachAll={() => void handleAttachAllToChief()}
            onCreateDept={() => setCreateDeptParentId(null)}
            onDismiss={() => setTidyDismissed(true)}
          />
        ) : null}

        <PelagoOrgPyramidStage
          zoom={zoom}
          onZoomChange={setZoom}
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
          collapsedDeptIds={collapsedDeptIds}
          taskStatsByBotId={taskStatsByBotId}
          onSelectBot={(botId) => setInspector({ kind: 'bot', botId })}
          onSelectDept={(dept) => setInspector({ kind: 'dept', deptId: dept.deptId })}
          onHoverBot={setHoveredBotId}
          onToggleCollapse={(deptId) =>
            setCollapsedDeptIds((prev) => {
              const next = new Set(prev)
              if (next.has(deptId)) {
                next.delete(deptId)
              } else {
                next.add(deptId)
              }
              return next
            })
          }
          onOpenChannel={handleOpenChannel}
          onAddSubDept={(parentId) => setCreateDeptParentId(parentId)}
          onAppointChief={(botId) =>
            runToast(
              (async () => {
                await clearSourceHeadAssignments(botId, null)
                await assignPelagoBotOrg(
                  {
                    botId,
                    role: 'chief',
                    departmentId: null,
                    managerBotId: null,
                    demoteExistingChief: true
                  },
                  target
                )
              })(),
              t('ztc.org.edit.saved', 'Organization profile updated.')
            )
          }
          onDropBotToChief={(botId) => {
            if (!chiefBot) {
              return
            }
            runToast(
              (async () => {
                await clearSourceHeadAssignments(botId, null)
                await assignPelagoBotOrg(
                  { botId, departmentId: null, managerBotId: chiefBot.id },
                  target
                )
              })(),
              t('ztc.org.pyramid.movedUnderChief', 'Assigned directly under {{chief}}.', {
                chief: chiefBot.name
              })
            )
          }}
          onDropBotToDept={handleDropBotToDept}
          onDropDeptToDept={handleDropDeptToDept}
          onDropUnassign={(botId) =>
            runToast(
              (async () => {
                await clearSourceHeadAssignments(botId, null)
                await assignPelagoDepartmentMembers(
                  { deptId: null, botIds: [botId], followDepartmentLine: false },
                  target
                )
              })(),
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
        policy={policy}
        terms={terms}
        inspectedBot={inspectedBot}
        inspectedDept={inspectedDept}
        createDeptParentId={createDeptParentId}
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
