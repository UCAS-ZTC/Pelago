// One-click office & enterprise API presets for Pelago Credential Vault (R2-1).
import type { PelagoVaultCategory } from '../../../../../../shared/ztc-bots/pelago-credential-vault-guard'
import type {
  PelagoVaultAuthScheme,
  PelagoVaultOAuth2ClientAuthMethod,
  PelagoVaultSecretSlot
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'

export type VaultServicePresetId =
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

export const PELAGO_VAULT_SERVICE_PRESETS: readonly VaultServicePreset[] = [
  {
    id: 'github',
    chipKey: 'pelago.vault.presetGithub',
    chipFallback: 'GitHub API',
    category: 'dev_service',
    defaultLabelKey: 'pelago.vault.presetGithubLabel',
    defaultLabelFallback: 'GitHub REST / GraphQL API',
    serviceName: 'GitHub',
    alias: 'github_api',
    loginIdentifierDefault: 'github-bot',
    url: 'https://api.github.com',
    allowedHostsText: 'api.github.com',
    authScheme: 'bearer',
    headerName: '',
    headerPrefix: '',
    secondaryHeaderName: '',
    secondaryHeaderPrefix: '',
    secretSlot: 'secretValue',
    allowReadOnlyGraphql: true,
    oauth2TokenUrl: '',
    oauth2ClientAuthMethod: 'basic',
    oauth2Scope: '',
    oauth2TokenField: '',
    oauth2ClientIdField: '',
    oauth2ClientSecretField: '',
    oauth2ExpiresInField: '',
    probeUrl: 'https://api.github.com/user',
    probeMethod: 'GET',
    probeHeaders: { 'X-GitHub-Api-Version': '2022-11-28' }
  },
  {
    id: 'linear',
    chipKey: 'pelago.vault.presetLinear',
    chipFallback: 'Linear GraphQL',
    category: 'dev_service',
    defaultLabelKey: 'pelago.vault.presetLinearLabel',
    defaultLabelFallback: 'Linear GraphQL API',
    serviceName: 'Linear',
    alias: 'linear_api',
    loginIdentifierDefault: 'linear-workspace',
    url: 'https://api.linear.app/graphql',
    allowedHostsText: 'api.linear.app',
    authScheme: 'header',
    headerName: 'Authorization',
    headerPrefix: '',
    secondaryHeaderName: '',
    secondaryHeaderPrefix: '',
    secretSlot: 'secretValue',
    allowReadOnlyGraphql: true,
    oauth2TokenUrl: '',
    oauth2ClientAuthMethod: 'basic',
    oauth2Scope: '',
    oauth2TokenField: '',
    oauth2ClientIdField: '',
    oauth2ClientSecretField: '',
    oauth2ExpiresInField: '',
    probeUrl: 'https://api.linear.app/graphql',
    probeMethod: 'POST',
    probeHeaders: { 'Content-Type': 'application/json' },
    probeBody: JSON.stringify({ query: 'query { viewer { id name } }' })
  },
  {
    id: 'notion',
    chipKey: 'pelago.vault.presetNotion',
    chipFallback: 'Notion API',
    category: 'dev_service',
    defaultLabelKey: 'pelago.vault.presetNotionLabel',
    defaultLabelFallback: 'Notion Integration API',
    serviceName: 'Notion',
    alias: 'notion_api',
    loginIdentifierDefault: 'notion-integration',
    url: 'https://api.notion.com',
    allowedHostsText: 'api.notion.com',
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
    probeUrl: 'https://api.notion.com/v1/users/me',
    probeMethod: 'GET',
    probeHeaders: { 'Notion-Version': '2022-06-28' }
  },
  {
    id: 'feishu_oauth2',
    chipKey: 'pelago.vault.presetFeishu',
    chipFallback: 'Feishu Open API (OAuth2)',
    category: 'dev_service',
    defaultLabelKey: 'pelago.vault.presetFeishuLabel',
    defaultLabelFallback: 'Feishu Open Platform App',
    serviceName: 'Feishu / Lark',
    alias: 'feishu_openapi',
    loginIdentifierDefault: '',
    url: 'https://open.feishu.cn/open-apis',
    allowedHostsText: 'open.feishu.cn',
    authScheme: 'oauth2_client_credentials',
    headerName: '',
    headerPrefix: '',
    secondaryHeaderName: '',
    secondaryHeaderPrefix: '',
    secretSlot: 'secretValue',
    allowReadOnlyGraphql: false,
    oauth2TokenUrl: 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal',
    oauth2ClientAuthMethod: 'json',
    oauth2Scope: '',
    oauth2TokenField: 'tenant_access_token',
    oauth2ClientIdField: 'app_id',
    oauth2ClientSecretField: 'app_secret',
    oauth2ExpiresInField: 'expire',
    probeUrl: 'https://open.feishu.cn/open-apis/bot/v3/info',
    probeMethod: 'GET'
  },
  {
    id: 'oauth2_refresh',
    chipKey: 'pelago.vault.presetOAuthRefresh',
    chipFallback: 'OAuth2 (Refresh Token)',
    category: 'dev_service',
    defaultLabelKey: 'pelago.vault.presetOAuthRefreshLabel',
    defaultLabelFallback: 'OAuth2 Auto-Refresh API',
    serviceName: 'OAuth2 API',
    alias: 'oauth2_service',
    loginIdentifierDefault: '',
    url: 'https://api.example.com',
    allowedHostsText: 'api.example.com, oauth2.example.com',
    authScheme: 'oauth2_refresh_token',
    headerName: '',
    headerPrefix: '',
    secondaryHeaderName: '',
    secondaryHeaderPrefix: '',
    secretSlot: 'secretValue',
    allowReadOnlyGraphql: false,
    oauth2TokenUrl: 'https://oauth2.example.com/token',
    oauth2ClientAuthMethod: 'basic',
    oauth2Scope: '',
    oauth2TokenField: '',
    oauth2ClientIdField: '',
    oauth2ClientSecretField: '',
    oauth2ExpiresInField: '',
    probeUrl: '',
    probeMethod: 'GET'
  },
  {
    id: 'dual_header',
    chipKey: 'pelago.vault.presetDualHeader',
    chipFallback: 'Dual-Key Headers API',
    category: 'dev_service',
    defaultLabelKey: 'pelago.vault.presetDualHeaderLabel',
    defaultLabelFallback: 'Dual-Secret Enterprise API',
    serviceName: 'Enterprise API',
    alias: 'dual_key_api',
    loginIdentifierDefault: 'service-account',
    url: 'https://api.example.com',
    allowedHostsText: 'api.example.com',
    authScheme: 'dual_header',
    headerName: 'X-API-Key',
    headerPrefix: '',
    secondaryHeaderName: 'X-API-Secret',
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
    probeUrl: '',
    probeMethod: 'GET'
  },
  {
    id: 'rest_bearer',
    chipKey: 'pelago.vault.presetRestBearer',
    chipFallback: 'Generic REST Bearer',
    category: 'dev_service',
    defaultLabelKey: 'pelago.vault.presetRestBearerLabel',
    defaultLabelFallback: 'REST API Token',
    serviceName: 'REST API',
    alias: 'rest_api',
    loginIdentifierDefault: 'api-user',
    url: 'https://api.example.com',
    allowedHostsText: 'api.example.com',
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
    probeUrl: '',
    probeMethod: 'GET'
  }
] as const

export function findVaultServicePreset(id: VaultServicePresetId | null): VaultServicePreset | null {
  if (!id) {
    return null
  }
  return PELAGO_VAULT_SERVICE_PRESETS.find((p) => p.id === id) ?? null
}
