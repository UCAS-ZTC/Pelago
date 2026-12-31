import type { PelagoToolSharedCard } from '../tool-card-types'

export const VAULT_LIST_CREDENTIALS_SHARED_CARD = {
  name: 'vault_list_credentials',
  command: 'bot vault list',
  employeeTool: true,
  approval: null,
  display: {
    iconCategory: 'mcpToolCall',
    activityName: 'Credential Archive',
    toolWords: {
      key: 'pelago.toolWords.vaultListCredentials',
      defaultValue: 'See which keys are saved'
    },
    lineLabel: {
      kind: 'static_target',
      target: 'Credential Archive',
      verbs: {
        running: 'listing',
        completed: 'listed',
        failed: 'triedList'
      }
    }
  }
} as const satisfies PelagoToolSharedCard
