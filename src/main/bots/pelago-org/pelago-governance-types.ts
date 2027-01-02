// Shared request, decision, and input types for the Pelago governance authorization gate.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceAction } from '../../../shared/ztc-bots/pelago-governance-contract'
import type {
  PelagoGovernancePolicy,
  PelagoOrgRole
} from '../../../shared/ztc-bots/pelago-org-schema'
import type { ZtcEventRoute } from '../../../shared/ztc-events/ztc-event-types'

export type PelagoGovernanceRequest = {
  action: PelagoGovernanceAction
  /** Target bot ID for subordinate/org mutations, or rule/shared target identifier. */
  targetBotId?: string | null
  /** Target department ID for department metadata or memory mutations. */
  targetDepartmentId?: string | null
  /** Event routes inspected for shell `run_command` or cross-subtree targets. */
  eventRoutes?: readonly ZtcEventRoute[]
  /** Existing routes on a rule being mutated via upsert, preventing subordinate overwrites of privileged routes. */
  existingEventRoutes?: readonly ZtcEventRoute[]
  /** Bot ID that originally created an existing event rule (null = owner-created; undefined = new rule). */
  existingEventRuleCreatorBotId?: string | null
  /** True when the request tries to modify `governancePolicy` or elevate high-risk authority. */
  touchesPrivilegePolicy?: boolean
  /** The fields behind `touchesPrivilegePolicy`, when they can be named in the refusal. */
  ownerOnlyFields?: readonly string[]
  /** True for a shared setting that only the chief may ask for, whatever Shared Hub permission others were given. */
  chiefOnly?: boolean
  /** True when `shared_memory.edit` takes away notes instead of adding or rewriting some. */
  removesSharedMemory?: boolean
  /** True when `department.delete` also deletes the department's channel, whose messages cannot be brought back. */
  deletesChannel?: boolean
  /** True when `bot.org.assign` alters a bot's department assignment. */
  touchesDepartment?: boolean
  /** True when `bot.org.assign` changes the role of a bot currently holding `lead` or department head. */
  targetIsLeadOrDeptHead?: boolean
  /** Bot ID that would be auto-promoted to `lead` via `department.upsert` head appointment. */
  promotesHeadBotId?: string | null
  /** True when `department.upsert` / `department.assign` alters bot org memberships. */
  mutatesDepartmentMembers?: boolean
  /** Proposed role / manager on `bot.org.assign` so Team Leads stay strictly within their subtree. */
  proposedRole?: PelagoOrgRole
  proposedManagerBotId?: string | null
  /** True when `bot.configure` changes a bot's permanent default `agent` or `launch` model. */
  touchesDefaultModel?: boolean
  touchesSoul?: boolean
  touchesDescription?: boolean
  touchesPaused?: boolean
  touchesSharedInheritance?: boolean
  /** True when an event action (e.g. `events.replay`) requires global `manageEventRules` authority. */
  requireGlobalEventRules?: boolean
  /** True when a pipeline definition or referenced pipeline contains a `shell` gate. */
  pipelineContainsShell?: boolean
  /** True when a pipeline definition or referenced pipeline contains a `write_file` sink. */
  pipelineContainsWriteFile?: boolean
  /** True when a pipeline definition contains a `notify_im` sink. */
  pipelineContainsImSink?: boolean
  /** True when a pipeline definition writes to shared cards or company/department memory. */
  pipelineContainsSharedSink?: boolean
  /** What it shares are cards on Home only, never the company's memory. */
  pipelineSharesOnlyCards?: boolean
  /** True when a pipeline definition has an enabled autonomous cron schedule. */
  pipelineContainsSchedule?: boolean
  /** True when a pipeline definition invokes another subpipeline. */
  pipelineContainsSubpipeline?: boolean
  /** True when a pipeline definition dispatches to an external A2A remote agent. */
  pipelineContainsRemoteAgent?: boolean
  /** True when a pipeline definition references an unresolved subpipeline ID. */
  pipelineHasUnresolvedSubpipeline?: boolean
  /** Pipeline ownerBotId when scoping Lead governance. */
  pipelineOwnerBotId?: string | null
  /** Existing pipeline ownerBotId (undefined when creating a new pipeline) to prevent Lead takeover. */
  pipelineExistingOwnerBotId?: string | null
  /** Distinct bot targets referenced by a pipeline AST for scoped Lead authorization. */
  pipelineBotTargets?: readonly string[]
  /** True when a workflow being deleted is used by other employees, rules, schedules, A2A, or active/other runs. */
  pipelineUsedByOthers?: boolean
}

export type PelagoGovernanceDecision =
  | {
      verdict: 'allow'
      actorKind: 'owner'
      actorBot: null
      authorizedByBotId: null
      delegationId: null
    }
  | {
      verdict: 'allow' | 'propose'
      actorKind: 'bot'
      actorBot: Bot
      authorizedByBotId: string | null
      delegationId: string | null
    }
  | { verdict: 'deny'; message: string }

export type PelagoGovernanceEvalInput = {
  isOwnerCaller: boolean
  callerBot: Bot | null
  turnActsForOwner: boolean
  /** The owner wrote this turn's message: no scheduled task and no task from a manager is under way. */
  ownerIsAsking?: boolean
  /** True when the session (or a sub-agent) read untrusted external web/email content during this turn. */
  turnReadExternalContent?: boolean
  bots: readonly Bot[]
  departments?: readonly PelagoDepartmentRecord[]
  policy: PelagoGovernancePolicy
  activeDelegation: PelagoDelegationRecord | null
  request: PelagoGovernanceRequest
}
