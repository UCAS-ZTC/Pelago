import type { PelagoToolSharedCard } from '../tool-card-types'

export const VAULT_HTTP_REQUEST_SHARED_CARD = {
  name: 'vault_http_request',
  command: 'bot vault request',
  employeeTool: true,
  approval: {
    kind: 'vault_proxy',
    askCopy: '{{actor}} wants to use a saved credential with an external service',
    effectCopy:
      'Your saved credential is used to call this external service. The call cannot be taken back. The credential is not shown to the AI model.'
  },
  display: {
    iconCategory: 'mcpToolCall',
    activityName: 'Vault Proxy',
    toolWords: {
      key: 'pelago.toolWords.vaultHttpRequest',
      defaultValue: 'Connect with a saved key'
    },
    lineLabel: {
      kind: 'vault_http',
      urlKey: 'url',
      refKey: 'credential_ref',
      methodKey: 'method',
      uploadFilesKey: 'upload_files',
      saveToKey: 'save_response_to',
      verbs: {
        running: 'fetching',
        completed: 'fetched',
        failed: 'triedFetch'
      }
    }
  }
} as const satisfies PelagoToolSharedCard
