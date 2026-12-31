// Zod RPC parameter schemas for unified automatic run history and the global automation emergency stop switch.
import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import {
  UNIFIED_RUN_KINDS,
  UNIFIED_RUN_OUTCOMES,
  UNIFIED_RUN_TIME_RANGES
} from '../../automations/unified-run-history'
import { EMERGENCY_STOP_RESUME_MODES } from '../../automations/automation-emergency-stop'
import { pelagoBotCallerFields } from '../../ztc-bots/pelago-governance-params'

export const AutomationUnifiedRunsListParams = lazyZodSchema(() =>
  z.strictObject({
    kinds: z.array(z.enum(UNIFIED_RUN_KINDS)).max(4).optional(),
    botId: z.string().trim().min(1).max(128).optional(),
    outcomes: z.array(z.enum(UNIFIED_RUN_OUTCOMES)).max(UNIFIED_RUN_OUTCOMES.length).optional(),
    timeRange: z.enum(UNIFIED_RUN_TIME_RANGES).optional(),
    sinceMs: z.number().int().min(0).optional(),
    untilMs: z.number().int().min(0).optional(),
    query: z.string().max(200).optional(),
    limit: z.number().int().min(1).max(100).optional(),
    cursor: z.string().min(1).max(256).optional(),
    ...pelagoBotCallerFields()
  })
)

export const AutomationUnifiedRunsBriefingRecentParams = lazyZodSchema(() =>
  z.strictObject({
    sinceMs: z.number().int().min(0),
    untilMs: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).max(100).optional(),
    ...pelagoBotCallerFields()
  })
)

export const AutomationEmergencyStopGetParams = lazyZodSchema(() =>
  z.strictObject({
    ...pelagoBotCallerFields()
  })
)

export const AutomationEmergencyStopSetParams = lazyZodSchema(() =>
  z.strictObject({
    stopped: z.boolean(),
    /** When stopping: whether to also cancel currently running automatic tasks (default true). */
    stopRunning: z.boolean().optional(),
    /** When resuming with held events or one-shot reminders: run sequentially one by one or discard. */
    resumeHeldMode: z.enum(EMERGENCY_STOP_RESUME_MODES).optional(),
    ...pelagoBotCallerFields()
  })
)
