// What is known of the online services. Opening the page reads what is stored: GitHub and GitLab are only asked on the
// owner's click, since that starts their programs, and a key is only tried on a click, since that opens the keychain.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePreflightCardStatuses } from '@/components/integrations/source-control/source-control-preflight-card-status'
import { taskProviderErrorMessage } from '@/lib/work-items/task-provider-error-copy'
import { recomputeOn } from '@/lib/recompute-on'
import {
  getProviderRuntimeContextKey,
  useProviderRuntimeSessionGeneration
} from '@/runtime/hosts/observations/provider-runtime-context'
import { defaultScopeHost } from '@/runtime/hosts/selection/default-creation-host'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStore } from '@/store'
import { onlineServices, type OnlineService } from './online-service-rows'

export type OnlineServices = {
  services: readonly OnlineService[]
  /** GitHub, GitLab, Bitbucket, Azure DevOps and Gitea were not asked since the start of the app. */
  isCodeUnasked: boolean
  isChecking: boolean
  /** Asks the code services again. */
  checkCode: () => void
  /** Tries the key of one account; the others are asked again. */
  test: (service: OnlineService) => Promise<void>
}

const keyOf = ({ provider, accountId }: OnlineService): string => `${provider}:${accountId ?? ''}`

export function useOnlineServices(hostId: string): OnlineServices {
  const settings = useAppStore((s) => s.settings)
  const linearStatus = useAppStore((s) => s.linearStatus)
  const linearChecked = useAppStore((s) => s.linearStatusChecked)
  const linearKey = useAppStore((s) => s.linearStatusContextKey)
  const jiraStatus = useAppStore((s) => s.jiraStatus)
  const jiraChecked = useAppStore((s) => s.jiraStatusChecked)
  const jiraKey = useAppStore((s) => s.jiraStatusContextKey)
  const checkLinear = useAppStore((s) => s.checkLinearConnection)
  const checkJira = useAppStore((s) => s.checkJiraConnection)
  const testLinear = useAppStore((s) => s.testLinearConnection)
  const testJira = useAppStore((s) => s.testJiraConnection)
  const isCodeChecked = useAppStore((s) => s.preflightStatusChecked)
  const isCodeLoading = useAppStore((s) => s.preflightStatusLoading)
  const code = usePreflightCardStatuses('gh')
  const [tested, setTested] = useState<ReadonlyMap<string, { ok: boolean; detail: string | null }>>(new Map())

  const generation = useProviderRuntimeSessionGeneration()
  const contextKey = recomputeOn([generation], () => getProviderRuntimeContextKey(settings))
  const isLinearKnown = linearChecked && linearKey === contextKey
  const isJiraKnown = jiraChecked && jiraKey === contextKey
  useEffect(() => {
    if (!isLinearKnown) {
      void checkLinear()
    }
    if (!isJiraKnown) {
      void checkJira()
    }
  }, [checkJira, checkLinear, isJiraKnown, isLinearKnown])

  // They live on the default computer, which need not be the one in view.
  const isTaskHost = getRuntimeTargetHostId(defaultScopeHost(settings)) === hostId
  const isCodeHost = code.host !== null && getRuntimeTargetHostId(code.host.target) === hostId
  const { statuses, refresh } = code
  const services = useMemo(
    () =>
      onlineServices({
        preflight: isCodeHost ? statuses : null,
        linear: isTaskHost && isLinearKnown ? linearStatus : null,
        jira: isTaskHost && isJiraKnown ? jiraStatus : null
      }).map((service): OnlineService => {
        const result = tested.get(keyOf(service))
        return result
          ? { ...service, state: result.ok ? 'connected' : 'fails', detail: result.detail }
          : service
      }),
    [isCodeHost, isJiraKnown, isLinearKnown, isTaskHost, jiraStatus, linearStatus, statuses, tested]
  )
  const test = useCallback(
    async (service: OnlineService): Promise<void> => {
      const { provider, accountId } = service
      if ((provider !== 'linear' && provider !== 'jira') || !accountId) {
        refresh()
        return
      }
      const result = await (provider === 'linear' ? testLinear(accountId) : testJira(accountId))
      setTested((now) =>
        new Map(now).set(keyOf(service), {
          ok: result.ok,
          detail: result.ok ? null : taskProviderErrorMessage(result)
        })
      )
    },
    [refresh, testJira, testLinear]
  )
  return {
    services,
    isCodeUnasked: isTaskHost && !isCodeChecked && !isCodeLoading,
    isChecking: isCodeLoading,
    checkCode: refresh,
    test
  }
}
