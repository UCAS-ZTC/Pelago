// A task's record names the model that does the work, also after another one took over.
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { ModelRouteResolution } from './pelago-model-router'

export async function noteNextModelOnTask(
  runtime: OrcaRuntimeService,
  sessionId: string,
  next: ModelRouteResolution
): Promise<void> {
  const task = await runtime.pelagoOrg?.findActiveDelegationForSession(sessionId)
  if (!task || task.assigneeSessionId !== sessionId) {
    return
  }
  const now = Date.now()
  await runtime.pelagoOrg.store().updateDelegation(
    task.delegationId,
    {
      routingJson: JSON.stringify({
        taskKind: 'delegation_general',
        ...task.routing,
        agent: next.agent,
        providerId: next.providerId,
        model: next.model,
        tier: next.tier,
        routingSource: 'failover',
        routingReason: `${task.routing?.agent ?? 'The first model'} ran out of quota`
      }),
      lastActivityAt: now
    },
    now
  )
  runtime.notifyBotsChanged?.({ kinds: ['org'] })
}
