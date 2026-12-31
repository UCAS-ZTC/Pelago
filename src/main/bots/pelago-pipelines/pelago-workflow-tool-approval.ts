// Whether the owner's yes to a workflow plan covers a call to one of their own tools. Asked by the host at the
// moment of the call; everything is read from its own records, nothing from the employee. In doubt: not covered.
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import type { PelagoPipelineTriggerKind } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { pipelineRunMayUseTools } from './pelago-pipeline-signals'
import { stepOfSession } from './pelago-pipeline-tool-record'

/** For the audit: which plan the call stands on. */
export type WorkflowCallApproval = {
  workflow: string
  pipelineId: string
  version: number
  runId: string
  trial: boolean
}

/** Started by the owner, by an employee for the owner, or by the clock the owner confirmed. A run an event,
 *  a chat app, another workflow or another computer started asks for each call. */
const COVERED_TRIGGERS: ReadonlySet<PelagoPipelineTriggerKind> = new Set(['owner', 'bot', 'schedule'])

export async function workflowApprovalOfCall(
  runtime: Pick<OrcaRuntimeService, 'pelagoPipelines'>,
  call: {
    sessionId: string
    /** From `classifyMcpApprovalBoundary`: null there, and never asked here, for what the server calls destructive. */
    matterKey: string
    readOnlyHint: boolean
    governancePolicy: PelagoGovernancePolicy
  }
): Promise<WorkflowCallApproval | null> {
  const step = stepOfSession(call.sessionId)
  if (!step || call.governancePolicy === 'approval') {
    return null
  }
  const store = runtime.pelagoPipelines.store()
  const [run, definition, given] = await Promise.all([
    store.getRun(step.runId),
    store.getDefinitionForRun(step.runId),
    store.getApprovalForRun(step.runId)
  ])
  if (
    !run ||
    !definition ||
    !given ||
    run.status !== 'working' ||
    !pipelineRunMayUseTools(run) ||
    !COVERED_TRIGGERS.has(run.triggerKind)
  ) {
    return null
  }
  const trial = run.cursor.trialOfRevision !== undefined
  // The run, the workflow as it is saved now and the owner's yes must be one and the same version.
  const sameVersion = trial
    ? given.version === null
    : given.version === run.pipelineVersion && definition.version === run.pipelineVersion
  const covered = given.approval.toolGrants.some(
    (grant) =>
      grant.nodeId === step.nodeId &&
      grant.key === call.matterKey &&
      (!grant.readOnly || call.readOnlyHint)
  )
  return sameVersion && covered
    ? {
        workflow: run.pipelineName,
        pipelineId: run.pipelineId,
        version: run.pipelineVersion,
        runId: run.runId,
        trial
      }
    : null
}
