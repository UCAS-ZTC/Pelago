import type { PelagoToolSharedCard } from '../tool-card-types'

export const BROWSER_SNAPSHOT_SHARED_CARD = {
  name: 'browser_snapshot',
  command: 'bot browser snapshot',
  employeeTool: true,
  approval: null,
  display: {
    iconCategory: 'browser',
    activityName: null,
    toolWords: null,
    lineLabel: {
      kind: 'static_target',
      target: 'Page structure',
      verbs: { running: 'reading', completed: 'read', failed: 'triedRead' }
    }
  }
} as const satisfies PelagoToolSharedCard
