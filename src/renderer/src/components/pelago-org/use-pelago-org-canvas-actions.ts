// Mutation and drag-drop action handlers for the Company Pyramid Organization Chart canvas.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { openBotGroup } from '@/lib/bot-group-catalog'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import {
  assignPelagoBotOrg,
  assignPelagoDepartmentMembers,
  upsertPelagoDepartment,
  type PelagoOrgRpcTarget
} from './pelago-org-client'
import { setPelagoOrgCanvasMutating } from './pelago-org-panel-state'

export function usePelagoOrgCanvasActions({
  hostId,
  target,
  botById,
  chiefBot,
  departments,
  detachedOwnerBots,
  hostGroups,
  terms,
  onChanged
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  botById: ReadonlyMap<string, Bot>
  chiefBot: Bot | null
  departments: readonly PelagoDepartmentRecord[]
  detachedOwnerBots: readonly Bot[]
  hostGroups: readonly BotGroup[]
  terms: ResolvedPelagoOrgTerminology
  onChanged: () => Promise<void>
}) {
  const t = useTranslate()
  const mountedRef = useRef(true)
  const hostIdRef = useRef(hostId)
  const mutationBusyRef = useRef(false)
  const tidyingRef = useRef(false)
  useLayoutEffect(() => {
    hostIdRef.current = hostId
  }, [hostId])
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const [tidyingHostId, setTidyingHostId] = useState<string | null>(null)
  const [mutatingHostId, setMutatingHostId] = useState<string | null>(null)
  const tidying = tidyingHostId === hostId
  const isMutating = mutatingHostId === hostId || tidying

  const isActiveHost = (startedHost: string) =>
    mountedRef.current && hostIdRef.current === startedHost

  const errMsg = (err: unknown) =>
    err instanceof Error ? err.message : t('ztc.org.assignFailed', 'Failed to update org.')

  const runOrgMutation = (task: (startedHost: string) => Promise<boolean>, successMsg?: string) => {
    if (mutationBusyRef.current || tidyingRef.current) { return }
    const startedHost = hostId
    mutationBusyRef.current = true
    setMutatingHostId(startedHost)
    setPelagoOrgCanvasMutating(startedHost, true)
    void runWithFinally(
      async () => {
        let completed = false
        try {
          completed = await task(startedHost)
        } catch (err: unknown) {
          if (isActiveHost(startedHost)) {
            await onChanged().catch(() => undefined)
            toast.error(errMsg(err))
          }
          return
        }
        if (completed && isActiveHost(startedHost)) {
          await onChanged().catch(() => undefined)
          if (successMsg && isActiveHost(startedHost)) { toast.success(successMsg) }
        }
      },
      () => {
        mutationBusyRef.current = false
        setPelagoOrgCanvasMutating(startedHost, false)
        if (mountedRef.current) { setMutatingHostId((cur) => (cur === startedHost ? null : cur)) }
      }
    )
  }

  // Clear stale headBotId when dragging a non-chief department head out of their source department.
  const clearSourceHeadAssignments = async (
    botId: string,
    keepDeptId: string | null,
    startedHost: string
  ): Promise<boolean> => {
    const bot = botById.get(botId)
    if (bot && normalizeBotOrg(bot).role === 'chief') {
      return isActiveHost(startedHost)
    }
    const ledDepts = departments.filter(
      (entry) => entry.headBotId === botId && entry.deptId !== keepDeptId
    )
    for (const src of ledDepts) {
      if (!isActiveHost(startedHost)) {
        return false
      }
      await upsertPelagoDepartment({ deptId: src.deptId, name: src.name, headBotId: null }, target)
    }
    return isActiveHost(startedHost)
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
    runOrgMutation(
      async (startedHost) => {
        if (!(await clearSourceHeadAssignments(botId, deptId, startedHost))) {
          return false
        }
        await (asHead
          ? upsertPelagoDepartment(
              { deptId, name: dept.name, headBotId: botId, promoteHeadToLead: true },
              target
            )
          : assignPelagoDepartmentMembers(
              { deptId, botIds: [botId], followDepartmentLine: true },
              target
            ))
        return true
      },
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
      runOrgMutation(
        async () => {
          await upsertPelagoDepartment(
            { deptId: child.deptId, name: child.name, parentDeptId },
            target
          )
          return true
        },
        t('ztc.org.dept.saved', 'Department updated.')
      )
    }
  }

  const handleAttachAllToChief = async () => {
    if (
      !chiefBot ||
      detachedOwnerBots.length === 0 ||
      tidyingRef.current ||
      mutationBusyRef.current
    ) {
      return
    }
    const startedHost = hostId
    tidyingRef.current = true
    setTidyingHostId(startedHost)
    setPelagoOrgCanvasMutating(startedHost, true)
    let updated = 0
    await runWithFinally(
      async () => {
        try {
          for (const bot of detachedOwnerBots) {
            if (!isActiveHost(startedHost)) {
              return
            }
            await assignPelagoBotOrg({ botId: bot.id, managerBotId: chiefBot.id }, target)
            updated += 1
          }
          if (isActiveHost(startedHost)) {
            await onChanged().catch(() => undefined)
            if (isActiveHost(startedHost)) {
              toast.success(
                t('ztc.org.pyramid.attachedToChief', 'Assigned {{count}} bot(s) under {{chief}}.', {
                  count: updated,
                  chief: chiefBot.name
                })
              )
            }
          }
        } catch (err) {
          if (isActiveHost(startedHost)) {
            if (updated > 0) { await onChanged().catch(() => undefined) }
            toast.error(errMsg(err))
          }
        }
      },
      () => {
        tidyingRef.current = false
        setPelagoOrgCanvasMutating(startedHost, false)
        if (mountedRef.current) {
          setTidyingHostId((cur) => (cur === startedHost ? null : cur))
        }
      }
    )
  }

  const runDetachedBotMutation = (
    botId: string,
    mutate: () => Promise<unknown>,
    toastMsg: string
  ) =>
    runOrgMutation(async (startedHost) => {
      if (!(await clearSourceHeadAssignments(botId, null, startedHost))) {
        return false
      }
      await mutate()
      return true
    }, toastMsg)

  const handleAppointChief = (botId: string) =>
    runDetachedBotMutation(
      botId,
      () =>
        assignPelagoBotOrg(
          {
            botId,
            role: 'chief',
            departmentId: null,
            managerBotId: null,
            demoteExistingChief: true
          },
          target
        ),
      t('ztc.org.edit.saved', 'Organization profile updated.')
    )

  const handleDropBotToChief = (botId: string) => {
    if (chiefBot) {
      runDetachedBotMutation(
        botId,
        () => assignPelagoBotOrg({ botId, departmentId: null, managerBotId: chiefBot.id }, target),
        t('ztc.org.pyramid.movedUnderChief', 'Assigned directly under {{chief}}.', {
          chief: chiefBot.name
        })
      )
    }
  }

  const handleDropUnassign = (botId: string) => {
    const bot = botById.get(botId)
    const org = bot ? normalizeBotOrg(bot) : null
    const detached = Boolean(org && !org.departmentId && !org.managerBotId)
    if (detached && !departments.some((d) => d.headBotId === botId)) {
      return
    }
    return runDetachedBotMutation(
      botId,
      () =>
        org && !org.departmentId && org.managerBotId
          ? assignPelagoBotOrg({ botId, departmentId: null, managerBotId: null }, target)
          : assignPelagoDepartmentMembers(
              { deptId: null, botIds: [botId], followDepartmentLine: false },
              target
            ),
      t('ztc.org.pyramid.unassignedDone', 'Removed from {{unit}}.', {
        unit: terms.departmentLabel
      })
    )
  }

  return {
    tidying,
    isMutating,
    handleOpenChannel,
    handleDropBotToDept,
    handleDropDeptToDept,
    handleAttachAllToChief,
    handleAppointChief,
    handleDropBotToChief,
    handleDropUnassign
  }
}
