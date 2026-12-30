// Shared by the workflow tests: two employees, one proposed workflow, and a host that answers by method name.
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { buildSimpleWorkflowDefinition } from '../../../../shared/ztc-bots/pelago-simple-workflow'
import type {
  PelagoWorkflowDraft,
  PelagoWorkflowPlan
} from '../../../../shared/ztc-bots/pelago-workflow-plan'

export function employee(id: string, name: string, overrides: Partial<Bot> = {}): Bot {
  return {
    id,
    name,
    hostId: 'local',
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
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

export const ADA = employee('ada', 'Ada', { org: { role: 'chief' } })
export const BEN = employee('ben', 'Ben')

export function savedDefinition(
  overrides: Partial<PelagoPipelineDefinition> = {}
): PelagoPipelineDefinition {
  const built = buildSimpleWorkflowDefinition({
    pipelineId: 'wf-news',
    name: 'Coffee news',
    description: 'A short report on the coffee trade',
    ownerBotId: 'ada',
    timezone: null,
    schedule: '0 9 * * 1-5',
    questions: ['Topic of the day'],
    steps: [
      { employeeBotId: 'ada', employeeName: 'Ada', title: 'Find news', task: 'Look up the news.' },
      {
        employeeBotId: 'ben',
        employeeName: 'Ben',
        title: 'Write report',
        task: 'Write 300 words.',
        review: { employeeBotId: 'ada', employeeName: 'Ada', criteria: 'Links work' },
        askOwnerAfter: true
      }
    ]
  })
  return {
    pipelineId: built.pipelineId,
    name: built.name,
    description: built.description,
    version: 1,
    enabled: true,
    rootNode: built.rootNode,
    defaultState: built.defaultState,
    schedule: built.schedule,
    maxTotalCostUsd: 2,
    maxDurationMs: null,
    maxConcurrentRuns: 1,
    cooldownMs: 0,
    ownerBotId: 'ada',
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

export function plan(overrides: Partial<PelagoWorkflowPlan> = {}): PelagoWorkflowPlan {
  return {
    goal: 'A short report on the coffee trade',
    steps: [
      {
        title: 'Find news',
        employeeBotId: 'ada',
        employeeName: 'Ada',
        task: 'Look up the news.',
        tools: ['web'],
        ownTools: [],
        cautions: ['No social media'],
        askOwnerAfter: false
      },
      {
        title: 'Write report',
        employeeBotId: 'ben',
        employeeName: 'Ben',
        task: 'Write 300 words.',
        tools: ['documents'],
        ownTools: [],
        cautions: [],
        review: {
          employeeBotId: 'ada',
          employeeName: 'Ada',
          criteria: 'Links work',
          maxRounds: 3,
          ifStillFailing: 'ask_owner'
        },
        askOwnerAfter: true
      }
    ],
    cautions: ['Invent nothing'],
    assumptions: ['News means the last 24 hours'],
    questions: [],
    schedule: { cron: '0 9 * * 1-5', timezone: null },
    showOnHome: true,
    reportInChat: true,
    maxTotalCostUsd: 2,
    ...overrides
  }
}

export function draft(overrides: Partial<PelagoWorkflowDraft> = {}): PelagoWorkflowDraft {
  return {
    pipelineId: 'wf-news',
    revision: 1,
    name: 'Coffee news',
    plan: plan(),
    definition: savedDefinition(),
    replacesVersion: null,
    createdByBotId: 'ada',
    sessionId: 'sess-ada',
    trialRunId: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

export const OWN_TOOL_STEP: PelagoWorkflowPlan['steps'][number] = {
  title: 'Count orders',
  employeeBotId: 'ada',
  employeeName: 'Ada',
  task: 'Count the orders of today.',
  tools: ['none'],
  ownTools: [
    {
      kind: 'mcp',
      name: 'shop',
      purpose: 'the orders of the day',
      mustUse: true,
      operations: [
        { name: 'list_orders', does: 'Looks up orders', changesThings: false },
        { name: 'add_record', does: 'Writes into the register', changesThings: true }
      ]
    }
  ],
  cautions: [],
  askOwnerAfter: false
}
