// Role/department-based least-privilege default tool & Host MCP whitelist presets for new bots.
// All non-ASCII regex patterns use \uXXXX escapes so headless/orcad bundles remain 100% ASCII-clean.
import type { BotCreateParams } from '../rpc-contract/bots-params'

export const PELAGO_ROLE_TOOL_PRESET_IDS = [
  'chief_of_staff',
  'engineering',
  'content_ops',
  'research',
  'operations',
  'custom_all'
] as const

export type PelagoRoleToolPresetId = (typeof PELAGO_ROLE_TOOL_PRESET_IDS)[number]

export type PelagoHostMcpCandidate = {
  id: string
  name: string
  detail?: string
}

export type PelagoRoleCapabilities = {
  webAccessEnabled: boolean
  controlledBrowserEnabled: boolean
  codingShellEnabled: boolean
  googleEnabled: boolean
  hostMcpEnabled: boolean
}

export type PelagoRoleToolPreset = {
  id: PelagoRoleToolPresetId
  capabilities: PelagoRoleCapabilities
}

export const PELAGO_ROLE_TOOL_PRESETS: Record<PelagoRoleToolPresetId, PelagoRoleToolPreset> = {
  chief_of_staff: {
    id: 'chief_of_staff',
    capabilities: {
      webAccessEnabled: true,
      controlledBrowserEnabled: true,
      codingShellEnabled: false,
      googleEnabled: true,
      hostMcpEnabled: true
    }
  },
  engineering: {
    id: 'engineering',
    capabilities: {
      webAccessEnabled: true,
      controlledBrowserEnabled: true,
      codingShellEnabled: true,
      googleEnabled: false,
      hostMcpEnabled: true
    }
  },
  content_ops: {
    id: 'content_ops',
    capabilities: {
      webAccessEnabled: true,
      controlledBrowserEnabled: true,
      codingShellEnabled: false,
      googleEnabled: false,
      hostMcpEnabled: true
    }
  },
  research: {
    id: 'research',
    capabilities: {
      webAccessEnabled: true,
      controlledBrowserEnabled: true,
      codingShellEnabled: false,
      googleEnabled: false,
      hostMcpEnabled: true
    }
  },
  operations: {
    id: 'operations',
    capabilities: {
      webAccessEnabled: true,
      controlledBrowserEnabled: false,
      codingShellEnabled: false,
      googleEnabled: true,
      hostMcpEnabled: true
    }
  },
  custom_all: {
    id: 'custom_all',
    capabilities: {
      webAccessEnabled: true,
      controlledBrowserEnabled: true,
      codingShellEnabled: true,
      googleEnabled: true,
      hostMcpEnabled: true
    }
  }
}

export function getPelagoRoleToolPreset(id: PelagoRoleToolPresetId): PelagoRoleToolPreset {
  return PELAGO_ROLE_TOOL_PRESETS[id]
}

// ASCII-safe \uXXXX CJK + English inference patterns.
const CHIEF_RE =
  /(?:\b(?:chief(?:[-_\s]+of[-_\s]+staff)?|cos|executive[-_\s]+assistant|secretary)\b|\u5e55\u50da\u957f|\u5e55\u50da\u9577|\u603b\u88c1\u52a9\u7406|\u7e3d\u88c1\u52a9\u7406|\u603b\u52a9|\u7e3d\u52a9|\u5927\u79d8|\u79d8\u4e66|\u79d8\u66f8|\u53c2\u8c0b|\u53c3\u8b00)/i

const CONTENT_OPS_RE =
  /(?:\b(?:content|social|xiaohongshu|xhs|rednote|twitter|tiktok|douyin|marketing|copywriting|copywriter|brand|media|growth|newsletter|blog|seo|pr)\b|\u5c0f\u7ea2\u4e66|\u5c0f\u7d05\u66f8|\u793e\u5a92|\u65b0\u5a92\u4f53|\u65b0\u5a92\u9ad4|\u5185\u5bb9\u8fd0\u8425|\u5167\u5bb9\u71df\u904b|\u8fd0\u8425|\u71df\u904b|\u8425\u9500|\u884c\u92b7|\u81ea\u5a92\u4f53|\u81ea\u5a92\u9ad4|\u63a8\u6587|\u6587\u6848|\u54c1\u724c|\u516c\u5173|\u516c\u95dc|\u6295\u653e)/i

const RESEARCH_RE =
  /(?:\b(?:research|researcher|paper|arxiv|academic|literature|scientist|survey|benchmark|intel|intelligence|analyst|analysis|citation)\b|\u79d1\u7814|\u8bba\u6587|\u8ad6\u6587|\u8c03\u7814|\u8abf\u7814|\u5b66\u672f|\u5b78\u8853|\u6587\u732e|\u6587\u737b|\u7814\u62a5|\u7814\u5831|\u60c5\u62a5|\u60c5\u5831|\u7814\u7a76)/i

const ENGINEERING_RE =
  /(?:\b(?:engineer|engineering|developer|dev|frontend|backend|fullstack|devops|sre|qa|tester|testing|code|coding|architect|architecture|release|bug|pr[-_\s]?review|ci|infra|security)\b|\u5de5\u7a0b|\u7814\u53d1|\u7814\u767c|\u5f00\u53d1|\u958b\u767c|\u524d\u7aef|\u540e\u7aef|\u5f8c\u7aef|\u6d4b\u8bd5|\u6e2c\u8a66|\u67b6\u6784|\u67b6\u69cb|\u8fd0\u7ef4|\u7dad\u904b|\u4ee3\u7801|\u7a0b\u5f0f\u78bc)/i

const OPERATIONS_RE =
  /(?:\b(?:ops|operations|support|finance|legal|hr|admin|project|pm|customer|triage|intake|schedule|ops[-_\s]?support)\b|\u884c\u653f|\u8d22\u52a1|\u8ca1\u52d9|\u6cd5\u52a1|\u6cd5\u52d9|\u4eba\u4e8b|\u5ba2\u670d|\u9879\u76ee|\u5c08\u6848|\u540e\u52e4|\u5f8c\u52e4|\u652f\u6301|\u652f\u63f4)/i

export function inferPelagoRoleToolPreset(input: {
  templateId?: string | null
  templateCategory?: string | null
  role?: string | null
  departmentName?: string | null
  name?: string | null
  purpose?: string | null
}): PelagoRoleToolPresetId {
  if (input.role === 'chief') {
    return 'chief_of_staff'
  }
  const combined = [
    input.templateId ?? '',
    input.departmentName ?? '',
    input.name ?? '',
    input.purpose ?? ''
  ]
    .join(' ')
    .trim()

  if (combined && CHIEF_RE.test(combined)) {
    return 'chief_of_staff'
  }
  if (input.templateCategory === 'growth' || input.templateCategory === 'creative' || input.templateCategory === 'deals') {
    return 'content_ops'
  }
  if (input.templateCategory === 'research') {
    return 'research'
  }
  if (input.templateCategory === 'coding' || input.templateCategory === 'releases') {
    return 'engineering'
  }
  if (combined && RESEARCH_RE.test(combined)) {
    return 'research'
  }
  if (combined && CONTENT_OPS_RE.test(combined)) {
    return 'content_ops'
  }
  if (combined && ENGINEERING_RE.test(combined)) {
    return 'engineering'
  }
  if (
    input.templateCategory === 'ops' ||
    input.templateCategory === 'planning' ||
    input.templateCategory === 'support' ||
    (combined && OPERATIONS_RE.test(combined))
  ) {
    return 'operations'
  }
  return 'operations'
}

export type PelagoHostMcpCategory =
  | 'academic'
  | 'system_control'
  | 'dev'
  | 'content'
  | 'ops'
  | 'search_web'
  | 'other'

const MCP_ACADEMIC_RE =
  /(?:paper|arxiv|consensus|scholar|pubmed|semantic[-_]?scholar|zotero|crossref|dblp|biorxiv|medrxiv|openalex|citation)/i
const MCP_SYSTEM_CONTROL_RE =
  /(?:system[-_]?control|desktop[-_]?control|computer[-_]?use|os[-_]?control|applescript|powershell|win32|uiautomation|pyautogui|remote[-_]?exec|sysops|\b(?:shell|bash|terminal|exec|ssh|sudo)\b)/i
const MCP_DEV_RE =
  /(?:github|gitlab|\bgit\b|linear|jira|sentry|docker|kubernetes|k8s|postgres|postgresql|sqlite|mysql|redis|supabase|vercel|cloudflare|context7|filesystem|codebase|lsp|ide|xcode|gradle|npm|pnpm|ci[-_]?cd|circleci|buildkite)/i
const MCP_CONTENT_RE =
  /(?:xiaohongshu|xhs|rednote|twitter|\bx[-_]mcp\b|weibo|wechat|weixin|douyin|tiktok|instagram|youtube|figma|canva|notion|feishu|lark|slack|discord|wordpress|ghost|cms|media|image|video|browser|playwright|puppeteer|chrome|tabbit)/i
const MCP_OPS_RE =
  /(?:notion|feishu|lark|slack|linear|jira|calendar|gmail|google|gdrive|drive|docs|sheets|airtable|hubspot|salesforce|stripe|zendesk|intercom|crm|erp|email|mail)/i
const MCP_SEARCH_WEB_RE =
  /(?:keenable|tavily|\bexa\b|perplexity|brave|firecrawl|crawl|scrape|fetch|\bweb\b|search|serper|jina)/i

export function classifyHostMcpServer(server: PelagoHostMcpCandidate): ReadonlySet<PelagoHostMcpCategory> {
  const haystack = `${server.id} ${server.name} ${server.detail ?? ''}`.toLowerCase()
  const cats = new Set<PelagoHostMcpCategory>()
  if (MCP_ACADEMIC_RE.test(haystack)) {
    cats.add('academic')
  }
  if (MCP_SYSTEM_CONTROL_RE.test(haystack)) {
    cats.add('system_control')
  }
  if (MCP_DEV_RE.test(haystack)) {
    cats.add('dev')
  }
  if (MCP_CONTENT_RE.test(haystack)) {
    cats.add('content')
  }
  if (MCP_OPS_RE.test(haystack)) {
    cats.add('ops')
  }
  if (MCP_SEARCH_WEB_RE.test(haystack)) {
    cats.add('search_web')
  }
  if (cats.size === 0) {
    cats.add('other')
  }
  return cats
}

export function isHostMcpEnabledForPreset(
  presetId: PelagoRoleToolPresetId,
  server: PelagoHostMcpCandidate
): boolean {
  if (presetId === 'custom_all') {
    return true
  }
  const cats = classifyHostMcpServer(server)
  if (cats.has('system_control')) {
    return false
  }
  switch (presetId) {
    case 'chief_of_staff':
      return true
    case 'content_ops':
      if (cats.has('academic')) {
        return false
      }
      if (cats.has('dev') && !cats.has('content') && !cats.has('search_web')) {
        return false
      }
      return cats.has('content') || cats.has('search_web') || cats.has('ops')
    case 'research':
      return cats.has('academic') || cats.has('search_web') || cats.has('ops')
    case 'engineering':
      if (cats.has('academic')) {
        return false
      }
      return cats.has('dev') || cats.has('search_web')
    case 'operations':
      if (cats.has('academic')) {
        return false
      }
      return cats.has('ops') || cats.has('search_web')
  }
}

export type PelagoHostMcpWhitelistResolution<T extends PelagoHostMcpCandidate = PelagoHostMcpCandidate> = {
  enabledIds: string[]
  disabledIds: string[]
  enabledServers: T[]
  disabledServers: T[]
}

export function resolveHostMcpWhitelistForPreset<T extends PelagoHostMcpCandidate>(
  presetId: PelagoRoleToolPresetId,
  hostMcps: readonly T[]
): PelagoHostMcpWhitelistResolution<T> {
  const enabledServers: T[] = []
  const disabledServers: T[] = []
  for (const server of hostMcps) {
    if (isHostMcpEnabledForPreset(presetId, server)) {
      enabledServers.push(server)
    } else {
      disabledServers.push(server)
    }
  }
  return {
    enabledIds: enabledServers.map((s) => s.id),
    disabledIds: disabledServers.map((s) => s.id),
    enabledServers,
    disabledServers
  }
}

export type PelagoNewBotToolPolicyDraft = {
  presetId: PelagoRoleToolPresetId
  webAccessEnabled: boolean
  googleEnabled: boolean
  hostMcpEnabled: boolean
  disabledHostMcpIds: readonly string[]
}

export function createToolPolicyDraftForPreset(
  presetId: PelagoRoleToolPresetId,
  hostMcps: readonly PelagoHostMcpCandidate[]
): PelagoNewBotToolPolicyDraft {
  const preset = getPelagoRoleToolPreset(presetId)
  const mcpResolution = resolveHostMcpWhitelistForPreset(presetId, hostMcps)
  return {
    presetId,
    webAccessEnabled: preset.capabilities.webAccessEnabled,
    googleEnabled: preset.capabilities.googleEnabled,
    hostMcpEnabled: preset.capabilities.hostMcpEnabled,
    disabledHostMcpIds: mcpResolution.disabledIds
  }
}

export function buildCreateBotToolPolicyFields(
  draft: PelagoNewBotToolPolicyDraft
): Pick<BotCreateParams, 'google' | 'hostMcpServers' | 'disabledHostMcpIds' | 'webAccessEnabled'> {
  const dedupedDisabled = [...new Set(draft.disabledHostMcpIds.map((id) => id.trim()).filter(Boolean))]
  return {
    google: draft.googleEnabled,
    hostMcpServers: draft.hostMcpEnabled,
    webAccessEnabled: draft.webAccessEnabled,
    ...(draft.hostMcpEnabled && dedupedDisabled.length > 0
      ? { disabledHostMcpIds: dedupedDisabled }
      : {})
  }
}
