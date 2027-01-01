import type { PelagoToolSharedCard } from '../tool-card-types'

export const SERVER_COPY_SHARED_CARD = {
  name: 'server_copy',
  command: 'bot server copy',
  employeeTool: true,
  approval: {
    kind: 'server_copy',
    askCopy: '{{actor}} wants to copy a file from or to a server',
    effectCopy:
      'The file is copied right away, with your saved sign-in. A file of the same name on the server is replaced.'
  },
  display: {
    iconCategory: 'mcpToolCall',
    activityName: 'Server File',
    toolWords: null,
    lineLabel: {
      kind: 'server_copy',
      serverKey: 'server',
      fromKey: 'from',
      toKey: 'to',
      verbs: {
        running: 'running',
        completed: 'ran',
        failed: 'triedEdit'
      }
    }
  }
} as const satisfies PelagoToolSharedCard
