// Settings > Advanced > External access: other teams, and notices from other programs. Few owners need either, so they
// are closed there until asked for.
import { createPendingRequest } from '@/lib/pending-request'
import { useAppStore } from '@/store/index'

export type OutsideConnection = 'other-teams' | 'webhook'

export const OUTSIDE_CONNECTION_ANCHORS: Record<OutsideConnection, string> = {
  'other-teams': 'advanced-other-teams',
  webhook: 'advanced-local-webhook'
}

export const showOutsideConnectionRequest = createPendingRequest<OutsideConnection>()

export function openOutsideConnection(which: OutsideConnection): void {
  showOutsideConnectionRequest.request(which)
  const store = useAppStore.getState()
  store.openSettingsTarget({
    pane: 'advanced',
    repoId: null,
    sectionId: OUTSIDE_CONNECTION_ANCHORS[which]
  })
  store.openSettingsPage()
}
