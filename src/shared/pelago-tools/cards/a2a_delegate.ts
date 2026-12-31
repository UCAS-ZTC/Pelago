import type { PelagoToolSharedCard } from '../tool-card-types'

export const A2A_DELEGATE_SHARED_CARD = {
  name: 'a2a_delegate',
  command: 'bot a2a delegate',
  employeeTool: true,
  approval: {
    kind: 'a2a_invoke',
    askCopy: '{{actor}} wants to hand a task to an external team',
    effectCopy:
      'The task, with secrets removed, goes to the external team and cannot be taken back.'
  },
  display: {
    iconCategory: 'subAgentActivity',
    activityName: 'Cross-Team A2A Delegate',
    toolWords: {
      key: 'pelago.toolWords.a2aDelegate',
      defaultValue: 'Assign a task to an outside team'
    },
    lineLabel: {
      kind: 'peer_skill',
      prefix: 'A2A \u00b7',
      peerKey: 'peer_id',
      skillKey: 'skill_id',
      verbs: {
        running: 'running',
        completed: 'ran',
        failed: 'triedEdit'
      }
    }
  }
} as const satisfies PelagoToolSharedCard
