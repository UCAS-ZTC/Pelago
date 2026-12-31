import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { NativeChatToolCallBlock } from '../../shared/native-chat/native-chat-types'
import { nativeChatToolLineLabel } from '../../shared/native-chat/tools/native-chat-tool-line-label'
import type { PelagoDigestLocale } from '../../shared/ztc-bots/pelago-operating-digest-rpc'
import { describeJournalToolActivity } from '../bots/pelago-org/pelago-delegation-tool-activity'
import { buildPromotedJobLabel } from '../pelago-direct/pelago-direct-background-promotion-format'
import {
  isPelagoDirectCollabToolName,
  isReadOnlyDirectCollabToolName,
  PELAGO_DIRECT_COLLAB_TOOLS,
  selectDirectCollabToolsForSession
} from '../pelago-direct/pelago-direct-collab-tool-defs'
import {
  isPelagoDirectAutomationToolName,
  PELAGO_DIRECT_AUTOMATION_TOOL_NAMES,
  PELAGO_DIRECT_AUTOMATION_TOOLS
} from '../pelago-direct/pelago-direct-collab-tool-defs-automation'
import {
  isPelagoDirectDevAndArtifactToolName,
  PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_NAMES,
  PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS
} from '../pelago-direct/pelago-direct-collab-tool-defs-dev'
import {
  buildCompactIrTool,
  classifyCompactToolCategory
} from '../pelago-direct/pelago-direct-compact-tool-catalog'
import {
  isPelagoDirectSubordinateToolName,
  PELAGO_DIRECT_DASHBOARD_CARD_TOOL,
  PELAGO_DIRECT_QUESTION_TOOL_NAMES,
  PELAGO_DIRECT_QUESTION_TOOLS,
  PELAGO_DIRECT_SUBORDINATE_TOOL_NAMES,
  PELAGO_DIRECT_SUBORDINATE_TOOLS,
  PELAGO_DIRECT_TEAMMATE_TOOLS
} from './index'

const ROUND4_SNAPSHOT_PATH = path.resolve(import.meta.dirname, 'tool-tables-snapshot-round4.json')
const LOCALES: readonly PelagoDigestLocale[] = ['en', 'zh', 'zh-Hant']

const ROUND4_TARGET_TOOLS = [
  'delegation_report',
  'delegation_escalate',
  'delegation_action',
  'delegation_list',
  'delegation_ask',
  'delegation_answer',
  'delegation_progress',
  'teammate_send',
  'teammate_reply',
  'subordinate_inspect',
  'subordinate_write',
  'governance_matrix',
  'shared_memory_read',
  'shared_memory_write',
  'run_result',
  'workspace_list',
  'dashboard_card_upsert',
  'artifact_inspect'
] as const

const ROUND4_PREDICATE_INPUTS = [
  ...ROUND4_TARGET_TOOLS,
  'code_task_start',
  'code_branch_inspect',
  'automation_create',
  'unknown_tool'
] as const

const ROUND4_LINE_LABEL_SAMPLES: readonly (readonly [string, readonly Record<string, unknown>[]])[] =
  [
    ['delegation_report', [{ summary: 'Completed Q4 summary' }]],
    ['delegation_escalate', [{ reason: 'Missing vendor quote', severity: 'blocker' }]],
    ['delegation_action', [{ delegation_id: 'D-12', action: 'accept' }]],
    ['delegation_list', [{ active_only: true }]],
    ['delegation_ask', [{ question: 'Which currency?' }]],
    ['delegation_answer', [{ question_id: 'Q-7', text: 'USD' }]],
    ['delegation_progress', [{ note: 'Checking sales figures' }]],
    ['teammate_send', [{ to_bot: 'Ben', kind: 'question', body: 'Status?' }]],
    ['teammate_reply', [{ message_id: 'msg_1', body: 'Done.' }]],
    ['subordinate_inspect', [{ bot: 'analyst', include_memory: true }]],
    ['subordinate_write', [{ bot: 'analyst', target: 'soul', content: 'Updated.' }]],
    ['governance_matrix', [{}]],
    ['shared_memory_read', [{ scope: 'company', query: 'pricing' }]],
    ['shared_memory_write', [{ scope: 'company', text: 'Use USD.' }]],
    ['run_result', [{ result: 'done', summary: 'Sent daily report.' }]],
    ['workspace_list', [{ kind: 'repo' }]],
    ['dashboard_card_upsert', [{ card_id: 'q4-brief', title: 'Q4 Brief' }]],
    ['artifact_inspect', [{ action: 'get', artifact_id: 'art_1' }]]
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

function buildRound4SupplementalSnapshot() {
  const chief = makeBot('chief', 'chief')
  const member = makeBot('member', 'member', 'chief')
  const targetSet = new Set<string>(ROUND4_TARGET_TOOLS)
  const targetModelTools = PELAGO_DIRECT_COLLAB_TOOLS.filter((tool) => targetSet.has(tool.name))

  return {
    standaloneDefs: {
      questionToolNames: [...PELAGO_DIRECT_QUESTION_TOOL_NAMES],
      questionTools: PELAGO_DIRECT_QUESTION_TOOLS,
      teammateTools: PELAGO_DIRECT_TEAMMATE_TOOLS,
      subordinateToolNames: [...PELAGO_DIRECT_SUBORDINATE_TOOL_NAMES],
      subordinateTools: PELAGO_DIRECT_SUBORDINATE_TOOLS,
      dashboardCardTool: PELAGO_DIRECT_DASHBOARD_CARD_TOOL,
      devAndArtifactToolNames: [...PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_NAMES],
      devAndArtifactTools: PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS,
      automationToolNames: [...PELAGO_DIRECT_AUTOMATION_TOOL_NAMES],
      automationTools: PELAGO_DIRECT_AUTOMATION_TOOLS
    },
    groupPredicates: ROUND4_PREDICATE_INPUTS.map((name) => ({
      name,
      isCollab: isPelagoDirectCollabToolName(name),
      isReadOnlyCollab: isReadOnlyDirectCollabToolName(name),
      isSubordinate: isPelagoDirectSubordinateToolName(name),
      isDevAndArtifact: isPelagoDirectDevAndArtifactToolName(name),
      isAutomation: isPelagoDirectAutomationToolName(name)
    })),
    compactAndCategory: targetModelTools.map((tool) => ({
      name: tool.name,
      category: classifyCompactToolCategory(tool.name),
      compactTool: buildCompactIrTool(tool)
    })),
    collabAutomationRunSelection: {
      chiefAutomationRun: selectDirectCollabToolsForSession({
        bot: chief,
        isBotHomeSession: true,
        actsForOwner: true,
        hasCollabServices: true,
        policy: 'balanced',
        readOnlyMode: null,
        interactionMode: 'default',
        hasChatApp: true,
        hasSubordinates: true,
        isAutomationRunSession: true
      }).map((t) => t.name),
      memberAutomationRun: selectDirectCollabToolsForSession({
        bot: member,
        isBotHomeSession: true,
        actsForOwner: true,
        hasCollabServices: true,
        policy: 'balanced',
        readOnlyMode: null,
        interactionMode: 'default',
        hasChatApp: true,
        hasSubordinates: false,
        isAutomationRunSession: true
      }).map((t) => t.name),
      memberDefaultNoSubordinates: selectDirectCollabToolsForSession({
        bot: member,
        isBotHomeSession: true,
        actsForOwner: true,
        hasCollabServices: true,
        policy: 'balanced',
        readOnlyMode: null,
        interactionMode: 'default',
        hasChatApp: true,
        hasSubordinates: false,
        isAutomationRunSession: false
      }).map((t) => t.name),
      boundPersonaAsk: selectDirectCollabToolsForSession({
        bot: member,
        isBotHomeSession: false,
        hasBoundPersona: true,
        actsForOwner: true,
        hasCollabServices: true,
        policy: 'balanced',
        readOnlyMode: null,
        interactionMode: 'ask'
      }).map((t) => t.name)
    },
    delegationActivityDirect: ROUND4_TARGET_TOOLS.map((name) => [
      name,
      Object.fromEntries(
        LOCALES.map((locale) => [
          locale,
          describeJournalToolActivity(
            { kind: 'tool-call', name, input: { path: 'docs/report.md' }, state: 'running', observedAt: 1 },
            locale
          )
        ])
      )
    ]),
    lineLabelSamples: ROUND4_LINE_LABEL_SAMPLES.map(([name, inputs]) => [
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
    promotedLabelEdgeCases: {
      teammate_send_basic: buildPromotedJobLabel(
        'teammate_send',
        { to_bot: 'Ben', kind: 'question', body: 'Status?' },
        []
      ),
      teammate_send_withSubject: buildPromotedJobLabel(
        'teammate_send',
        { to_bot: 'Ben', subject: 'Q4', body: 'Status?' },
        []
      ),
      teammate_send_empty: buildPromotedJobLabel('teammate_send', {}, [])
    }
  }
}

describe('tool tables round-4 supplemental byte-for-byte snapshot', () => {
  it('matches the round-4 supplemental baseline JSON verbatim', () => {
    const actualJson = `${JSON.stringify(buildRound4SupplementalSnapshot(), null, 2)}\n`
    if (process.env.UPDATE_ROUND4_SNAPSHOT === '1') {
      writeFileSync(ROUND4_SNAPSHOT_PATH, actualJson, 'utf8')
      return
    }
    const expectedJson = readFileSync(ROUND4_SNAPSHOT_PATH, 'utf8').replace(/\r\n/g, '\n')
    expect(actualJson).toBe(expectedJson)
  })
})
