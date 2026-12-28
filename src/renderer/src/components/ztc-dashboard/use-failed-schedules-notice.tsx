import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { ZtcEventEnvelope } from '../../../../shared/ztc-events/ztc-event-types'
import { useFailedSchedules } from './pelago-failed-schedules'
import { PelagoFailedSchedulesNotice } from './PelagoFailedSchedulesNotice'

const NO_EVENTS: readonly ZtcEventEnvelope[] = []

/** The home page's notice about scheduled tasks that did not finish, and how many there are. */
export function useFailedSchedulesNotice(
  hostId: ExecutionHostId,
  events: readonly ZtcEventEnvelope[] = NO_EVENTS
): { count: number; notice: React.JSX.Element } {
  const { failed, markSeen } = useFailedSchedules(hostId, events)
  return {
    count: failed.length,
    notice: <PelagoFailedSchedulesNotice hostId={hostId} failed={failed} onSeen={markSeen} />
  }
}
