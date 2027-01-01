import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { NativeChatToolCallBlock } from '../../shared/native-chat/native-chat-types'
import { nativeChatToolLineLabel } from '../../shared/native-chat/tools/native-chat-tool-line-label'
import type { PelagoEmployeeTool } from '../../shared/ztc-bots/pelago-employee-tool-contract'
import { argsFromFile } from '../employee-actions/employee-native-tool-run'
import { buildPromotedJobLabel } from '../pelago-direct/pelago-direct-background-promotion-format'
import {
  isPelagoDirectCollabToolName,
  isReadOnlyDirectCollabToolName,
  selectDirectCollabToolsForSession
} from '../pelago-direct/pelago-direct-collab-tool-defs'
import {
  isPelagoDirectA2aToolName,
  isPelagoDirectVaultProxyToolName,
  isPelagoDirectVaultToolName,
  isServerToolName,
  PELAGO_DIRECT_A2A_TOOL_NAMES,
  PELAGO_DIRECT_A2A_TOOLS,
  PELAGO_DIRECT_APPROVAL_REQUEST_TOOL,
  SERVER_RUN_DEFAULT_SECONDS,
  SERVER_RUN_MAX_SECONDS
} from './index'

const ROUND3_SNAPSHOT_PATH = path.resolve(import.meta.dirname, 'tool-tables-snapshot-round3.json')

const ROUND3_PREDICATE_INPUTS = [
  'vault_list_credentials',
  'vault_http_request',
  'server_run',
  'server_copy',
  'a2a_list_peers',
  'a2a_delegate',
  'approval_decide',
  'approval_request',
  'im_send_file',
  'company_tool_add',
  'company_overview',
  'run_history',
  'automation_emergency_stop',
  'unknown_tool'
] as const

const ROUND3_LINE_LABEL_EDGE_CASES: readonly (readonly [string, readonly unknown[]])[] = [
  [
    'a2a_delegate',
    [
      { peer_id: 'partner-1' },
      { peer_id: '  partner-1  ', skill_id: '   ' },
      {},
      '{"peer_id":"partner-1"}'
    ]
  ],
  ['a2a_list_peers', [{}, { refresh_peer_id: 'partner-1' }]],
  [
    'server_copy',
    [
      {},
      {
        server: 'build-box',
        direction: 'from_server',
        from: '/srv/out/report-2026.csv',
        to: 'downloads/'
      }
    ]
  ],
  ['vault_list_credentials', [{}]],
  [
    'im_send_file',
    [
      { path: 'C:\\reports\\Q4.pdf', channel: 'feishu' },
      { path: '', channel: 'telegram' },
      {},
      { path: 'report.pdf', channel: 'slack' },
      { path: 'report.pdf', channel: 'constructor' }
    ]
  ],
  ['approval_decide', [{ proposal_id: 'P-1', decision: 'approve' }]],
  ['approval_request', [{ kind: 'skip-step', what: 'review', why: 'urgent' }]],
  ['company_tool_add', [{ draft: { kind: 'computer', name: 'box' } }]],
  ['company_overview', [{}]],
  ['run_history', [{ time_range: 'today' }]],
  ['automation_emergency_stop', [{ action: 'status' }]]
]

const ROUND3_NO_FROM_FILE_TOOLS: readonly PelagoEmployeeTool[] = [
  'approval_decide',
  'approval_request',
  'im_send_file',
  'vault_list_credentials',
  'company_overview',
  'run_history',
  'automation_emergency_stop'
]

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

function runArgsFromFileSample(tool: PelagoEmployeeTool, text: string) {
  try {
    return { ok: true as const, value: argsFromFile(tool, text) }
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : String(error) }
  }
}

function buildRound3SupplementalSnapshot() {
  const chief = makeBot('chief', 'chief')
  const lead = makeBot('lead', 'lead', 'chief')
  const member = makeBot('member', 'member', 'lead')

  return {
    standaloneDefs: {
      a2aToolNames: [...PELAGO_DIRECT_A2A_TOOL_NAMES],
      a2aTools: PELAGO_DIRECT_A2A_TOOLS,
      approvalRequestTool: PELAGO_DIRECT_APPROVAL_REQUEST_TOOL,
      serverRunSeconds: {
        default: SERVER_RUN_DEFAULT_SECONDS,
        max: SERVER_RUN_MAX_SECONDS
      }
    },
    groupPredicates: ROUND3_PREDICATE_INPUTS.map((name) => ({
      name,
      isVault: isPelagoDirectVaultToolName(name),
      isVaultProxy: isPelagoDirectVaultProxyToolName(name),
      isServer: isServerToolName(name),
      isA2a: isPelagoDirectA2aToolName(name),
      isCollab: isPelagoDirectCollabToolName(name),
      isReadOnlyCollab: isReadOnlyDirectCollabToolName(name)
    })),
    collabSessionSelections: {
      boundPersonaDefault: selectDirectCollabToolsForSession({
        bot: member,
        isBotHomeSession: false,
        hasBoundPersona: true,
        actsForOwner: true,
        hasCollabServices: true,
        policy: 'balanced',
        readOnlyMode: null,
        interactionMode: 'default'
      }).map((t) => t.name),
      boundPersonaPlan: selectDirectCollabToolsForSession({
        bot: member,
        isBotHomeSession: false,
        hasBoundPersona: true,
        actsForOwner: true,
        hasCollabServices: true,
        policy: 'balanced',
        readOnlyMode: null,
        interactionMode: 'plan'
      }).map((t) => t.name),
      chiefNoChatApp: selectDirectCollabToolsForSession({
        bot: chief,
        isBotHomeSession: true,
        actsForOwner: true,
        hasCollabServices: true,
        policy: 'balanced',
        readOnlyMode: null,
        interactionMode: 'default',
        hasChatApp: false,
        hasSubordinates: true
      }).map((t) => t.name),
      leadNoSubordinates: selectDirectCollabToolsForSession({
        bot: lead,
        isBotHomeSession: true,
        actsForOwner: true,
        hasCollabServices: true,
        policy: 'balanced',
        readOnlyMode: null,
        interactionMode: 'default',
        hasChatApp: true,
        hasSubordinates: false
      }).map((t) => t.name),
      leadWithSubordinates: selectDirectCollabToolsForSession({
        bot: lead,
        isBotHomeSession: true,
        actsForOwner: true,
        hasCollabServices: true,
        policy: 'balanced',
        readOnlyMode: null,
        interactionMode: 'default',
        hasChatApp: true,
        hasSubordinates: true
      }).map((t) => t.name),
      chiefLookAround: selectDirectCollabToolsForSession({
        bot: chief,
        isBotHomeSession: true,
        actsForOwner: true,
        hasCollabServices: true,
        policy: 'balanced',
        readOnlyMode: 'look-around',
        interactionMode: 'default',
        hasChatApp: true,
        hasSubordinates: true
      }).map((t) => t.name),
      externalAutomationRun: selectDirectCollabToolsForSession({
        bot: member,
        isBotHomeSession: true,
        actsForOwner: false,
        hasCollabServices: true,
        policy: 'balanced',
        readOnlyMode: null,
        interactionMode: 'default',
        isAutomationRunSession: true
      }).map((t) => t.name)
    },
    lineLabelEdgeCases: ROUND3_LINE_LABEL_EDGE_CASES.map(([name, inputs]) => [
      name,
      inputs.map((input) => ({
        input,
        running: nativeChatToolLineLabel({
          type: 'tool-call',
          name,
          input,
          state: 'running'
        } satisfies NativeChatToolCallBlock),
        completed: nativeChatToolLineLabel({
          type: 'tool-call',
          name,
          input,
          state: 'completed'
        } satisfies NativeChatToolCallBlock),
        failed: nativeChatToolLineLabel({
          type: 'tool-call',
          name,
          input,
          state: 'failed'
        } satisfies NativeChatToolCallBlock)
      }))
    ]),
    argsFromFileEdgeCases: {
      a2a_delegate_rawSpaces: runArgsFromFileSample(
        'a2a_delegate',
        '  keep leading and trailing spaces\nline 2  '
      ),
      company_tool_add_wrappedDraft: runArgsFromFileSample(
        'company_tool_add',
        '{"draft":{"kind":"computer","name":"box"}}'
      ),
      company_tool_add_wrappedDraftWithExtra: runArgsFromFileSample(
        'company_tool_add',
        '{"draft":{"kind":"computer","name":"box"},"extra":1}'
      ),
      company_tool_add_unwrappedObject: runArgsFromFileSample(
        'company_tool_add',
        '{"kind":"computer","name":"box"}'
      ),
      company_tool_add_array: runArgsFromFileSample('company_tool_add', '[{"kind":"computer"}]'),
      server_copy_validObject: runArgsFromFileSample(
        'server_copy',
        '{"server":"box","direction":"from_server","from":"/srv/a.csv","to":"a.csv"}'
      ),
      server_copy_arrayRejected: runArgsFromFileSample('server_copy', '[{"server":"box"}]'),
      noFromFileTools: ROUND3_NO_FROM_FILE_TOOLS.map((tool) => [
        tool,
        runArgsFromFileSample(tool, 'sample')
      ])
    },
    promotedLabelEdgeCases: {
      a2a_delegate_peerAndPrompt: buildPromotedJobLabel(
        'a2a_delegate',
        { peer_id: 'partner-1', prompt: 'Summarize' },
        []
      ),
      a2a_delegate_promptOnly: buildPromotedJobLabel(
        'a2a_delegate',
        { prompt: 'Summarize without peer' },
        []
      ),
      a2a_delegate_peerOnly: buildPromotedJobLabel('a2a_delegate', { peer_id: 'partner-1' }, []),
      a2a_delegate_empty: buildPromotedJobLabel('a2a_delegate', {}, []),
      server_copy_withArgs: buildPromotedJobLabel(
        'server_copy',
        { server: 'build-box', from: 'a.csv', to: '/srv/a.csv' },
        []
      ),
      server_copy_empty: buildPromotedJobLabel('server_copy', {}, [])
    }
  }
}

describe('tool tables round-3 supplemental byte-for-byte snapshot', () => {
  it('matches the round-3 supplemental baseline JSON verbatim', () => {
    const actualJson = `${JSON.stringify(buildRound3SupplementalSnapshot(), null, 2)}\n`
    if (process.env.UPDATE_ROUND3_SNAPSHOT === '1') {
      writeFileSync(ROUND3_SNAPSHOT_PATH, actualJson, 'utf8')
      return
    }
    const expectedJson = readFileSync(ROUND3_SNAPSHOT_PATH, 'utf8').replace(/\r\n/g, '\n')
    expect(actualJson).toBe(expectedJson)
  })
})
