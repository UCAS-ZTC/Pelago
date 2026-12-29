// What a host adds to the reading of a plan: the skills all employees share, and whether every call to an outside
// tool is asked for one by one.
import { useEffect, useMemo, useState } from 'react'
import {
  readZtcSharedHub,
  type ZtcSharedRuntimeTarget
} from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { DEFAULT_ZTC_SHARED_BOT_DEFAULTS } from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'

export type WorkflowHostFacts = {
  skills: readonly string[]
  /** The strict mode: a yes to a plan covers no call. */
  asksEveryCall: boolean
}

/** Null until the host has answered, and when it cannot. */
export function useWorkflowHostFacts(
  givenTarget: ZtcSharedRuntimeTarget,
  enabled: boolean
): WorkflowHostFacts | null {
  const envId = givenTarget.kind === 'environment' ? givenTarget.environmentId : null
  const target = useMemo<ZtcSharedRuntimeTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const [facts, setFacts] = useState<WorkflowHostFacts | null>(null)
  useEffect(() => {
    if (!enabled) {
      return undefined
    }
    let live = true
    readZtcSharedHub(target).then(
      ({ defaults, sharedSkills }) => {
        if (live) {
          const policy =
            defaults?.governancePolicy ?? DEFAULT_ZTC_SHARED_BOT_DEFAULTS.governancePolicy
          setFacts({
            skills: (sharedSkills ?? []).map((skill) => skill.name),
            asksEveryCall: policy === 'approval'
          })
        }
      },
      () => undefined
    )
    return () => {
      live = false
    }
  }, [enabled, target])
  return enabled ? facts : null
}
