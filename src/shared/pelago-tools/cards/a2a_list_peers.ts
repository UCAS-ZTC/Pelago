import type { PelagoToolSharedCard } from '../tool-card-types'

export const A2A_LIST_PEERS_SHARED_CARD = {
  name: 'a2a_list_peers',
  command: 'bot a2a list',
  employeeTool: true,
  readOnly: true,
  approval: null,
  display: {
    iconCategory: 'listFiles',
    activityName: 'Cross-Team A2A Peers',
    toolWords: {
      key: 'pelago.toolWords.a2aListPeers',
      defaultValue: 'Look at outside teams'
    },
    lineLabel: {
      kind: 'static_target',
      target: 'External A2A Peers',
      verbs: {
        running: 'listing',
        completed: 'listed',
        failed: 'triedList'
      }
    }
  }
} as const satisfies PelagoToolSharedCard
