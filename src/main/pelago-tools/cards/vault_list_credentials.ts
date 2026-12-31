import { VAULT_LIST_CREDENTIALS_SHARED_CARD } from '../../../shared/pelago-tools/cards/vault_list_credentials'
import type { PelagoToolCard } from '../tool-card-types'

export const VAULT_LIST_CREDENTIALS_CARD = {
  ...VAULT_LIST_CREDENTIALS_SHARED_CARD,
  group: 'vault' as const,
  model: {
    description:
      'List the services your owner saved with a key and the servers you may work on (kind "server"), each with how to use it (howToUse), the address to call (callMethod, callAddress), what runs without asking, and whether it works right now (state; problem says why not); your tool servers stand in toolServers. A service is called with vault_http_request, a server is used with server_run and server_copy. Look here first whenever your owner names a service, also one you know. Holds non-secret metadata for local Credential Archive entries authorized for this employee or department (alias, id, service, login identifier, allowed hosts, auth scheme including Bearer/Header/Dual-Header/OAuth2, GraphQL read-only support, and write permission). Plaintext secrets are NEVER returned.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {}
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'vault' as const,
    compactCategory: 'vault' as const,
    untrustedOutput: true,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'view' as const,
  fromFile: null,
  delegationActivity: null,
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: {
    en: 'See which keys are saved',
    zh: '\u67e5\u770b\u4fdd\u5b58\u4e86\u54ea\u4e9b\u5bc6\u94a5',
    'zh-Hant': '\u67e5\u770b\u5132\u5b58\u4e86\u54ea\u4e9b\u91d1\u9470'
  }
} satisfies PelagoToolCard
