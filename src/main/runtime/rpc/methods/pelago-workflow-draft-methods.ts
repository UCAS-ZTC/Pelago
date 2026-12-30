// RPC methods for workflow plans that wait for their owner. The desktop and the owner's own command line answer
// every plan; an employee sees and answers their own, and only with what the owner wrote in that chat.
import {
  PelagoWorkflowDraftAnswerParams,
  PelagoWorkflowDraftConfirmParams,
  PelagoWorkflowDraftCreateParams,
  PelagoWorkflowDraftGetParams,
  PelagoWorkflowDraftListParams,
  PelagoWorkflowDraftTrialParams,
  PelagoWorkflowOwnToolsParams
} from '../../../../shared/ztc-bots/pelago-workflow-rpc-params'
import type {
  PelagoWorkflowConfirmSource,
  PelagoWorkflowDraft,
  PelagoWorkflowDraftConfirmResult,
  PelagoWorkflowDraftGetResult,
  PelagoWorkflowDraftListResult,
  PelagoWorkflowDraftTrialResult,
  PelagoWorkflowDraftUndoConfirmResult
} from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { analyzePipelineSecurityScope } from '../../../bots/pelago-pipelines/pelago-pipeline-security-scope'
import {
  confirmWorkflowDraftWithReceipt,
  discardWorkflowDraft,
  tryWorkflowDraft,
  type WorkflowDraftAnswerer
} from '../../../bots/pelago-pipelines/pelago-workflow-draft-answer'
import { undoWorkflowDraftConfirm } from '../../../bots/pelago-pipelines/pelago-workflow-draft-undo'
import { listCollabOwnTools } from '../../../pelago-direct/pelago-direct-collab-pipeline-control'
import { createCollabPipeline } from '../../../pelago-direct/pelago-direct-collab-pipeline-create'
import { parseCreatePipelineArgs } from '../../../pelago-direct/pelago-direct-collab-pipeline-create-args'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { assertHostDesktopOwner } from './bots-caller-gates'
import { resolveRunCallerProvenance } from './pelago-pipeline-caller-provenance'
import { assertDesktopOnlyForPrivilegedPipeline } from './pelago-pipeline-schedule-methods'

type CallerFields = { callerSessionId?: string; botToken?: string }

async function asArgumentError<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
  }
}

type Caller = Awaited<ReturnType<typeof resolveRunCallerProvenance>>

/** The employee whose turn acts for the owner, with the chat it runs in. */
function employeeOf({ isOwner, actsForOwner, callerBot, verifiedSessionId }: Caller) {
  if (isOwner) {
    throw new InvalidArgumentError(
      'Run this from an employee\u2019s chat. On your own, make the workflow in Pelago, or save a full definition with `bot pipeline upsert`.'
    )
  }
  if (!callerBot || callerBot.paused || !verifiedSessionId || !actsForOwner) {
    throw new InvalidArgumentError(
      'Only an employee whose current turn acts for the owner can do this.'
    )
  }
  return { bot: callerBot, sessionId: verifiedSessionId }
}

async function answererOf(
  context: RpcContext,
  caller: Caller,
  params: CallerFields & { pipelineId: string }
): Promise<WorkflowDraftAnswerer> {
  if (!caller.isOwner) {
    return { kind: 'employee', ...employeeOf(caller) }
  }
  const { pelagoPipelines } = context.runtime
  const draft = await pelagoPipelines.getDraft(params.pipelineId)
  if (draft) {
    const allDefs = await pelagoPipelines.listDefinitions(false)
    const scope = analyzePipelineSecurityScope(allDefs, draft.definition.rootNode, draft.pipelineId)
    assertDesktopOnlyForPrivilegedPipeline(
      context,
      {
        hasShell: scope.hasShell,
        hasWriteFile: scope.hasWriteFile,
        hasIm: scope.hasIm,
        hasRemote: scope.hasRemote,
        hasSchedule: Boolean(draft.definition.schedule)
      },
      params
    )
  }
  return { kind: 'owner' }
}

async function visibleDrafts(context: RpcContext, caller: Caller): Promise<PelagoWorkflowDraft[]> {
  const drafts = await context.runtime.pelagoPipelines.listDrafts()
  if (caller.isOwner) {
    return drafts
  }
  return caller.actsForOwner && caller.callerBot
    ? drafts.filter((draft) => draft.createdByBotId === caller.callerBotId)
    : []
}

export const PELAGO_WORKFLOW_DRAFT_METHODS_RPC = [
  defineMethod({
    name: 'pelago.pipelines.drafts.list',
    permission: 'workspace',
    params: PelagoWorkflowDraftListParams,
    handler: async (params, context): Promise<PelagoWorkflowDraftListResult> => ({
      drafts: await visibleDrafts(context, await resolveRunCallerProvenance(context, params))
    })
  }),

  defineMethod({
    name: 'pelago.pipelines.drafts.get',
    permission: 'workspace',
    params: PelagoWorkflowDraftGetParams,
    handler: async (params, context): Promise<PelagoWorkflowDraftGetResult> => ({
      draft:
        (await visibleDrafts(context, await resolveRunCallerProvenance(context, params))).find(
          (draft) => draft.pipelineId === params.pipelineId
        ) ?? null
    })
  }),

  defineMethod({
    name: 'pelago.pipelines.drafts.create',
    permission: 'workspace',
    params: PelagoWorkflowDraftCreateParams,
    handler: async (params, context) => {
      const { bot, sessionId } = employeeOf(await resolveRunCallerProvenance(context, params))
      return asArgumentError(async () => {
        const made = await createCollabPipeline(
          context.runtime,
          bot,
          sessionId,
          parseCreatePipelineArgs(params.plan)
        )
        return {
          draft: await context.runtime.pelagoPipelines.getDraft(String(made.pipelineId)),
          text: String(made.text)
        }
      })
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.drafts.trial',
    permission: 'workspace',
    params: PelagoWorkflowDraftTrialParams,
    handler: async (params, context): Promise<PelagoWorkflowDraftTrialResult> => {
      const caller = await resolveRunCallerProvenance(context, params)
      if (caller.isOwner) {
        assertHostDesktopOwner(
          context,
          'Workflow plans must be tried in Pelago on the desktop host, not from the command line.'
        )
      }
      const by = await answererOf(context, caller, params)
      const { pipelineId, revision, input } = params
      return asArgumentError(async () => ({
        runId: await tryWorkflowDraft(context.runtime, { pipelineId, revision, by, values: input })
      }))
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.drafts.confirm',
    permission: 'workspace',
    params: PelagoWorkflowDraftConfirmParams,
    handler: async (params, context): Promise<PelagoWorkflowDraftConfirmResult> => {
      const caller = await resolveRunCallerProvenance(context, params)
      // Any local-cli process runs as the same OS user and could be an employee subprocess that stripped
      // env markers, so owner-level plan confirmation always requires the desktop host surface.
      if (caller.isOwner) {
        assertHostDesktopOwner(
          context,
          'Workflow plans must be confirmed in Pelago on the desktop host, not from the command line.'
        )
      }
      const by = await answererOf(context, caller, params)
      const source: PelagoWorkflowConfirmSource =
        by.kind === 'owner'
          ? (params.confirmSource ?? 'automations_page')
          : context.caller?.kind === 'local-cli'
            ? 'cli'
            : 'employee_chat'
      const { pipelineId, revision } = params
      return asArgumentError(() =>
        confirmWorkflowDraftWithReceipt(context.runtime, { pipelineId, revision, by, source })
      )
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.drafts.undoConfirm',
    permission: 'workspace',
    params: PelagoWorkflowDraftAnswerParams,
    handler: async (params, context): Promise<PelagoWorkflowDraftUndoConfirmResult> => {
      assertHostDesktopOwner(
        context,
        'Undoing a workflow plan confirmation requires the desktop host.'
      )
      const { pipelineId, revision } = params
      return asArgumentError(async () => ({
        restored: true as const,
        draft: await undoWorkflowDraftConfirm(context.runtime, { pipelineId, revision })
      }))
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.drafts.discard',
    permission: 'workspace',
    params: PelagoWorkflowDraftAnswerParams,
    handler: async (params, context): Promise<{ discarded: true }> => {
      const caller = await resolveRunCallerProvenance(context, params)
      if (caller.isOwner) {
        assertHostDesktopOwner(
          context,
          'Workflow plans must be discarded in Pelago on the desktop host, not from the command line.'
        )
      }
      const by: WorkflowDraftAnswerer = caller.isOwner
        ? { kind: 'owner' }
        : { kind: 'employee', ...employeeOf(caller) }
      const { pipelineId, revision } = params
      return asArgumentError(async () => {
        await discardWorkflowDraft(context.runtime, { pipelineId, revision, by })
        return { discarded: true as const }
      })
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.ownTools',
    permission: 'workspace',
    params: PelagoWorkflowOwnToolsParams,
    handler: async (params, context) => {
      const { bot } = employeeOf(await resolveRunCallerProvenance(context, params))
      return asArgumentError(() => listCollabOwnTools(context.runtime, bot, params.employee))
    }
  })
] as const
