// Pelago Direct native tools for unified run history (`run_history`) and global emergency stop (`automation_emergency_stop`).
import {
  UNIFIED_RUN_KINDS,
  UNIFIED_RUN_OUTCOMES,
  UNIFIED_RUN_TIME_RANGES,
  type UnifiedRunKind,
  type UnifiedRunOutcome,
  type UnifiedRunTimeRange
} from '../../shared/automations/unified-run-history'
import {
  EMERGENCY_STOP_RESUME_MODES,
  type EmergencyStopResumeMode
} from '../../shared/automations/automation-emergency-stop'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import {
  optBoundedStr,
  optEnum,
  optStrArray
} from './pelago-direct-collab-executor-dev'
import type { PelagoDirectCollabCaller, PelagoDirectCollabServices } from './pelago-direct-collab-types'

/** Tools whose result is already written as text for the employee. */
export const READY_TEXT_TOOLS: ReadonlySet<string> = new Set([
  'pipeline_create',
  'company_tool_add',
  'company_overview',
  'approval_request',
  'run_history',
  'automation_emergency_stop'
])

export const PELAGO_DIRECT_RUNS_TOOL_NAMES = [
  'run_history',
  'automation_emergency_stop'
] as const
export type PelagoDirectRunsToolName = (typeof PELAGO_DIRECT_RUNS_TOOL_NAMES)[number]

export type GetCollabRunHistoryInput = {
  kinds?: UnifiedRunKind[]
  botId?: string
  outcomes?: UnifiedRunOutcome[]
  timeRange?: UnifiedRunTimeRange
  query?: string
  limit?: number
  cursor?: string
}

export type SetCollabEmergencyStopInput = {
  action: 'status' | 'stop' | 'resume'
  stopRunning?: boolean
  resumeHeldMode?: EmergencyStopResumeMode
  reason?: string
}

export const PELAGO_DIRECT_RUNS_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'run_history',
    description:
      'Read-only unified list of automatic runs (scheduled tasks, event triggers, workflows, and delegated tasks) visible to your role, with today summary and cursor pagination.',
    inputSchema: {
      type: 'object',
      properties: {
        kinds: {
          type: 'array',
          description: 'Optional filter: any of scheduled, event, workflow, delegation.',
          items: { type: 'string', enum: [...UNIFIED_RUN_KINDS] }
        },
        bot_id: {
          type: 'string',
          description: 'Optional employee ID filter.'
        },
        outcomes: {
          type: 'array',
          description:
            'Optional filter: any of done, nothing_to_do, needs_owner, failed, running, stopped, skipped, unspecified, trial.',
          items: { type: 'string', enum: [...UNIFIED_RUN_OUTCOMES] }
        },
        time_range: {
          type: 'string',
          enum: [...UNIFIED_RUN_TIME_RANGES],
          description: 'Optional time window: all, today, 24h, 7d, or 30d.'
        },
        query: {
          type: 'string',
          description: 'Optional search text matching title, employee, or summary.'
        },
        limit: {
          type: 'integer',
          description: 'Max rows to return (1..100, default 25).'
        },
        cursor: {
          type: 'string',
          description: 'Pagination cursor returned by a previous call.'
        }
      }
    }
  },
  {
    name: 'automation_emergency_stop',
    description:
      'Check status of, stop, or resume all automatic runs (scheduled tasks, event triggers, scheduled/event workflows, scheduled briefings). Only the Chief of Staff can stop (and resume only when the owner asks directly in chat); other employees must ask the Chief of Staff.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'stop', 'resume'],
          description: '`status` checks current state, `stop` stops all automatic runs, `resume` resumes them.'
        },
        stop_running: {
          type: 'boolean',
          description: 'When `action` is `stop`, whether to also stop currently running automatic work (default true).'
        },
        resume_held_mode: {
          type: 'string',
          enum: [...EMERGENCY_STOP_RESUME_MODES],
          description: 'When `action` is `resume` and events/one-shot reminders were held: `sequential` runs them one by one, `discard` skips them.'
        },
        reason: {
          type: 'string',
          description: 'Short plain-language reason recorded in the audit log.'
        }
      },
      required: ['action']
    }
  }
]

function optPositiveInt(args: Record<string, unknown>, key: string, max: number): number | undefined {
  const v = args[key]
  if (v === undefined || v === null) {
    return undefined
  }
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`Argument "${key}" must be a positive integer.`)
  }
  return Math.min(max, n)
}

export async function executeDirectRunsCollabTool(
  name: PelagoDirectRunsToolName,
  args: Record<string, unknown>,
  caller: PelagoDirectCollabCaller,
  services: PelagoDirectCollabServices
): Promise<Record<string, unknown>> {
  if (name === 'run_history') {
    if (!services.getRunHistory) {
      throw new Error('Unified run history is unavailable in this session.')
    }
    const rawKinds = optStrArray(args, 'kinds')
    const kinds = rawKinds?.filter((k): k is UnifiedRunKind =>
      (UNIFIED_RUN_KINDS as readonly string[]).includes(k)
    )
    const rawOutcomes = optStrArray(args, 'outcomes')
    const outcomes = rawOutcomes?.filter((o): o is UnifiedRunOutcome =>
      (UNIFIED_RUN_OUTCOMES as readonly string[]).includes(o)
    )
    return services.getRunHistory(caller, {
      ...(kinds && kinds.length > 0 ? { kinds } : {}),
      botId: optBoundedStr(args, 'bot_id', 128),
      ...(outcomes && outcomes.length > 0 ? { outcomes } : {}),
      timeRange: optEnum<UnifiedRunTimeRange>(args, 'time_range', UNIFIED_RUN_TIME_RANGES),
      query: optBoundedStr(args, 'query', 200),
      limit: optPositiveInt(args, 'limit', 100),
      cursor: optBoundedStr(args, 'cursor', 256)
    })
  }
  if (!services.setAutomationEmergencyStop) {
    throw new Error('Global automation emergency stop is unavailable in this session.')
  }
  const action = optEnum(args, 'action', ['status', 'stop', 'resume'] as const)
  if (!action) {
    throw new Error('Argument "action" must be "status", "stop", or "resume".')
  }
  const stopRunning = typeof args.stop_running === 'boolean' ? args.stop_running : undefined
  const resumeHeldMode = optEnum<EmergencyStopResumeMode>(
    args,
    'resume_held_mode',
    EMERGENCY_STOP_RESUME_MODES
  )
  return services.setAutomationEmergencyStop(caller, {
    action,
    ...(stopRunning !== undefined ? { stopRunning } : {}),
    ...(resumeHeldMode ? { resumeHeldMode } : {}),
    reason: optBoundedStr(args, 'reason', 400)
  })
}
