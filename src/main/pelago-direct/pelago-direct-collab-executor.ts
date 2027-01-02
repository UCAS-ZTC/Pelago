// Argument parser and executor for Pelago Direct's 11 structured native collaboration tools.
import type { PelagoDelegationNotifyPolicy } from '../../shared/ztc-bots/pelago-delegation-contract'
import {
  PELAGO_MODEL_SPECIALTIES,
  PELAGO_ROUTABLE_TIERS,
  type PelagoModelSpecialty,
  type PelagoRoutableTier
} from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { ZtcCardStatus } from '../../shared/ztc-cards/ztc-card-types'
import {
  executeDirectDevAndArtifactCollabTool,
  executeDirectSubordinateCollabTool,
  optBoundedInt,
  optBoundedStr,
  optEnum,
  optStrArray,
  parseMetrics,
  reqBoundedStr
} from './pelago-direct-collab-executor-dev'
import { parseManagerAnswer } from './pelago-direct-collab-approval-args'
import { executeDirectAutomationCollabTool } from './pelago-direct-collab-tool-defs-automation'
import { executeDirectRunsCollabTool, READY_TEXT_TOOLS } from './pelago-direct-collab-tool-defs-runs'
import { executeDirectExtraCollabTool } from './pelago-direct-collab-executor-extra'
import { executeDirectDelegationQuestionTool } from './pelago-direct-collab-question-ops'
import { type addCompanyToolFor, executeDirectCompanyCollabTool } from './pelago-direct-collab-company-tool'
import { executeDirectPipelineCollabTool } from './pelago-direct-collab-pipeline-tool'
import { isPelagoDirectA2aToolName, type PelagoDirectCollabToolName } from './pelago-direct-collab-tool-defs'
import type { PelagoDirectCollabCaller, PelagoDirectCollabServices } from './pelago-direct-collab-types'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { withRealLineBreaksIn } from './pelago-direct-written-line-breaks'

export type PelagoDirectCollabServicesWithReply = PelagoDirectCollabServices & {
  replyTeammateMessage?: (
    caller: PelagoDirectCollabCaller,
    input: { messageId: string; body: string }
  ) => Promise<Record<string, unknown>>
}

export async function executeDirectCollabTool(
  name: PelagoDirectCollabToolName,
  written: Record<string, unknown>,
  ctx: {
    sessionId: string
    initialBotId?: string | null
    services?: PelagoDirectCollabServicesWithReply
    secrets: readonly string[]
    cwd?: string
    allowedRoots?: readonly string[]
    readonlyAllowedFiles?: readonly string[]
    interactionMode?: string
    pinnedA2aAnchor?: string | null
    signal?: AbortSignal
    onNotice?: Parameters<typeof addCompanyToolFor>[2]['onNotice']
  }
): Promise<{ text: string; isError: boolean; untrustedSourceLabel?: string }> {
  const args = withRealLineBreaksIn(written)
  const scrub = (raw: string) => scrubDirectToolText(raw, ctx.secrets)
  if (!ctx.services || !ctx.initialBotId) {
    return {
      text: scrub(`Native collaboration tool "${name}" is unavailable in this session.`),
      isError: true
    }
  }
  const caller = { sessionId: ctx.sessionId, initialBotId: ctx.initialBotId }
  try {
    let result: Record<string, unknown>
    let untrustedSourceLabel: string | undefined
    switch (name) {
      case 'delegation_dispatch':
        result = await ctx.services.dispatchDelegation(caller, {
          toBot: reqBoundedStr(args, 'to_bot', 120),
          title: reqBoundedStr(args, 'title', 160),
          body: reqBoundedStr(args, 'body', 32_000),
          acceptanceCriteria: optBoundedStr(args, 'acceptance_criteria', 4_000),
          batchId: optBoundedStr(args, 'batch_id', 80),
          expectedCount: optBoundedInt(args, 'expected_count', 1, 200),
          parentDelegationId: optBoundedStr(args, 'parent_delegation_id', 80),
          after: optStrArray(args, 'after')?.slice(0, 5),
          notifyPolicy: optEnum<PelagoDelegationNotifyPolicy>(args, 'notify_policy', [
            'each',
            'batch_all',
            'fail_fast_cancel'
          ]),
          tier: optEnum<PelagoRoutableTier>(args, 'tier', PELAGO_ROUTABLE_TIERS),
          specialty: optEnum<PelagoModelSpecialty>(args, 'specialty', PELAGO_MODEL_SPECIALTIES),
          taskKind: optEnum<'delegation_code' | 'delegation_general'>(args, 'task_kind', [
            'delegation_code',
            'delegation_general'
          ]),
          timeoutMinutes: optBoundedInt(args, 'timeout_minutes', 1, 1_440),
          sharedFiles: optStrArray(args, 'shared_files'),
          readonlyAllowedFiles: ctx.readonlyAllowedFiles
        })
        break
      case 'delegation_report':
        result = await ctx.services.reportDelegation(caller, {
          delegationId: optBoundedStr(args, 'delegation_id', 80),
          summary: reqBoundedStr(args, 'summary', 32_000),
          deliverablePaths: optStrArray(args, 'deliverable_paths'),
          checks: optStrArray(args, 'checks'),
          artifactIds: optStrArray(args, 'artifact_ids'), correctionNote: optBoundedStr(args, 'correction_note', 1_000)
        })
        break
      case 'delegation_escalate':
        result = await ctx.services.escalateDelegation(caller, {
          delegationId: optBoundedStr(args, 'delegation_id', 80),
          reason: reqBoundedStr(args, 'reason', 4_000),
          severity: optEnum(args, 'severity', ['warn', 'blocker'] as const)
        })
        break
      case 'delegation_action': {
        const action = optEnum(args, 'action', ['accept', 'reject', 'cancel'] as const)
        if (!action) { throw new Error('Argument "action" must be "accept", "reject", or "cancel".') }
        const delegationId = optBoundedStr(args, 'delegation_id', 80)
        const batchId = optBoundedStr(args, 'batch_id', 80)
        if (Boolean(delegationId) === Boolean(batchId)) { throw new Error('Provide either "delegation_id" or "batch_id", not both.') }
        if (batchId && action !== 'accept') { throw new Error('Argument "batch_id" is only supported when action is "accept".') }
        result = await ctx.services.actOnDelegation(caller, {
          ...(delegationId ? { delegationId } : {}),
          ...(batchId ? { batchId } : {}),
          action,
          feedback: optBoundedStr(args, 'feedback', 4_000),
          note: optBoundedStr(args, 'note', 1_000), reportVersion: optBoundedInt(args, 'report_version', 1, 10_000), openParts: optEnum(args, 'open_parts', ['stop', 'keep'] as const)
        })
        break
      }
      case 'approval_decide':
        if (!ctx.services.decideApproval) { throw new Error('Approvals are unavailable in this session.') }
        result = await ctx.services.decideApproval(caller, parseManagerAnswer(args))
        break
      case 'approval_request':
      case 'model_runs':
      case 'model_stop': {
        const extraOut = await executeDirectExtraCollabTool(name, args, caller, { services: ctx.services, signal: ctx.signal, onNotice: ctx.onNotice })
        result = extraOut.result
        untrustedSourceLabel = extraOut.untrustedSourceLabel
        break
      }
      case 'delegation_list':
        result = await ctx.services.listDelegations(caller, {
          batchId: optBoundedStr(args, 'batch_id', 80),
          activeOnly: args.active_only === true ? true : undefined,
          limit: optBoundedInt(args, 'limit', 1, 50)
        })
        break
      case 'delegation_ask':
      case 'delegation_answer':
      case 'delegation_progress':
        result = await executeDirectDelegationQuestionTool(name, args, caller, ctx.services)
        break
      case 'teammate_send': {
        if (!ctx.services.sendTeammateMessage) { throw new Error('Teammate messaging service is unavailable in this session.') }
        const kind = optEnum(args, 'kind', ['question', 'handoff'] as const)
        if (!kind) { throw new Error('Argument "kind" must be "question" or "handoff".') }
        result = await ctx.services.sendTeammateMessage(caller, {
          toBot: reqBoundedStr(args, 'to_bot', 120), kind, subject: optBoundedStr(args, 'subject', 140),
          body: reqBoundedStr(args, 'body', 16_000), newChat: args.new_chat === true
        })
        break
      }
      case 'teammate_reply': {
        if (!ctx.services.replyTeammateMessage) { throw new Error('Teammate reply service is unavailable in this session.') }
        result = await ctx.services.replyTeammateMessage(caller, {
          messageId: reqBoundedStr(args, 'message_id', 160), body: reqBoundedStr(args, 'body', 16_000)
        })
        break
      }
      case 'dashboard_card_upsert': {
        const status = optEnum<ZtcCardStatus>(args, 'status', [
          'ok',
          'warn',
          'error',
          'info',
          'neutral'
        ])
        const spanRaw = args.span
        if (spanRaw !== undefined && spanRaw !== null && spanRaw !== 1 && spanRaw !== 2) {
          throw new Error('Argument "span" must be 1 or 2.')
        }
        result = await ctx.services.upsertDashboardCard(caller, {
          cardId: reqBoundedStr(args, 'card_id', 80),
          title: reqBoundedStr(args, 'title', 160),
          subtitle: optBoundedStr(args, 'subtitle', 240),
          status,
          markdown: optBoundedStr(args, 'markdown', 24_000),
          metrics: parseMetrics(args.metrics),
          tags: optStrArray(args, 'tags'),
          shared: args.shared === true,
          span: spanRaw === 2 ? 2 : spanRaw === 1 ? 1 : undefined
        })
        break
      }
      case 'pipeline_list':
      case 'pipeline_create':
      case 'pipeline_run':
      case 'pipeline_run_status':
        result = await executeDirectPipelineCollabTool(name, args, caller, ctx.services)
        break
      case 'shared_memory_read': {
        const scope = optEnum(args, 'scope', ['company', 'department'] as const)
        if (!scope) { throw new Error('Argument "scope" must be "company" or "department".') }
        result = await ctx.services.readSharedMemory(caller, {
          scope, departmentId: optBoundedStr(args, 'department_id', 80), query: optBoundedStr(args, 'query', 240)
        })
        break
      }
      case 'shared_memory_write': {
        const scope = optEnum(args, 'scope', ['company', 'department'] as const)
        if (!scope) { throw new Error('Argument "scope" must be "company" or "department".') }
        result = await ctx.services.writeSharedMemory(caller, {
          scope, mode: optEnum(args, 'mode', ['append', 'replace'] as const) ?? 'append',
          text: reqBoundedStr(args, 'text', scope === 'company' ? 2_000 : 120_000),
          departmentId: optBoundedStr(args, 'department_id', 80), reason: optBoundedStr(args, 'reason', 500),
          artifactId: optBoundedStr(args, 'artifact_id', 120)
        })
        break
      }
      case 'company_tool_add':
      case 'company_overview':
      case 'company_checkup':
        result = await executeDirectCompanyCollabTool(name, args, caller, ctx)
        break
      case 'im_send_file':
        if (!ctx.services.sendImFile) {
          throw new Error('IM file delivery service is unavailable in this session.')
        }
        result = await ctx.services.sendImFile(caller, {
          path: reqBoundedStr(args, 'path', 512),
          caption: optBoundedStr(args, 'caption', 800),
          channel: optEnum(args, 'channel', ['feishu', 'telegram'] as const),
          cwd: ctx.cwd ?? '',
          allowedRoots: ctx.allowedRoots,
          readonlyAllowedFiles: ctx.readonlyAllowedFiles,
          secrets: ctx.secrets
        })
        break
      case 'draft_email': {
        if (!ctx.services.draftEmail) { throw new Error('Email draft bridge service is unavailable in this session.') }
        const to = optStrArray(args, 'to') ?? []
        if (to.length === 0) { throw new Error('Argument "to" must contain at least one recipient email address.') }
        result = await ctx.services.draftEmail(caller, {
          to, cc: optStrArray(args, 'cc'), subject: reqBoundedStr(args, 'subject', 500), body: reqBoundedStr(args, 'body', 50_000),
          inReplyTo: optBoundedStr(args, 'in_reply_to', 255), sourceEmailId: optBoundedStr(args, 'source_email_id', 128), secrets: ctx.secrets
        })
        break
      }
      case 'workspace_list':
      case 'code_task_start':
      case 'code_branch_inspect':
      case 'artifact_inspect':
        result = await executeDirectDevAndArtifactCollabTool(name, args, caller, ctx.services)
        break
      case 'subordinate_inspect':
      case 'subordinate_write':
      case 'governance_matrix':
        result = await executeDirectSubordinateCollabTool(name, args, caller, ctx.services)
        break
      case 'run_result':
      case 'automation_create':
      case 'automation_edit':
      case 'automation_trial_accept':
        result = await executeDirectAutomationCollabTool(name, args, caller, ctx.services)
        break
      case 'run_history':
      case 'automation_emergency_stop':
        result = await executeDirectRunsCollabTool(name, args, caller, ctx.services)
        break
      case 'a2a_list_peers':
      case 'a2a_delegate': {
        const extraOut = await executeDirectExtraCollabTool(name, args, caller, {
          services: ctx.services,
          interactionMode: ctx.interactionMode,
          secrets: ctx.secrets,
          pinnedA2aAnchor: ctx.pinnedA2aAnchor,
          signal: ctx.signal,
          onNotice: ctx.onNotice
        })
        result = extraOut.result
        untrustedSourceLabel = extraOut.untrustedSourceLabel
        break
      }
    }
    if (READY_TEXT_TOOLS.has(name) && typeof result.text === 'string') {
      return { text: scrub(result.text), isError: false }
    }
    return {
      text: scrub(JSON.stringify(result, null, 2)),
      isError: false,
      ...(untrustedSourceLabel ? { untrustedSourceLabel } : {})
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return {
      text: scrub(`Error (${name}): ${msg}`),
      isError: true,
      // Always fence remote A2A errors so attacker-controlled peer error messages cannot bypass untrusted framing.
      ...(isPelagoDirectA2aToolName(name)
        ? { untrustedSourceLabel: 'External A2A peer error output' }
        : {})
    }
  }
}
