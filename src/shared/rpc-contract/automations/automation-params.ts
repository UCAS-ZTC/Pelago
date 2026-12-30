import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { ChoicePatch, OptionKey } from '../agent-launch/agent-launch-settings-params'
import { AGENT_PERMISSION_CHOICES } from '../../agent-launch/permissions/tui-agent-permission-choice'
import {
  AutomationBotTarget,
  AutomationEventTriggers,
  AutomationOnceParam
} from '../automation-bot-params'
import {
  OptionalBoolean,
  OptionalPlainString,
  OptionalPositiveInt,
  OptionalString,
  requiredNumber,
  requiredString
} from '../rpc-param-primitives'
import {
  MAX_AUTOMATION_COST_CAP_USD,
  MAX_AUTOMATION_RUN_DURATION_MINUTES
} from '../../automations/automation-limits'
import { AUTOMATION_RUN_RESULT_INPUTS } from '../../automations/history/automation-run-outcome'
import { refuseUnknownNamedZone } from './automation-timezone-param'
import {
  AutomationPrecheck,
  AutomationSchedule,
  AutomationWorkspaceMode,
  Destination,
  ExpectedOwner,
  OptionalNullablePlainString,
  SetupDecision,
  TaskSourceContext,
  TuiAgent,
  WorkspaceRunContext
} from './automation-selector-params'

export * from './automation-selector-params'

// Why strict: null or a non-string must fail rather than fall back to "omitted", which preserves.
const ExtraAgentArgs = lazyZodSchema(() =>
  z.string({ message: 'Extra agent arguments must be text.' }).optional()
)

export const AutomationCanonicalLaunchSetup = lazyZodSchema(() =>
  z.strictObject({
    surface: z.enum(['chat', 'terminal']).optional(),
    extraAgentArgs: z.string().optional(),
    launchPreferences: ChoicePatch.extend({
      permissionMode: z.enum(AGENT_PERMISSION_CHOICES).optional()
    }).optional(),
    agentArgs: z
      .string()
      .refine((value) => !value.includes('\0'))
      .nullable()
      .optional()
  })
)

export const AutomationLaunchSetupPatch = lazyZodSchema(() =>
  z
    .strictObject({
      surface: z.enum(['chat', 'terminal']).optional(),
      choices: ChoicePatch.optional(),
      arguments: z
        .discriminatedUnion('kind', [
          z.strictObject({ kind: z.literal('legacy-extras'), value: z.string() }),
          z.strictObject({
            kind: z.literal('value'),
            value: z.string().refine((value) => !value.includes('\0'))
          }),
          z.strictObject({ kind: z.literal('empty') }),
          z.strictObject({ kind: z.literal('inherit') })
        ])
        .optional(),
      sources: z
        .strictObject({
          arguments: z
            .discriminatedUnion('kind', [
              z.strictObject({
                kind: z.literal('value'),
                value: z.string().refine((value) => !value.includes('\0'))
              }),
              z.strictObject({ kind: z.literal('empty') }),
              z.strictObject({ kind: z.literal('inherit') })
            ])
            .optional(),
          legacyArguments: z.string().optional(),
          extraAgentArgs: z.string().optional(),
          retiredChoices: z
            .array(
              z
                .string()
                .refine(
                  (key) =>
                    key === 'model' ||
                    key === 'permissionMode' ||
                    (key.startsWith('options.') && OptionKey.safeParse(key.slice(8)).success)
                )
            )
            .optional()
        })
        .optional(),
      copy: AutomationCanonicalLaunchSetup.optional()
    })
    .refine((patch) => Object.values(patch).some((value) => value !== undefined), {
      message: 'Choose an automation launch change.'
    })
)

const OptionalNullablePositiveUsd = lazyZodSchema(() =>
  z.number().finite().positive().max(MAX_AUTOMATION_COST_CAP_USD).nullable().optional()
)

const OptionalNullablePositiveDurationMinutes = lazyZodSchema(() =>
  z.number().int().min(1).max(MAX_AUTOMATION_RUN_DURATION_MINUTES).nullable().optional()
)

export const AutomationCreate = lazyZodSchema(() =>
  z
    .object({
      creationKey: OptionalString,
      name: requiredString('Missing automation name'),
      prompt: requiredString('Missing automation prompt'),
      precheck: AutomationPrecheck,
      agentId: TuiAgent,
      extraAgentArgs: ExtraAgentArgs,
      launchSetupPatch: AutomationLaunchSetupPatch.optional(),
      runContext: WorkspaceRunContext,
      sourceContext: TaskSourceContext,
      bot: AutomationBotTarget.optional(),
      on: AutomationEventTriggers,
      once: AutomationOnceParam,
      repo: OptionalString,
      workspace: OptionalString,
      workspaceMode: AutomationWorkspaceMode,
      baseBranch: OptionalPlainString,
      setupDecision: SetupDecision,
      setupTrustHash: z.string().max(128).optional(),
      reuseSession: OptionalBoolean,
      timezone: OptionalString,
      timezoneExplicit: OptionalBoolean,
      rrule: AutomationSchedule,
      dtstart: requiredNumber('Missing trigger start time'),
      enabled: OptionalBoolean,
      missedRunGraceMinutes: OptionalPositiveInt,
      maxRunCostUsd: OptionalNullablePositiveUsd,
      maxDailyCostUsd: OptionalNullablePositiveUsd,
      maxRunDurationMinutes: OptionalNullablePositiveDurationMinutes,
      preventOverlap: OptionalBoolean,
      destination: Destination,
      // The native chat whose agent ran the command, to show the saved automation there.
      callerSessionId: OptionalString,
      // The default target (also a wait's plain `chat`) can bind to the bot's calling chat.
      runsInDefault: z.literal(true).optional(),
      // What a CLI from before runsInDefault sends for a wait given no --runs-in.
      waitInCallerChat: z.literal(true).optional(),
      // Save paused and immediately run one real trial before going live.
      trial: OptionalBoolean,
      reason: z.string().max(400).optional()
    })
    .superRefine(refuseUnknownNamedZone)
)

export const AutomationUpdateFields = lazyZodSchema(() =>
  z
    .object({
      name: OptionalString,
      prompt: OptionalString,
      precheck: AutomationPrecheck,
      agentId: TuiAgent.optional(),
      extraAgentArgs: ExtraAgentArgs,
      launchSetupPatch: AutomationLaunchSetupPatch.optional(),
      runContext: WorkspaceRunContext,
      sourceContext: TaskSourceContext,
      bot: AutomationBotTarget.optional(),
      on: AutomationEventTriggers,
      once: AutomationOnceParam,
      repo: OptionalString,
      workspace: OptionalString,
      workspaceMode: AutomationWorkspaceMode,
      // Why: update patches distinguish omitted from null so callers can clear a saved base branch.
      baseBranch: OptionalNullablePlainString,
      setupDecision: SetupDecision,
      setupTrustHash: z.string().max(128).optional(),
      reuseSession: OptionalBoolean,
      timezone: OptionalString,
      timezoneExplicit: OptionalBoolean,
      rrule: AutomationSchedule.optional(),
      dtstart: requiredNumber('Missing trigger start time').optional(),
      enabled: OptionalBoolean,
      missedRunGraceMinutes: OptionalPositiveInt,
      maxRunCostUsd: OptionalNullablePositiveUsd,
      maxDailyCostUsd: OptionalNullablePositiveUsd,
      maxRunDurationMinutes: OptionalNullablePositiveDurationMinutes,
      preventOverlap: OptionalBoolean
    })
    .superRefine(refuseUnknownNamedZone)
)

export const AutomationUpdate = lazyZodSchema(() =>
  z.object({
    id: requiredString('Missing automation id'),
    updates: AutomationUpdateFields,
    expectedOwner: ExpectedOwner,
    destination: Destination,
    callerSessionId: OptionalString,
    // An edit relying on the current new-per-run mode is refused if the stored mode changed first.
    expectedWorkspaceMode: z.literal('new_per_run').optional(),
    // Stage edits into a trial run without altering the live schedule until accepted.
    trial: OptionalBoolean,
    reason: z.string().max(400).optional()
  })
)

export const AutomationTrialRun = lazyZodSchema(() =>
  z.object({
    id: requiredString('Missing automation id'),
    expectedOwner: ExpectedOwner,
    trialKind: z.enum(['new', 'edit']).optional()
  })
)

export const AutomationTrialAccept = lazyZodSchema(() =>
  z.object({
    id: requiredString('Missing automation id'),
    expectedOwner: ExpectedOwner,
    callerSessionId: OptionalString
  })
)

export const AutomationTrialDiscard = lazyZodSchema(() =>
  z.object({
    id: requiredString('Missing automation id'),
    expectedOwner: ExpectedOwner
  })
)

export const AutomationMerge = lazyZodSchema(() =>
  z.object({
    primaryId: requiredString('Missing primary automation id'),
    duplicateIds: z.array(requiredString('Missing duplicate automation id')).min(1).max(24),
    combinedRrule: AutomationSchedule.optional()
  })
)

export const AutomationMergeUndo = lazyZodSchema(() =>
  z
    .object({
      mergeId: OptionalString,
      automationId: OptionalString,
      confirmDiscardEdits: OptionalBoolean
    })
    .refine((value) => Boolean(value.mergeId || value.automationId), {
      message: 'Missing merge id or automation id'
    })
)

export const AutomationRunNow = lazyZodSchema(() =>
  z.object({
    id: requiredString('Missing automation id'),
    expectedOwner: ExpectedOwner,
    allowOverlap: OptionalBoolean
  })
)

export const AutomationRunResultSet = lazyZodSchema(() =>
  z.object({
    result: z.enum(AUTOMATION_RUN_RESULT_INPUTS),
    summary: z.string().trim().min(1, 'Missing run result summary').max(500),
    needs: z.string().trim().max(500).optional(),
    deliverables: z.array(z.string().trim().min(1).max(512)).max(20).optional(),
    runId: OptionalString,
    callerSessionId: OptionalString
  })
)

export const AutomationNeedsOwnerResolve = lazyZodSchema(() =>
  z.object({
    automationId: requiredString('Missing automation id')
  })
)

export const AutomationNeedsOwnerPauseBotToday = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    dayKey: OptionalString,
    sourceAutomationId: OptionalString,
    paused: OptionalBoolean
  })
)
