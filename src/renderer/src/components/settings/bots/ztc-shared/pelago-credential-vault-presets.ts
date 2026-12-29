// One-click presets for services employees may use with a saved key. A preset fills in everything but the key.
import type { PelagoVaultCategory } from '../../../../../../shared/ztc-bots/pelago-credential-vault-guard'
import type {
  PelagoVaultAuthScheme,
  PelagoVaultMainCall,
  PelagoVaultOAuth2ClientAuthMethod,
  PelagoVaultSecretSlot
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'

export type VaultServicePresetId =
  | 'exa'
  | 'tavily'
  | 'key_api'
  | 'github'
  | 'linear'
  | 'notion'
  | 'feishu_oauth2'
  | 'oauth2_refresh'
  | 'dual_header'
  | 'rest_bearer'

export type VaultServicePreset = {
  id: VaultServicePresetId
  chipKey: string
  chipFallback: string
  category: PelagoVaultCategory
  defaultLabelKey: string
  defaultLabelFallback: string
  serviceName: string
  alias: string
  loginIdentifierDefault: string
  url: string
  allowedHostsText: string
  /** The full address employees call; empty when only the owner knows it. */
  mainAddress: string
  mainMethod: PelagoVaultMainCall['method']
  /** It only looks things up, so it starts with "no need to ask me each time". */
  isQueryOnly?: true
  /** The built-in web search can use this service itself. */
  webSearchProvider?: 'exa' | 'tavily'
  howToUseKey?: string
  howToUseFallback?: string
  authScheme: PelagoVaultAuthScheme
  headerName: string
  headerPrefix: string
  secondaryHeaderName: string
  secondaryHeaderPrefix: string
  secretSlot: PelagoVaultSecretSlot
  allowReadOnlyGraphql: boolean
  oauth2TokenUrl: string
  oauth2ClientAuthMethod: PelagoVaultOAuth2ClientAuthMethod
  oauth2Scope: string
  oauth2TokenField: string
  oauth2ClientIdField: string
  oauth2ClientSecretField: string
  oauth2ExpiresInField: string
  probeUrl: string
  probeMethod: 'GET' | 'HEAD' | 'POST'
  probeHeaders?: Record<string, string>
  probeBody?: string
}

const PLAIN_KEY = {
  category: 'dev_service',
  loginIdentifierDefault: '',
  authScheme: 'bearer',
  headerName: '',
  headerPrefix: '',
  secondaryHeaderName: '',
  secondaryHeaderPrefix: '',
  secretSlot: 'secretValue',
  allowReadOnlyGraphql: false,
  oauth2TokenUrl: '',
  oauth2ClientAuthMethod: 'basic',
  oauth2Scope: '',
  oauth2TokenField: '',
  oauth2ClientIdField: '',
  oauth2ClientSecretField: '',
  oauth2ExpiresInField: '',
  mainMethod: 'GET',
  probeUrl: '',
  probeMethod: 'GET'
} satisfies Partial<VaultServicePreset>

export const PELAGO_VAULT_SERVICE_PRESETS: readonly VaultServicePreset[] = [
  {
    ...PLAIN_KEY,
    id: 'exa',
    chipKey: 'pelago.vault.presetExa',
    chipFallback: 'Exa search',
    defaultLabelKey: 'pelago.vault.presetExaLabel',
    defaultLabelFallback: 'Exa web search',
    serviceName: 'Exa',
    alias: 'exa_search',
    url: 'https://api.exa.ai',
    allowedHostsText: 'api.exa.ai',
    mainAddress: 'https://api.exa.ai/search',
    mainMethod: 'POST',
    isQueryOnly: true,
    webSearchProvider: 'exa',
    howToUseKey: 'pelago.vault.howTo.exa',
    howToUseFallback:
      'Searches the web. POST https://api.exa.ai/search with the header content-type: application/json and the body {"query":"what to look for","numResults":5}. To get the text of each page too, add "contents":{"text":{"maxCharacters":1000}}. The answer lists the pages under "results" with title, url and publishedDate.',
    authScheme: 'header',
    headerName: 'x-api-key',
    probeUrl: 'https://api.exa.ai/search',
    probeMethod: 'POST',
    probeBody: '{"query":"coffee news","numResults":1}'
  },
  {
    ...PLAIN_KEY,
    id: 'tavily',
    chipKey: 'pelago.vault.presetTavily',
    chipFallback: 'Tavily search',
    defaultLabelKey: 'pelago.vault.presetTavilyLabel',
    defaultLabelFallback: 'Tavily web search',
    serviceName: 'Tavily',
    alias: 'tavily_search',
    url: 'https://api.tavily.com',
    allowedHostsText: 'api.tavily.com',
    mainAddress: 'https://api.tavily.com/search',
    mainMethod: 'POST',
    isQueryOnly: true,
    webSearchProvider: 'tavily',
    howToUseKey: 'pelago.vault.howTo.tavily',
    howToUseFallback:
      'Searches the web. POST https://api.tavily.com/search with the header content-type: application/json and the body {"query":"what to look for","max_results":5}. For news add "topic":"news". The answer lists the pages under "results" with title, url and content.',
    probeUrl: 'https://api.tavily.com/search',
    probeMethod: 'POST',
    probeBody: '{"query":"coffee news","max_results":1}'
  },
  {
    ...PLAIN_KEY,
    id: 'key_api',
    chipKey: 'pelago.vault.presetKeyApi',
    chipFallback: 'Other web service with a key',
    defaultLabelKey: 'pelago.vault.presetKeyApiLabel',
    defaultLabelFallback: 'My web service',
    serviceName: '',
    alias: '',
    url: '',
    allowedHostsText: '',
    mainAddress: '',
    mainMethod: 'POST'
  },
  {
    ...PLAIN_KEY,
    id: 'github',
    chipKey: 'pelago.vault.presetGithub',
    chipFallback: 'GitHub API',
    defaultLabelKey: 'pelago.vault.presetGithubLabel',
    defaultLabelFallback: 'GitHub REST / GraphQL API',
    serviceName: 'GitHub',
    alias: 'github_api',
    url: 'https://api.github.com',
    allowedHostsText: 'api.github.com',
    mainAddress: 'https://api.github.com/user',
    howToUseKey: 'pelago.vault.howTo.github',
    howToUseFallback:
      'Reads repositories, issues and pull requests on GitHub. GET https://api.github.com/repos/OWNER/REPO/issues, or another address of the GitHub REST API. https://api.github.com/graphql takes read-only GraphQL queries.',
    allowReadOnlyGraphql: true,
    probeUrl: 'https://api.github.com/user',
    probeHeaders: { 'X-GitHub-Api-Version': '2022-11-28' }
  },
  {
    ...PLAIN_KEY,
    id: 'linear',
    chipKey: 'pelago.vault.presetLinear',
    chipFallback: 'Linear GraphQL',
    defaultLabelKey: 'pelago.vault.presetLinearLabel',
    defaultLabelFallback: 'Linear GraphQL API',
    serviceName: 'Linear',
    alias: 'linear_api',
    url: 'https://api.linear.app/graphql',
    allowedHostsText: 'api.linear.app',
    mainAddress: 'https://api.linear.app/graphql',
    mainMethod: 'POST',
    howToUseKey: 'pelago.vault.howTo.linear',
    howToUseFallback:
      'Reads issues and projects in Linear. POST https://api.linear.app/graphql with the header content-type: application/json and a read-only GraphQL query as the body, such as {"query":"query { issues(first: 10) { nodes { identifier title state { name } } } }"}.',
    authScheme: 'header',
    headerName: 'Authorization',
    allowReadOnlyGraphql: true,
    probeUrl: 'https://api.linear.app/graphql',
    probeMethod: 'POST',
    probeHeaders: { 'Content-Type': 'application/json' },
    probeBody: JSON.stringify({ query: 'query { viewer { id name } }' })
  },
  {
    ...PLAIN_KEY,
    id: 'notion',
    chipKey: 'pelago.vault.presetNotion',
    chipFallback: 'Notion API',
    defaultLabelKey: 'pelago.vault.presetNotionLabel',
    defaultLabelFallback: 'Notion Integration API',
    serviceName: 'Notion',
    alias: 'notion_api',
    url: 'https://api.notion.com',
    allowedHostsText: 'api.notion.com',
    mainAddress: 'https://api.notion.com/v1/users/me',
    howToUseKey: 'pelago.vault.howTo.notion',
    howToUseFallback:
      'Reads pages in Notion. Always send the header Notion-Version: 2022-06-28. GET https://api.notion.com/v1/blocks/PAGE_ID/children reads the content of a page, GET https://api.notion.com/v1/pages/PAGE_ID its properties.',
    probeUrl: 'https://api.notion.com/v1/users/me',
    probeHeaders: { 'Notion-Version': '2022-06-28' }
  },
  {
    ...PLAIN_KEY,
    id: 'feishu_oauth2',
    chipKey: 'pelago.vault.presetFeishu',
    chipFallback: 'Feishu Open API (OAuth2)',
    defaultLabelKey: 'pelago.vault.presetFeishuLabel',
    defaultLabelFallback: 'Feishu Open Platform App',
    serviceName: 'Feishu / Lark',
    alias: 'feishu_openapi',
    url: 'https://open.feishu.cn/open-apis',
    allowedHostsText: 'open.feishu.cn',
    mainAddress: 'https://open.feishu.cn/open-apis/bot/v3/info',
    howToUseKey: 'pelago.vault.howTo.feishu',
    howToUseFallback:
      'Reads from the Feishu Open Platform as our app: GET an address under https://open.feishu.cn/open-apis, as its documentation says. Pelago gets and renews the access by itself.',
    authScheme: 'oauth2_client_credentials',
    oauth2TokenUrl: 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal',
    oauth2ClientAuthMethod: 'json',
    oauth2TokenField: 'tenant_access_token',
    oauth2ClientIdField: 'app_id',
    oauth2ClientSecretField: 'app_secret',
    oauth2ExpiresInField: 'expire',
    probeUrl: 'https://open.feishu.cn/open-apis/bot/v3/info'
  },
  {
    ...PLAIN_KEY,
    id: 'oauth2_refresh',
    chipKey: 'pelago.vault.presetOAuthRefresh',
    chipFallback: 'OAuth2 (Refresh Token)',
    defaultLabelKey: 'pelago.vault.presetOAuthRefreshLabel',
    defaultLabelFallback: 'OAuth2 Auto-Refresh API',
    serviceName: 'OAuth2 API',
    alias: 'oauth2_service',
    url: 'https://api.example.com',
    allowedHostsText: 'api.example.com, oauth2.example.com',
    mainAddress: 'https://api.example.com/',
    authScheme: 'oauth2_refresh_token',
    oauth2TokenUrl: 'https://oauth2.example.com/token'
  },
  {
    ...PLAIN_KEY,
    id: 'dual_header',
    chipKey: 'pelago.vault.presetDualHeader',
    chipFallback: 'Dual-Key Headers API',
    defaultLabelKey: 'pelago.vault.presetDualHeaderLabel',
    defaultLabelFallback: 'Dual-Secret Enterprise API',
    serviceName: 'Enterprise API',
    alias: 'dual_key_api',
    url: 'https://api.example.com',
    allowedHostsText: 'api.example.com',
    mainAddress: 'https://api.example.com/',
    authScheme: 'dual_header',
    headerName: 'X-API-Key',
    secondaryHeaderName: 'X-API-Secret'
  },
  {
    ...PLAIN_KEY,
    id: 'rest_bearer',
    chipKey: 'pelago.vault.presetRestBearer',
    chipFallback: 'Generic REST Bearer',
    defaultLabelKey: 'pelago.vault.presetRestBearerLabel',
    defaultLabelFallback: 'REST API Token',
    serviceName: 'REST API',
    alias: 'rest_api',
    url: 'https://api.example.com',
    allowedHostsText: 'api.example.com',
    mainAddress: 'https://api.example.com/'
  }
]

export function findVaultServicePreset(id: VaultServicePresetId | null): VaultServicePreset | null {
  if (!id) {
    return null
  }
  return PELAGO_VAULT_SERVICE_PRESETS.find((p) => p.id === id) ?? null
}
