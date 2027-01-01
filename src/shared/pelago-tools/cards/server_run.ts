import type { PelagoToolSharedCard } from '../tool-card-types'

export const SERVER_RUN_SHARED_CARD = {
  name: 'server_run',
  command: 'bot server run',
  employeeTool: true,
  approval: {
    kind: 'server_run',
    askCopy: '{{actor}} wants to run a command on a server',
    effectCopy:
      'The command runs on the server right away, with your saved sign-in. Pelago cannot undo what it changes there. The password or key is not shown to the AI model.'
  },
  display: {
    iconCategory: 'mcpToolCall',
    activityName: 'Server',
    toolWords: null,
    lineLabel: {
      kind: 'server_command',
      serverKey: 'server',
      commandKey: 'command',
      verbs: {
        running: 'running',
        completed: 'ran',
        failed: 'triedEdit'
      }
    }
  }
} as const satisfies PelagoToolSharedCard
