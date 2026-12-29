// Routes the native `pipeline_*` tool calls to the workflow services.
import { optBoundedInt, optBoundedStr, parseOptionalJsonObject, reqBoundedStr } from './pelago-direct-collab-executor-dev'
import { parseCreatePipelineArgs, PlanFields } from './pelago-direct-collab-pipeline-create-args'
import type { PelagoDirectCollabCaller, PelagoDirectCollabServices } from './pelago-direct-collab-types'

const RUN_ACTIONS = [
  'start',
  'pause',
  'resume',
  'cancel',
  'confirm_plan',
  'try_plan',
  'discard_plan'
] as const

export async function executeDirectPipelineCollabTool(
  name: 'pipeline_list' | 'pipeline_create' | 'pipeline_run' | 'pipeline_run_status',
  args: Record<string, unknown>,
  caller: PelagoDirectCollabCaller,
  services: PelagoDirectCollabServices
): Promise<Record<string, unknown>> {
  switch (name) {
    case 'pipeline_list': {
      const toolsOf = optBoundedStr(args, 'tools_of', 120)
      return services.listPipelines(caller, {
        enabledOnly: args.enabled_only !== false,
        ...(toolsOf ? { toolsOf } : {})
      })
    }
    case 'pipeline_create':
      if (!services.createPipeline) {
        throw new Error('Workflow creation service is unavailable in this session.')
      }
      return services.createPipeline(caller, parseCreatePipelineArgs(args))
    case 'pipeline_run':
      return runPipelineAction(args, caller, services)
    case 'pipeline_run_status':
      return services.getPipelineRunStatus(caller, {
        runId: optBoundedStr(args, 'run_id', 120),
        pipelineId: optBoundedStr(args, 'pipeline_id', 120),
        limit: optBoundedInt(args, 'limit', 1, 25),
        waitSeconds: new PlanFields(args).count('wait_seconds', 0, 120)
      })
  }
}

function runPipelineAction(
  args: Record<string, unknown>,
  caller: PelagoDirectCollabCaller,
  services: PelagoDirectCollabServices
): Promise<Record<string, unknown>> {
  const fields = new PlanFields(args)
  const action = fields.oneOf('action', RUN_ACTIONS) ?? 'start'
  switch (action) {
    case 'start':
      return services.runPipeline(caller, {
        pipelineId: reqBoundedStr(args, 'pipeline_id', 120),
        input: parseOptionalJsonObject(args.input_json, 'input_json'),
        worktreeId: optBoundedStr(args, 'worktree_id', 160)
      })
    case 'pause':
    case 'resume':
    case 'cancel':
      if (!services.controlPipelineRun) {
        throw new Error('Workflow runs cannot be controlled in this session.')
      }
      return services.controlPipelineRun(caller, { runId: fields.text('run_id', 120), control: action })
    case 'confirm_plan':
    case 'try_plan':
    case 'discard_plan': {
      if (!services.answerWorkflowPlan) {
        throw new Error('Workflow plans cannot be answered in this session.')
      }
      const revision = fields.count('revision', 1, 1_000_000)
      if (revision === undefined) {
        throw new Error('"revision" is missing: the number the plan was handed in with.')
      }
      return services.answerWorkflowPlan(caller, {
        pipelineId: fields.text('pipeline_id', 80),
        revision,
        answer: action === 'confirm_plan' ? 'confirm' : action === 'try_plan' ? 'trial' : 'discard'
      })
    }
  }
}
