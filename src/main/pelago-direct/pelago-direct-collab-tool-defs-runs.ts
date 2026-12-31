// Argument parsing and execution bridge for `run_history` and `automation_emergency_stop`;
// tool definitions live in `src/main/pelago-tools/cards/`.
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
import type { PelagoDirectRunsToolName } from '../pelago-tools'
import { optBoundedStr, optEnum, optStrArray } from './pelago-direct-collab-executor-dev'
import type { PelagoDirectCollabCaller, PelagoDirectCollabServices } from './pelago-direct-collab-types'

export type { PelagoDirectRunsToolName }

/** Tools whose result is already written as text for the employee. */
export const READY_TEXT_TOOLS: ReadonlySet<string> = new Set([
  'pipeline_create',
  'company_tool_add',
  'company_overview',
  'company_checkup',
  'approval_request',
  'run_history',
  'automation_emergency_stop'
])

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
