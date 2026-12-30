// Flat 4-dialect-safe JSON schemas and argument parsers for Pelago Direct's employee automation
// management native tools: `automation_create`, `automation_edit`, and `automation_trial_accept`.
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import type {
  EmployeeAutomationCreateInput,
  EmployeeAutomationEditInput
} from '../automations/automation-employee-ops'
import {
  optBoundedInt,
  optBoundedStr,
  optEnum,
  optStrArray,
  reqBoundedStr
} from './pelago-direct-collab-executor-dev'

export const PELAGO_DIRECT_AUTOMATION_MANAGE_TOOL_NAMES = [
  'automation_create',
  'automation_edit',
  'automation_trial_accept'
] as const

export type PelagoDirectAutomationManageToolName =
  (typeof PELAGO_DIRECT_AUTOMATION_MANAGE_TOOL_NAMES)[number]

export const PELAGO_DIRECT_AUTOMATION_MANAGE_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'automation_create',
    description:
      'Create one of your own scheduled tasks or reminders. For the same task at multiple times, pass `times` or `triggers` on ONE task instead of creating multiple copies. Pass `trial: true` to save paused and run one real trial first before enabling.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Short plain-language task name.' },
        prompt: { type: 'string', description: 'Instructions to execute each time the task runs.' },
        trigger: {
          type: 'string',
          description:
            'Schedule preset (`daily`, `weekdays`, `weekly`, `hourly`), 5-field cron, or RRULE.'
        },
        triggers: {
          type: 'array',
          description: '1 to 24 schedule rules on this single task (presets, 5-field crons, or RRULEs).',
          items: { type: 'string' }
        },
        times: {
          type: 'array',
          description:
            '1 to 24 HH:MM times (24-hour clock) combined with `trigger` preset (e.g. `["09:30", "12:00", "18:45"]`).',
          items: { type: 'string' }
        },
        day: {
          type: 'integer',
          description: 'Day of week for `weekly` preset (0 = Sunday .. 6 = Saturday, default 1 = Monday).'
        },
        timezone: { type: 'string', description: 'Optional IANA timezone (e.g. Asia/Shanghai).' },
        once: { type: 'boolean', description: 'Set true for a one-time reminder (pair with `in` or `by`).' },
        in: { type: 'string', description: 'Relative delay for `once: true` (e.g. `10m`, `2h`, `1h30m`).' },
        by: { type: 'string', description: 'ISO timestamp deadline for `once: true`.' },
        trial: {
          type: 'boolean',
          description:
            'When true, save paused and run one real trial immediately so the owner can review the result before enabling.'
        },
        runs_in: {
          type: 'string',
          enum: ['new', 'chat'],
          description: 'Where each run executes (`new` fresh conversation, or `chat` Home Chat).'
        },
        results_to: {
          type: 'string',
          enum: ['chat', 'none'],
          description: 'Where results are posted (`chat` default, or `none`).'
        },
        max_run_cost_usd: { type: 'number', description: 'Optional per-run cost cap in USD.' },
        max_daily_cost_usd: { type: 'number', description: 'Optional daily cost cap in USD.' },
        max_run_duration_minutes: { type: 'integer', description: 'Optional per-run time cap in minutes.' },
        prevent_overlap: { type: 'boolean', description: 'Prevent overlapping scheduled runs (default true).' },
        reason: { type: 'string', description: 'Optional reason when requesting limit changes.' }
      },
      required: ['name', 'prompt']
    }
  },
  {
    name: 'automation_edit',
    description:
      'Edit one of your own scheduled tasks (including updating multiple times via `times` or `triggers`). Pass `trial: true` on an already-running task to trial staged changes while the current schedule keeps running until the owner accepts.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Automation ID to edit.' },
        name: { type: 'string', description: 'Updated task name.' },
        prompt: { type: 'string', description: 'Updated task prompt.' },
        trigger: { type: 'string', description: 'Updated preset, 5-field cron, or RRULE.' },
        triggers: {
          type: 'array',
          description: 'Updated list of 1 to 24 schedule rules on this task.',
          items: { type: 'string' }
        },
        times: {
          type: 'array',
          description: 'Updated list of 1 to 24 HH:MM times paired with `trigger`.',
          items: { type: 'string' }
        },
        day: { type: 'integer', description: 'Updated weekday (0..6) for `weekly`.' },
        timezone: { type: 'string', description: 'Updated IANA timezone.' },
        enabled: { type: 'boolean', description: 'Enable or pause the task.' },
        trial: {
          type: 'boolean',
          description:
            'When true, trial these changes once without interrupting the live schedule until the owner accepts.'
        },
        max_run_cost_usd: { type: 'number', description: 'Updated per-run cost cap in USD.' },
        max_daily_cost_usd: { type: 'number', description: 'Updated daily cost cap in USD.' },
        max_run_duration_minutes: { type: 'integer', description: 'Updated per-run time cap in minutes.' },
        prevent_overlap: { type: 'boolean', description: 'Updated overlap prevention setting.' },
        reason: { type: 'string', description: 'Optional reason when requesting limit changes.' }
      },
      required: ['id']
    }
  },
  {
    name: 'automation_trial_accept',
    description:
      'Activate a finished trial on one of your own scheduled tasks AFTER you showed the owner the trial result and the owner confirmed in this chat (e.g. said "yes" / "可以").',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Automation ID whose finished trial the owner confirmed.' }
      },
      required: ['id']
    }
  }
]

function optPositiveNum(args: Record<string, unknown>, key: string): number | undefined {
  const val = args[key]
  if (val === undefined || val === null) {
    return undefined
  }
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) {
    throw new Error(`Argument "${key}" must be a positive number.`)
  }
  return val
}

function optBool(args: Record<string, unknown>, key: string): boolean | undefined {
  const val = args[key]
  if (val === undefined || val === null) {
    return undefined
  }
  if (typeof val !== 'boolean') {
    throw new Error(`Argument "${key}" must be a boolean.`)
  }
  return val
}

export function parseDirectAutomationCreateArgs(
  args: Record<string, unknown>
): EmployeeAutomationCreateInput {
  return {
    name: reqBoundedStr(args, 'name', 200),
    prompt: reqBoundedStr(args, 'prompt', 32_000),
    trigger: optBoundedStr(args, 'trigger', 500),
    triggers: optStrArray(args, 'triggers'),
    times: optStrArray(args, 'times'),
    day: optBoundedInt(args, 'day', 0, 6),
    timezone: optBoundedStr(args, 'timezone', 120),
    once: optBool(args, 'once'),
    inDuration: optBoundedStr(args, 'in', 40),
    by: optBoundedStr(args, 'by', 80),
    trial: optBool(args, 'trial'),
    runsIn: optEnum(args, 'runs_in', ['new', 'chat'] as const),
    resultsTo: optEnum(args, 'results_to', ['chat', 'none'] as const),
    maxRunCostUsd: optPositiveNum(args, 'max_run_cost_usd'),
    maxDailyCostUsd: optPositiveNum(args, 'max_daily_cost_usd'),
    maxRunDurationMinutes: optBoundedInt(args, 'max_run_duration_minutes', 1, 1440),
    preventOverlap: optBool(args, 'prevent_overlap'),
    reason: optBoundedStr(args, 'reason', 400)
  }
}

export function parseDirectAutomationEditArgs(
  args: Record<string, unknown>
): EmployeeAutomationEditInput {
  return {
    id: reqBoundedStr(args, 'id', 120),
    name: optBoundedStr(args, 'name', 200),
    prompt: optBoundedStr(args, 'prompt', 32_000),
    trigger: optBoundedStr(args, 'trigger', 500),
    triggers: optStrArray(args, 'triggers'),
    times: optStrArray(args, 'times'),
    day: optBoundedInt(args, 'day', 0, 6),
    timezone: optBoundedStr(args, 'timezone', 120),
    enabled: optBool(args, 'enabled'),
    trial: optBool(args, 'trial'),
    maxRunCostUsd: optPositiveNum(args, 'max_run_cost_usd'),
    maxDailyCostUsd: optPositiveNum(args, 'max_daily_cost_usd'),
    maxRunDurationMinutes: optBoundedInt(args, 'max_run_duration_minutes', 1, 1440),
    preventOverlap: optBool(args, 'prevent_overlap'),
    reason: optBoundedStr(args, 'reason', 400)
  }
}
