import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { APPROVAL_EFFECT_COPY } from '../../renderer/src/components/pelago-org/pelago-approval-effect-copy'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { NativeChatToolCallBlock } from '../../shared/native-chat/native-chat-types'
import { nativeChatToolLineLabel } from '../../shared/native-chat/tools/native-chat-tool-line-label'
import {
  PELAGO_APPROVAL_ASK_COPY,
  pelagoApprovalRequestKind
} from '../../shared/ztc-bots/pelago-approval-request-kind'
import type { PelagoDigestLocale } from '../../shared/ztc-bots/pelago-operating-digest-rpc'
import { describeJournalToolActivity } from '../bots/pelago-org/pelago-delegation-tool-activity'
import {
  buildPromotedJobLabel,
  isPromotableDirectTool
} from '../pelago-direct/pelago-direct-background-promotion-format'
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
  buildCompactIrTool,
  classifyCompactToolCategory
} from '../pelago-direct/pelago-direct-compact-tool-catalog'
import { isNoFuzzyToolTarget } from '../pelago-direct/pelago-direct-tool-aliases'
import {
  isPelagoDirectToolName,
  PELAGO_DIRECT_TOOLS
} from '../pelago-direct/pelago-direct-tool-definitions'
import { BUILTIN_DIRECT_TOOL_DESCRIPTORS } from '../pelago-direct/pelago-direct-tool-descriptors'
import {
  isPelagoDirectDevAndArtifactToolName,
  PELAGO_DIRECT_AUTOMATION_MANAGE_TOOL_NAMES,
  PELAGO_DIRECT_AUTOMATION_MANAGE_TOOLS,
  PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_NAMES,
  PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS,
  PELAGO_DIRECT_MODEL_RUNS_TOOL,
  PELAGO_DIRECT_MODEL_STOP_TOOL,
  PELAGO_DIRECT_MODEL_SUBRUN_TOOLS,
  PELAGO_DIRECT_PIPELINE_TOOLS
} from './index'

const ROUND5_SNAPSHOT_PATH = path.resolve(import.meta.dirname, 'tool-tables-snapshot-round5.json')
const LOCALES: readonly PelagoDigestLocale[] = ['en', 'zh', 'zh-Hant']

const ROUND5_TARGET_TOOLS = [
  'automation_create',
  'automation_edit',
  'automation_trial_accept',
  'pipeline_list',
  'pipeline_create',
  'pipeline_run',
  'pipeline_run_status',
  'model_runs',
  'model_stop',
  'code_task_start',
  'code_branch_inspect',
  'extract_grounded'
] as const

const NON_CARDED_DIRECT_TOOLS = [
  'list_files',
  'grep',
  'write_file',
  'edit_file',
  'delete_file',
  'run_shell',
  'run_batch_script',
  'ask_user_question'
] as const

const ROUND5_PREDICATE_INPUTS = [
  ...ROUND5_TARGET_TOOLS,
  'list_files',
  'model_run',
  'unknown_tool'
] as const

const ROUND5_LINE_LABEL_SAMPLES: readonly (readonly [string, readonly Record<string, unknown>[]])[] =
  [
    ['automation_create', [{ name: 'Morning brief', prompt: 'Summarize', trigger: 'daily' }]],
    ['automation_edit', [{ id: 'auto_1', enabled: false }]],
    ['automation_trial_accept', [{ id: 'auto_1' }]],
    ['pipeline_list', [{ enabled_only: true }]],
    ['pipeline_create', [{ name: 'Weekly digest', goal: 'Send summary', schedule: 'manual' }]],
    ['pipeline_run', [{ action: 'start', pipeline_id: 'pipe_1' }]],
    ['pipeline_run_status', [{ run_id: 'run_1' }]],
    ['model_runs', [{ status: 'running' }]],
    ['model_stop', [{ id: 'msub_1' }]],
    ['code_task_start', [{ repo: 'pelago', title: 'Fix parser', spec: 'Fix edge case' }]],
    ['code_branch_inspect', [{ worktree_id: 'wt_1', include_diff_preview: true }]],
    ['extract_grounded', [{ file_path: 'docs/report.md', title: 'Q4 figures' }]]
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

function buildRound5SupplementalSnapshot() {
  const member = makeBot('member', 'member', 'chief')
  const targetSet = new Set<string>(ROUND5_TARGET_TOOLS)
  const extractGroundedTool = PELAGO_DIRECT_TOOLS.find((t) => t.name === 'extract_grounded') ?? null
  const targetModelTools = [
    ...PELAGO_DIRECT_COLLAB_TOOLS.filter((tool) => targetSet.has(tool.name)),
    ...(extractGroundedTool ? [extractGroundedTool] : [])
  ]
  const descriptorByName = new Map(BUILTIN_DIRECT_TOOL_DESCRIPTORS.map((d) => [d.name, d]))

  return {
    standaloneDefs: {
      extractGroundedTool,
      pipelineTools: PELAGO_DIRECT_PIPELINE_TOOLS,
      devAndArtifactToolNames: [...PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_NAMES],
      devAndArtifactTools: PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS,
      modelRunsTool: PELAGO_DIRECT_MODEL_RUNS_TOOL,
      modelStopTool: PELAGO_DIRECT_MODEL_STOP_TOOL,
      modelSubrunTools: PELAGO_DIRECT_MODEL_SUBRUN_TOOLS,
      automationManageToolNames: [...PELAGO_DIRECT_AUTOMATION_MANAGE_TOOL_NAMES],
      automationManageTools: PELAGO_DIRECT_AUTOMATION_MANAGE_TOOLS,
      automationToolNames: [...PELAGO_DIRECT_AUTOMATION_TOOL_NAMES],
      automationTools: PELAGO_DIRECT_AUTOMATION_TOOLS
    },
    groupPredicates: ROUND5_PREDICATE_INPUTS.map((name) => ({
      name,
      isDirect: isPelagoDirectToolName(name),
      isCollab: isPelagoDirectCollabToolName(name),
      isReadOnlyCollab: isReadOnlyDirectCollabToolName(name),
      isDevAndArtifact: isPelagoDirectDevAndArtifactToolName(name),
      isAutomation: isPelagoDirectAutomationToolName(name)
    })),
    compactAndCategory: targetModelTools.map((tool) => ({
      name: tool.name,
      category: classifyCompactToolCategory(tool.name),
      compactTool: buildCompactIrTool(tool)
    })),
    nonCardedDirectToolsPreserved: NON_CARDED_DIRECT_TOOLS.map((name) => ({
      name,
      isDirect: isPelagoDirectToolName(name),
      descriptor: descriptorByName.get(name) ?? null,
      noFuzzy: isNoFuzzyToolTarget(name),
      promotable: isPromotableDirectTool(name)
    })),
    approvalKindsAndCopy: {
      extractGroundedSensitiveRead: pelagoApprovalRequestKind({
        action: 'exec.vault_proxy',
        payloadJson: JSON.stringify({ toolName: 'extract_grounded' })
      }),
      codeTaskStartKind: pelagoApprovalRequestKind({
        action: 'exec.shell',
        payloadJson: JSON.stringify({ toolName: 'code_task_start' })
      }),
      automationLimitsKind: pelagoApprovalRequestKind({
        action: 'automation.limits.update'
      }),
      pipelineGateKind: pelagoApprovalRequestKind({
        action: 'pipeline.gate_approval'
      }),
      askCopyEntries: Object.entries(PELAGO_APPROVAL_ASK_COPY),
      effectCopyEntries: Object.entries(APPROVAL_EFFECT_COPY)
    },
    delegationActivityDirect: ROUND5_TARGET_TOOLS.map((name) => [
      name,
      Object.fromEntries(
        LOCALES.map((locale) => [
          locale,
          describeJournalToolActivity(
            {
              kind: 'tool-call',
              name,
              input: { path: 'docs/report.md' },
              state: 'running',
              observedAt: 1
            },
            locale
          )
        ])
      )
    ]),
    lineLabelSamples: ROUND5_LINE_LABEL_SAMPLES.map(([name, inputs]) => [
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
      code_task_start_title: buildPromotedJobLabel(
        'code_task_start',
        { repo: 'pelago', title: 'Fix parser', spec: 'Fix edge case' },
        []
      ),
      code_task_start_empty: buildPromotedJobLabel('code_task_start', {}, []),
      pipeline_run_id: buildPromotedJobLabel(
        'pipeline_run',
        { action: 'start', pipeline_id: 'pipe_daily' },
        []
      ),
      pipeline_run_empty: buildPromotedJobLabel('pipeline_run', {}, []),
      extract_grounded_file: buildPromotedJobLabel(
        'extract_grounded',
        { file_path: 'docs/q4.pdf', title: 'Q4 Report' },
        []
      ),
      extract_grounded_onlyFile: buildPromotedJobLabel(
        'extract_grounded',
        { file_path: 'docs/q4.pdf' },
        []
      ),
      extract_grounded_empty: buildPromotedJobLabel('extract_grounded', {}, [])
    },
    boundPersonaSelection: {
      defaultMode: selectDirectCollabToolsForSession({
        bot: member,
        isBotHomeSession: false,
        hasBoundPersona: true,
        actsForOwner: true,
        hasCollabServices: true,
        policy: 'balanced',
        readOnlyMode: null,
        interactionMode: 'default'
      }).map((t) => t.name),
      askMode: selectDirectCollabToolsForSession({
        bot: member,
        isBotHomeSession: false,
        hasBoundPersona: true,
        actsForOwner: true,
        hasCollabServices: true,
        policy: 'balanced',
        readOnlyMode: null,
        interactionMode: 'ask'
      }).map((t) => t.name)
    }
  }
}

describe('tool tables round-5 supplemental byte-for-byte snapshot', () => {
  it('matches the round-5 supplemental baseline JSON verbatim', () => {
    const actualJson = `${JSON.stringify(buildRound5SupplementalSnapshot(), null, 2)}\n`
    if (process.env.UPDATE_ROUND5_SNAPSHOT === '1') {
      writeFileSync(ROUND5_SNAPSHOT_PATH, actualJson, 'utf8')
      return
    }
    const expectedJson = readFileSync(ROUND5_SNAPSHOT_PATH, 'utf8').replace(/\r\n/g, '\n')
    expect(actualJson).toBe(expectedJson)
  })
})
