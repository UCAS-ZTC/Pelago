import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS } from '../../cli/specs/pelago-employee-tools'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { NativeChatToolCallBlock } from '../../shared/native-chat/native-chat-types'
import {
  COMMAND_TOOL_NAMES,
  describeLatestToolCall,
  NATIVE_CHAT_TOOL_ACTIVITY_COPY
} from '../../shared/native-chat/tools/native-chat-tool-activity'
import {
  NATIVE_CHAT_TOOL_ICON_NAMES,
  nativeChatToolCategory,
  nativeChatToolIconName
} from '../../shared/native-chat/tools/native-chat-tool-icon'
import {
  NATIVE_CHAT_TOOL_ROW_VERB_COPY,
  nativeChatToolLineLabel
} from '../../shared/native-chat/tools/native-chat-tool-line-label'
import {
  PELAGO_APPROVAL_BOUNDARIES,
  PELAGO_BOUNDARY_ACTION_KINDS,
  PELAGO_BOUNDARY_HEADLINE_COPY,
  PELAGO_SINGLE_ASK_BOUNDARIES
} from '../../shared/ztc-bots/pelago-approval-boundary'
import {
  BOUNDARY_ACTION_KEYS,
  BOUNDARY_HEADLINE_WORDS,
  BOUNDARY_SHEET_WORDS
} from '../../shared/ztc-bots/pelago-approval-boundary-words'
import {
  PELAGO_APPROVAL_ASK_COPY,
  PELAGO_APPROVAL_REQUEST_KINDS,
  pelagoApprovalRequestKind,
  type PelagoApprovalRequestInput
} from '../../shared/ztc-bots/pelago-approval-request-kind'
import { PELAGO_EMPLOYEE_TOOLS } from '../../shared/ztc-bots/pelago-employee-tool-contract'
import { PELAGO_NATIVE_TOOL_COMMANDS } from '../../shared/ztc-bots/pelago-native-tool-commands'
import type { PelagoDigestLocale } from '../../shared/ztc-bots/pelago-operating-digest-rpc'
import { DELEGATION_PROGRESS_COPY } from '../bots/pelago-org/pelago-delegation-progress-copy'
import { describeJournalToolActivity } from '../bots/pelago-org/pelago-delegation-tool-activity'
import { argsFromFile } from '../employee-actions/employee-native-tool-run'
import { TOOL_COUNTERPARTS } from '../employee-actions/employee-tool-parity'
import {
  PELAGO_CLI_COMMAND_ALIASES,
  PELAGO_CLI_COMMAND_GROUPS,
  PELAGO_CLI_COMMAND_TIERS
} from '../pelago-direct/pelago-cli-command-tiers'
import {
  buildPromotedJobLabel,
  isPromotableDirectTool
} from '../pelago-direct/pelago-direct-background-promotion-format'
import {
  isPelagoControlledBrowserMutatingTool,
  isPelagoControlledBrowserToolName,
  PELAGO_CONTROLLED_BROWSER_TOOL_NAMES
} from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import { PELAGO_DIRECT_REFERENCE_TOOL } from '../pelago-direct/pelago-direct-reference-tool'
import { PELAGO_DIRECT_UNDO_FILE_TOOL } from '../pelago-direct/pelago-direct-undo-tool-def'
import {
  isPelagoDirectWebToolName,
  PELAGO_DIRECT_BROWSER_TOOLS,
  PELAGO_DIRECT_OFFICE_TOOL_NAMES,
  PELAGO_DIRECT_OFFICE_TOOLS,
  PELAGO_DIRECT_PRESENTATION_TOOLS,
  PELAGO_DIRECT_READ_FILE_TOOL,
  PELAGO_DIRECT_SERVER_TOOL_NAMES,
  PELAGO_DIRECT_SERVER_TOOLS,
  PELAGO_DIRECT_VAULT_TOOL_NAMES,
  PELAGO_DIRECT_VAULT_TOOLS,
  PELAGO_DIRECT_WEB_TOOL_NAMES,
  PELAGO_DIRECT_WEB_TOOLS
} from './index'
import {
  PELAGO_DIRECT_COLLAB_TOOL_NAMES,
  PELAGO_DIRECT_COLLAB_TOOLS,
  selectDirectCollabToolsForSession
} from '../pelago-direct/pelago-direct-collab-tool-defs'
import {
  buildCompactIrTool,
  classifyCompactToolCategory,
  COMPACT_CATEGORY_SYNONYMS
} from '../pelago-direct/pelago-direct-compact-tool-catalog'
import { matchesDirectToolKeyword } from '../pelago-direct/pelago-direct-compact-tool-keywords'
import { createCompactToolController } from '../pelago-direct/pelago-direct-compact-tools'
import {
  HIGH_RISK_TOOL_PARAMETERS,
  NO_FUZZY_TOOL_TARGETS,
  resolveDirectToolName,
  SAFE_ARG_KEY_ALIASES,
  SAFE_TOOL_NAME_ALIASES
} from '../pelago-direct/pelago-direct-tool-aliases'
import {
  PELAGO_DIRECT_TOOL_NAMES,
  PELAGO_DIRECT_TOOLS
} from '../pelago-direct/pelago-direct-tool-definitions'
import { BUILTIN_DIRECT_TOOL_DESCRIPTORS } from '../pelago-direct/pelago-direct-tool-descriptors'
import { toolsForDirectMode } from '../pelago-direct/pelago-direct-tool-policy'
import { defaultDirectToolRegistry } from '../pelago-direct/pelago-direct-tool-registry'

type SimpleTranslate = (key: string, fallback: string) => string

type PelagoToolWordsModule = {
  pelagoToolWords: (toolName: string, t: SimpleTranslate) => string | null
}

type PelagoApprovalCopyModule = {
  APPROVAL_EFFECT_COPY: Record<string, string>
  MATTER_EFFECT_COPY: Record<string, string>
  approvalRequestLabel: (record: PelagoApprovalRequestInput, t: SimpleTranslate) => string | null
}

const SNAPSHOT_PATH = path.resolve(import.meta.dirname, 'tool-tables-snapshot.json')
const LOCALES: readonly PelagoDigestLocale[] = ['en', 'zh', 'zh-Hant']

const EXTRA_ROW_WORDS = [
  'read',
  'search',
  'list',
  'exec',
  'local_shell',
  'diff',
  'glob',
  'task',
  'agent',
  'subagent',
  'webfetch',
  'todowrite',
  'update_plan',
  'web search',
  'websearch'
] as const

const KEYWORD_PROBES = [
  'undo',
  'revert',
  'restore',
  'rollback',
  'word',
  'docx',
  'password',
  'edit',
  'modify',
  'resize',
  'excel',
  'xlsx',
  'xls',
  'openpyxl',
  'spreadsheet',
  'workbook',
  'powerpoint',
  'pptx',
  'ppt',
  'slides',
  '\u64a4\u9500',
  '\u6587\u6863',
  '\u6587\u6a94',
  '\u6587\u4ef6\u6a94',
  '\u4fee\u6539\u6587\u6863',
  '\u8868\u683c',
  '\u7535\u5b50\u8868',
  '\u5e7b\u706f\u7247',
  '\u6f14\u793a\u6587\u7a3f'
] as const

function readLocaleCatalog(locale: PelagoDigestLocale): {
  pelago: { toolWords: Record<string, string> }
  ztc: { org: { approvalAsk: Record<string, string>; approvalEffect: Record<string, string> } }
} {
  const filePath = path.resolve(import.meta.dirname, `../../shared/i18n/pelago-${locale}.json`)
  return JSON.parse(readFileSync(filePath, 'utf8')) as {
    pelago: { toolWords: Record<string, string> }
    ztc: { org: { approvalAsk: Record<string, string>; approvalEffect: Record<string, string> } }
  }
}

function makeBot(id: string, role: 'chief' | 'lead' | 'member', managerBotId?: string): Bot {
  return {
    id,
    name: id,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `sess-${id}`,
    org: { role, ...(managerBotId ? { managerBotId } : {}) },
    createdAt: 1,
    updatedAt: 1
  }
}

function sampleLineInputs(toolName: string): readonly Record<string, unknown>[] {
  switch (toolName) {
    case 'vault_http_request':
      return [
        { credential_ref: 'crm', url: 'https://api.example.com/v1/deals?token=x', method: 'GET' },
        {
          credential_ref: 'crm',
          url: 'https://api.example.com/v1/files',
          method: 'post',
          upload_files: [{ field_name: 'file', path: 'report.pdf' }],
          save_response_to: 'out.pdf'
        },
        { url: 'https://api.example.com/' }
      ]
    case 'server_run':
      return [{ server: 'build-box', command: 'df -h /srv' }]
    case 'server_copy':
      return [{ server: 'build-box', direction: 'to_server', from: 'report.csv', to: '/srv/in/' }]
    case 'create_document':
      return [{ path: 'deliverables/q4-report.docx', markdown: '# Report' }]
    case 'web_search':
      return [{ query: 'coffee prices 2026' }]
    case 'web_fetch':
      return [{ url: 'https://example.com/report' }]
    case 'delegation_dispatch':
      return [
        { to_bot: 'analyst', title: 'Review Q4 numbers', body: 'Check totals' },
        { description: 'Review Q4 numbers' }
      ]
    case 'im_send_file':
      return [
        { path: 'deliverables/summary.pdf', channel: 'feishu' },
        { path: 'deliverables/summary.pdf', channel: 'telegram' },
        { path: 'deliverables/summary.pdf' }
      ]
    case 'a2a_delegate':
      return [{ peer_id: 'partner-1', skill_id: 'summarize', prompt: 'Summarize' }]
    case 'browser_open':
      return [{ url: 'https://example.com/dashboard' }]
    case 'browser_click':
      return [{ ref: 'e4' }]
    case 'browser_type':
      return [{ ref: 'e2', value: 'hello' }]
    case 'browser_scroll':
      return [{ direction: 'down' }, { ref: 'e12' }]
    case 'browser_screenshot':
      return [{ label: 'Summary chart' }, {}]
    case 'run_shell':
      return [{ command: 'git status' }]
    default:
      return [{ path: 'docs/report.md', query: 'sample', url: 'https://example.com/a' }]
  }
}

function runArgsFromFileSample(tool: (typeof PELAGO_EMPLOYEE_TOOLS)[number], text: string) {
  try {
    return { ok: true as const, value: argsFromFile(tool, text) }
  } catch (error) {
    const words = error instanceof Error ? error.message : String(error)
    // What follows are the words of the JSON parser, which Node and Bun put differently.
    return { ok: false as const, error: words.replace(/(is not valid JSON): [\s\S]*$/, '$1') }
  }
}

async function buildSnapshot() {
  const toolWordsPath = '../../renderer/src/components/native-chat/tools/runs/pelago-tool-words'
  const approvalCopyPath = '../../renderer/src/components/pelago-org/pelago-approval-copy'
  const { pelagoToolWords } = await vi.importActual<PelagoToolWordsModule>(toolWordsPath)
  const { APPROVAL_EFFECT_COPY, MATTER_EFFECT_COPY, approvalRequestLabel } =
    await vi.importActual<PelagoApprovalCopyModule>(approvalCopyPath)

  const catalogs = {
    en: readLocaleCatalog('en'),
    zh: readLocaleCatalog('zh'),
    'zh-Hant': readLocaleCatalog('zh-Hant')
  }

  const allModelTools = [
    ...PELAGO_DIRECT_TOOLS,
    ...PELAGO_DIRECT_WEB_TOOLS,
    ...PELAGO_DIRECT_BROWSER_TOOLS,
    ...PELAGO_DIRECT_VAULT_TOOLS,
    ...PELAGO_DIRECT_COLLAB_TOOLS
  ]

  const allKnownToolNames = [
    ...new Set([
      ...allModelTools.map((tool) => tool.name),
      ...PELAGO_DIRECT_TOOL_NAMES,
      ...BUILTIN_DIRECT_TOOL_DESCRIPTORS.map((descriptor) => descriptor.name),
      ...PELAGO_EMPLOYEE_TOOLS,
      ...Object.keys(PELAGO_NATIVE_TOOL_COMMANDS),
      ...Object.keys(TOOL_COUNTERPARTS),
      ...EXTRA_ROW_WORDS
    ])
  ]

  const compactController = createCompactToolController(allModelTools)
  const chief = makeBot('chief', 'chief')
  const lead = makeBot('lead', 'lead', 'chief')
  const member = makeBot('member', 'member', 'lead')

  const approvalSamples: readonly PelagoApprovalRequestInput[] = [
    { action: 'exec.file_write', targetId: 'report.docx', payloadJson: JSON.stringify({ toolName: 'create_document' }) },
    { action: 'exec.file_write', targetId: 'scripts/build.sh', payloadJson: JSON.stringify({ impactSummary: 'Modifying build, test, or hook scripts may run later.' }) },
    { action: 'exec.file_delete', targetId: 'old.txt', payloadJson: JSON.stringify({ toolName: 'delete_file' }) },
    { action: 'exec.web_access', targetId: 'coffee prices', payloadJson: JSON.stringify({ toolName: 'web_search' }) },
    { action: 'exec.vault_proxy', targetId: 'crm@api.example.com', payloadJson: JSON.stringify({ toolName: 'vault_http_request' }) },
    { action: 'exec.vault_proxy', targetId: 'secret_read:.env', payloadJson: JSON.stringify({ toolName: 'read_file' }) },
    { action: 'exec.server', targetId: 'build-box', payloadJson: JSON.stringify({ toolName: 'server_run' }) },
    { action: 'exec.server', targetId: 'build-box', payloadJson: JSON.stringify({ toolName: 'server_copy' }) },
    { action: 'exec.mcp_tool', targetId: 'summary.pdf', payloadJson: JSON.stringify({ toolName: 'im_send_file' }) },
    { action: 'exec.shell', targetId: 'repo', payloadJson: JSON.stringify({ toolName: 'code_task_start' }) },
    { action: 'exec.shell', targetId: 'cmd', payloadJson: JSON.stringify({ toolName: 'run_shell' }) },
    { action: 'exec.browser_action', targetId: 'example.com', payloadJson: JSON.stringify({ toolName: 'browser_click' }) },
    { action: 'exec.a2a_invoke', targetId: 'partner-1', payloadJson: JSON.stringify({ toolName: 'a2a_delegate' }) },
    { action: 'company_tool.save', targetId: 'demo', payloadJson: null },
    { action: 'approval.matter_request', targetId: 'web', payloadJson: JSON.stringify({ boundary: 'outside_tool' }) },
    { action: 'approval.matter_request', targetId: 'gate', payloadJson: JSON.stringify({ boundary: 'skip_step' }) }
  ]

  const captureTranslate = (): { t: SimpleTranslate; captured: () => { key: string; defaultValue: string } | null } => {
    let hit: { key: string; defaultValue: string } | null = null
    return {
      t: (key: string, defaultValue: string) => {
        hit = { key, defaultValue }
        return defaultValue
      },
      captured: () => hit
    }
  }

  const promotedSamples = [
    ['run_shell', { command: 'npm test' }],
    ['server_run', { server: 'build-box', command: 'df -h' }],
    ['server_copy', { server: 'build-box', from: 'a.csv', to: '/srv/a.csv' }],
    ['delegation_dispatch', { to_bot: 'analyst', title: 'Q4 audit' }],
    ['a2a_delegate', { peer_id: 'partner-1', prompt: 'Summarize' }],
    ['web_search', { query: 'coffee prices' }],
    ['web_fetch', { url: 'https://example.com/report' }],
    ['vault_http_request', { credential_ref: 'crm', url: 'https://api.example.com/deals' }],
    ['pipeline_run', { pipeline_id: 'daily-brief' }],
    ['teammate_send', { to_bot: 'Ben', body: 'Status?' }],
    ['code_task_start', { title: 'Fix parser' }],
    ['extract_grounded', { file_path: 'notes.md' }]
  ] as const

  const fromSamples = {
    markdown: '# Title\n\nBody text',
    jsonObject: '{"credential_ref":"crm","url":"https://api.example.com","server":"box","command":"uptime","changes":[{"replace":"a","with":"b"}],"sheets":[{"name":"S1","rows":[["A",1]]}]}',
    jsonArray: '[{"replace":"a","with":"b"}]',
    urlLines: ' https://example.com/path?a=1&b=2 \nsecond line',
    invalidJson: 'not-json'
  }

  return {
    modelDefinitions: {
      full: {
        directToolNames: [...PELAGO_DIRECT_TOOL_NAMES],
        directTools: PELAGO_DIRECT_TOOLS,
        officeToolNames: [...PELAGO_DIRECT_OFFICE_TOOL_NAMES],
        officeTools: PELAGO_DIRECT_OFFICE_TOOLS,
        webToolNames: [...PELAGO_DIRECT_WEB_TOOL_NAMES],
        webTools: PELAGO_DIRECT_WEB_TOOLS,
        browserToolNames: [...PELAGO_CONTROLLED_BROWSER_TOOL_NAMES],
        browserTools: PELAGO_DIRECT_BROWSER_TOOLS,
        vaultToolNames: [...PELAGO_DIRECT_VAULT_TOOL_NAMES],
        vaultTools: PELAGO_DIRECT_VAULT_TOOLS,
        serverToolNames: [...PELAGO_DIRECT_SERVER_TOOL_NAMES],
        serverTools: PELAGO_DIRECT_SERVER_TOOLS,
        collabToolNames: [...PELAGO_DIRECT_COLLAB_TOOL_NAMES],
        collabTools: PELAGO_DIRECT_COLLAB_TOOLS
      },
      compact: {
        byTool: allModelTools.map((tool) => ({
          name: tool.name,
          category: classifyCompactToolCategory(tool.name),
          compactTool: buildCompactIrTool(tool)
        })),
        categorySynonyms: Object.entries(COMPACT_CATEGORY_SYNONYMS),
        initialController: {
          initialToolCount: compactController.initialToolCount,
          totalAuthorizedToolCount: compactController.totalAuthorizedToolCount,
          initialDeferredCategories: compactController.getInitialDeferredCategories(),
          activeTools: compactController.getActiveTools()
        },
        keywordMatches: allModelTools
          .map((tool) => [
            tool.name,
            KEYWORD_PROBES.filter((probe) => matchesDirectToolKeyword(tool.name, probe))
          ] as const)
          .filter(([, hits]) => hits.length > 0)
      },
      modeSelections: {
        directDefault: toolsForDirectMode(null, 'default', [], PELAGO_DIRECT_COLLAB_TOOLS, true, true, true).map((t) => t.name),
        directPlan: toolsForDirectMode(null, 'plan', [], PELAGO_DIRECT_COLLAB_TOOLS, true, true, true).map((t) => t.name),
        directAsk: toolsForDirectMode(null, 'ask', [], PELAGO_DIRECT_COLLAB_TOOLS, true, true, true).map((t) => t.name),
        directLookAround: toolsForDirectMode('look-around', 'default', [], PELAGO_DIRECT_COLLAB_TOOLS, true, true, true).map((t) => t.name),
        collabChiefDefault: selectDirectCollabToolsForSession({
          bot: chief, isBotHomeSession: true, actsForOwner: true, hasCollabServices: true,
          policy: 'balanced', readOnlyMode: null, interactionMode: 'default', hasChatApp: true, hasSubordinates: true
        }).map((t) => t.name),
        collabLeadDefault: selectDirectCollabToolsForSession({
          bot: lead, isBotHomeSession: true, actsForOwner: true, hasCollabServices: true,
          policy: 'balanced', readOnlyMode: null, interactionMode: 'default', hasChatApp: true, hasSubordinates: true
        }).map((t) => t.name),
        collabMemberDefault: selectDirectCollabToolsForSession({
          bot: member, isBotHomeSession: true, actsForOwner: true, hasCollabServices: true,
          policy: 'balanced', readOnlyMode: null, interactionMode: 'default', hasChatApp: true, hasSubordinates: false
        }).map((t) => t.name),
        collabChiefPlan: selectDirectCollabToolsForSession({
          bot: chief, isBotHomeSession: true, actsForOwner: true, hasCollabServices: true,
          policy: 'balanced', readOnlyMode: null, interactionMode: 'plan', hasChatApp: true, hasSubordinates: true
        }).map((t) => t.name)
      }
    },
    descriptors: {
      builtin: BUILTIN_DIRECT_TOOL_DESCRIPTORS,
      registryList: defaultDirectToolRegistry.list()
    },
    aliases: {
      safeToolNameAliases: Object.entries(SAFE_TOOL_NAME_ALIASES),
      noFuzzyToolTargets: [...NO_FUZZY_TOOL_TARGETS],
      safeArgKeyAliases: Object.entries(SAFE_ARG_KEY_ALIASES),
      highRiskToolParameters: [...HIGH_RISK_TOOL_PARAMETERS]
    },
    nativeToolCommands: {
      entries: Object.entries(PELAGO_NATIVE_TOOL_COMMANDS),
      toolCounterparts: Object.entries(TOOL_COUNTERPARTS)
    },
    cliCommandTiers: {
      tiers: Object.entries(PELAGO_CLI_COMMAND_TIERS),
      aliases: Object.entries(PELAGO_CLI_COMMAND_ALIASES),
      groups: [...PELAGO_CLI_COMMAND_GROUPS]
    },
    icons: {
      iconByCategory: Object.entries(NATIVE_CHAT_TOOL_ICON_NAMES),
      byTool: allKnownToolNames.map((name) => [
        name,
        { category: nativeChatToolCategory(name), icon: nativeChatToolIconName(name) }
      ])
    },
    activityWords: {
      copy: Object.entries(NATIVE_CHAT_TOOL_ACTIVITY_COPY),
      commandToolNames: [...COMMAND_TOOL_NAMES],
      latestLabelByTool: allKnownToolNames.map((name) => [
        name,
        {
          emptyInput: describeLatestToolCall({ type: 'tool-call', name, input: undefined, state: 'running' }),
          jsonInput: describeLatestToolCall({ type: 'tool-call', name, input: { a: 1 }, state: 'running' })
        }
      ])
    },
    lineLabels: {
      verbCopy: Object.entries(NATIVE_CHAT_TOOL_ROW_VERB_COPY),
      byTool: allKnownToolNames.map((name) => [
        name,
        sampleLineInputs(name).map((input) => ({
          input,
          running: nativeChatToolLineLabel({ type: 'tool-call', name, input, state: 'running' } satisfies NativeChatToolCallBlock),
          completed: nativeChatToolLineLabel({ type: 'tool-call', name, input, state: 'completed' } satisfies NativeChatToolCallBlock),
          failed: nativeChatToolLineLabel({ type: 'tool-call', name, input, state: 'failed' } satisfies NativeChatToolCallBlock)
        }))
      ])
    },
    trilingualToolWords: {
      byTool: allKnownToolNames.map((name) => {
        const cap = captureTranslate()
        const resolved = pelagoToolWords(name, cap.t)
        const hit = cap.captured()
        const shortKey = hit?.key.replace('pelago.toolWords.', '') ?? null
        return [
          name,
          resolved === null || !hit || !shortKey
            ? null
            : {
                key: hit.key,
                defaultValue: hit.defaultValue,
                en: catalogs.en.pelago.toolWords[shortKey] ?? null,
                zh: catalogs.zh.pelago.toolWords[shortKey] ?? null,
                'zh-Hant': catalogs['zh-Hant'].pelago.toolWords[shortKey] ?? null
              }
        ]
      }),
      catalogToolWords: {
        en: Object.entries(catalogs.en.pelago.toolWords),
        zh: Object.entries(catalogs.zh.pelago.toolWords),
        'zh-Hant': Object.entries(catalogs['zh-Hant'].pelago.toolWords)
      }
    },
    delegationActivity: {
      progressCopy: DELEGATION_PROGRESS_COPY,
      byDirectTool: allKnownToolNames.map((name) => [
        name,
        Object.fromEntries(
          LOCALES.map((locale) => [
            locale,
            {
              plain: describeJournalToolActivity(
                { kind: 'tool-call', name, input: {}, state: 'running', observedAt: 1 },
                locale
              ),
              withFile: describeJournalToolActivity(
                {
                  kind: 'tool-call',
                  name,
                  input: { path: 'report.docx' },
                  state: 'running',
                  observedAt: 1
                },
                locale
              )
            }
          ])
        )
      ]),
      byNativeCliCommand: Object.entries(PELAGO_NATIVE_TOOL_COMMANDS).map(([tool, cmd]) => [
        tool,
        cmd,
        Object.fromEntries(
          LOCALES.map((locale) => [
            locale,
            {
              plain: describeJournalToolActivity(
                {
                  kind: 'tool-call',
                  name: 'run_shell',
                  input: { command: `pelago ${cmd}` },
                  state: 'running',
                  observedAt: 1
                },
                locale
              ),
              withFile: describeJournalToolActivity(
                {
                  kind: 'tool-call',
                  name: 'run_shell',
                  input: { command: `pelago ${cmd} --file report.docx` },
                  state: 'running',
                  observedAt: 1
                },
                locale
              )
            }
          ])
        )
      ])
    },
    backgroundPromotion: {
      promotableByTool: allKnownToolNames.map((name) => [name, isPromotableDirectTool(name)]),
      sampleLabels: promotedSamples.map(([name, args]) => [
        name,
        buildPromotedJobLabel(name, args, [])
      ])
    },
    approvals: {
      requestKinds: [...PELAGO_APPROVAL_REQUEST_KINDS],
      askCopy: Object.entries(PELAGO_APPROVAL_ASK_COPY),
      effectCopy: Object.entries(APPROVAL_EFFECT_COPY),
      matterEffectCopy: Object.entries(MATTER_EFFECT_COPY),
      boundaries: {
        names: [...PELAGO_APPROVAL_BOUNDARIES],
        singleAsk: [...PELAGO_SINGLE_ASK_BOUNDARIES],
        actionKinds: [...PELAGO_BOUNDARY_ACTION_KINDS],
        headlineCopy: Object.entries(PELAGO_BOUNDARY_HEADLINE_COPY),
        headlineWords: Object.entries(BOUNDARY_HEADLINE_WORDS),
        sheetWords: Object.entries(BOUNDARY_SHEET_WORDS),
        actionKeys: Object.entries(BOUNDARY_ACTION_KEYS)
      },
      requestKindSamples: approvalSamples.map((sample) => {
        const cap = captureTranslate()
        const label = approvalRequestLabel(sample, cap.t)
        return {
          sample,
          kind: pelagoApprovalRequestKind(sample),
          label,
          labelKey: cap.captured()?.key ?? null
        }
      }),
      catalogApprovalAsk: {
        en: Object.entries(catalogs.en.ztc.org.approvalAsk),
        zh: Object.entries(catalogs.zh.ztc.org.approvalAsk),
        'zh-Hant': Object.entries(catalogs['zh-Hant'].ztc.org.approvalAsk)
      },
      catalogApprovalEffect: {
        en: Object.entries(catalogs.en.ztc.org.approvalEffect),
        zh: Object.entries(catalogs.zh.ztc.org.approvalEffect),
        'zh-Hant': Object.entries(catalogs['zh-Hant'].ztc.org.approvalEffect)
      }
    },
    argsFromFile: PELAGO_EMPLOYEE_TOOLS.map((tool) => [
      tool,
      {
        markdown: runArgsFromFileSample(tool, fromSamples.markdown),
        jsonObject: runArgsFromFileSample(tool, fromSamples.jsonObject),
        jsonArray: runArgsFromFileSample(tool, fromSamples.jsonArray),
        urlLines: runArgsFromFileSample(tool, fromSamples.urlLines),
        invalidJson: runArgsFromFileSample(tool, fromSamples.invalidJson)
      }
    ]),
    employeeTools: {
      tools: [...PELAGO_EMPLOYEE_TOOLS],
      cliCommandSpecs: PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS
    }
  }
}

const ROUND2_SNAPSHOT_PATH = path.resolve(import.meta.dirname, 'tool-tables-snapshot-round2.json')

const ROUND2_EXTRA_KEYWORD_PROBES = [
  '\u64a4\u56de',
  '\u6062\u590d',
  '\u8fd8\u539f',
  '\u56de\u9000',
  '\u6539\u6587\u6863',
  '\u6539\u56fe\u7247',
  '\u96fb\u5b50\u8868',
  '\u8a66\u7b97\u8868',
  '\u6539\u8868',
  '\u7f16\u8f91\u8868\u683c',
  '\u4fee\u6539\u8868\u683c',
  '\u7c21\u5831',
  '\u6295\u5f71\u7247',
  '\u6539\u5e7b\u706f\u7247',
  '\u4fee\u6539\u5e7b\u706f\u7247',
  '\u4fee\u6539ppt',
  '\u6539ppt',
  'wording',
  'excelerate'
] as const

const ROUND2_LINE_LABEL_EDGE_CASES: readonly (readonly [string, readonly Record<string, unknown>[]])[] = [
  ['web_fetch', [{}, { url: 'http://example.com/a?x=1' }]],
  ['browser_open', [{}, { url: 'http://example.com/p#h' }]],
  ['browser_snapshot', [{}]],
  ['browser_click', [{}, { ref: '' }]],
  ['browser_type', [{ value: 'hello' }, { ref: '', value: 'hello' }]],
  ['browser_scroll', [{}, { direction: 'up', ref: 'e12' }, { direction: 'top' }]],
  ['browser_screenshot', [{ label: '' }]]
]

const ROUND2_ALIAS_PROBES = [
  'read', 'viewfile', 'openfile', 'getfile', 'showfile', 'cat',
  'editdocx', 'editword', 'editworddocument', 'modifydocx', 'modifyword',
  'createexcel', 'createxlsx', 'createworkbook',
  'editexcel', 'editxlsx', 'editworkbook', 'modifyexcel', 'modifyspreadsheet', 'updatespreadsheet', 'updateexcel',
  'editpptx', 'editppt', 'editpowerpoint', 'editslides', 'modifypptx', 'modifypresentation', 'updatepresentation',
  'fetch', 'fetchurl'
] as const

function buildRound2SupplementalSnapshot() {
  const allTools = [
    ...PELAGO_DIRECT_TOOLS,
    ...PELAGO_DIRECT_WEB_TOOLS,
    ...PELAGO_DIRECT_BROWSER_TOOLS,
    ...PELAGO_DIRECT_VAULT_TOOLS,
    ...PELAGO_DIRECT_COLLAB_TOOLS
  ]
  const predicateInputs = [
    'web_search', 'web_fetch',
    'browser_open', 'browser_snapshot', 'browser_click', 'browser_type', 'browser_scroll', 'browser_screenshot',
    'read_file', 'unknown_tool'
  ]
  return {
    standaloneDefs: {
      readFileTool: PELAGO_DIRECT_READ_FILE_TOOL,
      undoFileTool: PELAGO_DIRECT_UNDO_FILE_TOOL,
      referenceTool: PELAGO_DIRECT_REFERENCE_TOOL,
      presentationTools: PELAGO_DIRECT_PRESENTATION_TOOLS
    },
    groupPredicates: predicateInputs.map((name) => ({
      name,
      isWeb: isPelagoDirectWebToolName(name),
      isBrowser: isPelagoControlledBrowserToolName(name),
      isBrowserMutating: isPelagoControlledBrowserMutatingTool(name)
    })),
    extraKeywordMatches: allTools
      .map((tool) => [
        tool.name,
        ROUND2_EXTRA_KEYWORD_PROBES.filter((probe) => matchesDirectToolKeyword(tool.name, probe))
      ] as const)
      .filter(([, hits]) => hits.length > 0),
    lineLabelEdgeCases: ROUND2_LINE_LABEL_EDGE_CASES.map(([name, inputs]) => [
      name,
      inputs.map((input) => ({
        input,
        running: nativeChatToolLineLabel({ type: 'tool-call', name, input, state: 'running' } satisfies NativeChatToolCallBlock),
        completed: nativeChatToolLineLabel({ type: 'tool-call', name, input, state: 'completed' } satisfies NativeChatToolCallBlock),
        failed: nativeChatToolLineLabel({ type: 'tool-call', name, input, state: 'failed' } satisfies NativeChatToolCallBlock)
      }))
    ]),
    argsFromFileEdgeCases: {
      edit_spreadsheet_allowRefTrue: runArgsFromFileSample(
        'edit_spreadsheet',
        '{"changes":[{"cell":"A1","value":1}],"allow_ref_errors":true}'
      ),
      edit_spreadsheet_allowRefFalse: runArgsFromFileSample(
        'edit_spreadsheet',
        '{"changes":[{"cell":"A1","value":1}],"allow_ref_errors":false}'
      ),
      generate_presentation_withSpecKey: runArgsFromFileSample(
        'generate_presentation',
        '{"spec":{"title":"Q4"},"strict_grounding":false}'
      ),
      browser_type_rawSpaces: runArgsFromFileSample('browser_type', '  keep spaces\nline 2  '),
      draft_email_rawSpaces: runArgsFromFileSample('draft_email', '  keep spaces\nline 2  '),
      web_fetch_firstLine: runArgsFromFileSample('web_fetch', '  https://example.com/first  \nhttps://ignored.example'),
      browser_open_firstLine: runArgsFromFileSample('browser_open', '  https://example.com/first  \nhttps://ignored.example')
    },
    aliasResolution: ROUND2_ALIAS_PROBES.map((probe) => [
      probe,
      resolveDirectToolName(probe, allTools)
    ])
  }
}

describe('tool tables byte-for-byte snapshot', () => {
  it('matches the pre-migration baseline JSON verbatim (order included)', async () => {
    const actualJson = `${JSON.stringify(await buildSnapshot(), null, 2)}\n`
    if (process.env.UPDATE_TOOL_TABLES_SNAPSHOT === '1') {
      writeFileSync(SNAPSHOT_PATH, actualJson, 'utf8')
      return
    }
    const expectedJson = readFileSync(SNAPSHOT_PATH, 'utf8').replace(/\r\n/g, '\n')
    expect(actualJson).toBe(expectedJson)
  })

  it('matches the round-2 supplemental baseline JSON verbatim', () => {
    const actualJson = `${JSON.stringify(buildRound2SupplementalSnapshot(), null, 2)}\n`
    if (process.env.UPDATE_ROUND2_SNAPSHOT === '1') {
      writeFileSync(ROUND2_SNAPSHOT_PATH, actualJson, 'utf8')
      return
    }
    const expectedJson = readFileSync(ROUND2_SNAPSHOT_PATH, 'utf8').replace(/\r\n/g, '\n')
    expect(actualJson).toBe(expectedJson)
  })
})
