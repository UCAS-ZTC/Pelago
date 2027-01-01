// The promise of the capsule, "you will be told when it is done": a quiet notice, and the result one click away.
import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { useOwnerWaiting, refreshOwnerWaiting } from '@/components/ztc-dashboard/pelago-owner-waiting-store'
import { useSelectedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { useTranslate } from '@/i18n/use-translate'
import { readBots } from '@/lib/bot-catalog-snapshot'
import { useLiveBotHosts } from '@/lib/bot-hosts'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { claimsMarkOfResult, claimsMarkWords } from '../../../../shared/ztc-bots/pelago-claims-mark'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { firstHandedInAt } from '../../../../shared/ztc-bots/pelago-delegation-correction'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import { requestPelagoOrgRailNavigation } from './pelago-org-rail-navigation'
import { showHeldTaskResultNotices, syncTaskResultNotices } from './pelago-task-result-notices'
import { usePelagoDelegationActions } from './use-pelago-delegation-actions'

const LazyResultDialog = lazyWithRetry(
  () =>
    import('./PelagoDelegationResultDialog').then((module) => ({
      default: module.PelagoDelegationResultDialog
    })),
  { reloadKey: 'pelago-task-result-dialog' }
)

const NOTICE_SHOWS_MS = 30_000

function nameOf(hostId: ExecutionHostId, botId: string): string {
  return readBots().find((bot) => bot.hostId === hostId && bot.id === botId)?.name ?? botId
}

function OpenedResult({
  hostId,
  target,
  task,
  onClose
}: {
  hostId: ExecutionHostId
  target: PelagoOrgRpcTarget
  task: PelagoDelegationRecord
  onClose: () => void
}): React.JSX.Element {
  const actions = usePelagoDelegationActions(target, () => refreshOwnerWaiting(hostId))
  return (
    <Suspense fallback={null}>
      <LazyResultDialog
        item={actions.newestOf(task)}
        assigneeName={nameOf(hostId, task.assigneeBotId)}
        target={target}
        busy={actions.busyIds.has(task.delegationId)}
        onAction={(action, feedback) => actions.act(actions.newestOf(task), action, feedback)}
        onCodeAccepted={() => void refreshOwnerWaiting(hostId)}
        onOpenOrganization={() => {
          onClose()
          requestPelagoOrgRailNavigation({
            tab: 'approvals',
            focus: 'delegations',
            delegationId: task.delegationId
          })
          useAppStore.getState().openZtcDashboardPage('org')
        }}
        onClose={onClose}
      />
    </Suspense>
  )
}

export function PelagoTaskResultNotice(): React.JSX.Element | null {
  const t = useTranslate()
  const selectedHostId = useSelectedPelagoHostId()
  const liveHosts = useLiveBotHosts()
  const host = liveHosts.find((entry) => entry.hostId === selectedHostId)
  const { value } = useOwnerWaiting(selectedHostId, host?.target, host !== undefined)
  const [opened, setOpened] = useState<PelagoDelegationRecord | null>(null)
  const results = value?.waiting?.results
  const newestResults = useRef(results)
  useEffect(() => {
    newestResults.current = results
  }, [results])
  const given = useMemo(
    () =>
      results
        ?.filter((task) => task.issuerBotId === null)
        .map((task) => ({
          delegationId: task.delegationId,
          sessionId: task.assigneeSessionId,
          // A correction is no second notice.
          handedInAt: firstHandedInAt(task),
          task
        })),
    [results]
  )

  useEffect(() => {
    if (!given) {
      return
    }
    syncTaskResultNotices(selectedHostId, given, ({ task }) => {
      const mark = claimsMarkOfResult(task.resultJson)
      toast(
        t('pelago.taskDone.title', '{{name}} finished: {{title}}', {
          name: nameOf(selectedHostId, task.assigneeBotId),
          title: task.title
        }),
        {
          id: `pelago-task-done:${task.delegationId}`,
          ...(mark ? { description: claimsMarkWords(t, mark).join(' \u00b7 ') } : {}),
          duration: NOTICE_SHOWS_MS,
          closeButton: true,
          action: {
            label: t('pelago.taskDone.open', 'See result'),
            // The notice may stand there while the employee corrects the report.
            onClick: () =>
              setOpened(
                newestResults.current?.find((entry) => entry.delegationId === task.delegationId) ??
                  task
              )
          }
        }
      )
    })
  }, [given, selectedHostId, t])

  useEffect(() => {
    window.addEventListener('focus', showHeldTaskResultNotices)
    return () => window.removeEventListener('focus', showHeldTaskResultNotices)
  }, [])

  return opened && host ? (
    <OpenedResult
      key={opened.delegationId}
      hostId={selectedHostId}
      target={host.target}
      task={opened}
      onClose={() => setOpened(null)}
    />
  ) : null
}
