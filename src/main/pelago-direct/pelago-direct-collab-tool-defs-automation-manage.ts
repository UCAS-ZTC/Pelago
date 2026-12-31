// Argument parsers for Pelago Direct's employee automation management native tools:
// `automation_create` and `automation_edit` (tool schemas live in `src/main/pelago-tools/cards/`).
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
