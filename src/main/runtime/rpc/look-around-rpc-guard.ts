import { lookAroundOrchestrationAllowed } from '../../bots/bot-look-around-orchestration'
import { LOOK_AROUND_REFUSAL, REPLY_ONLY_REFUSAL } from '../../bots/bot-look-around-policy'
import type { BotLookAroundStore } from '../../bots/bot-look-around-store'
import { PELAGO_EMPLOYEE_TOOL_RUN_METHOD } from '../../../shared/ztc-bots/pelago-employee-tool-contract'
import { InvalidArgumentError } from './core'
import { getContextBotCliAuth } from './server/bot-cli-auth-tokens'

const LOOK_AROUND_BLOCKED_PELAGO_METHODS = new Set([
  'pelago.models.botRun',
  'pelago.models.botStop',
  'pelago.models.botSwitch',
  'pelago.artifacts.extract',
  'pelago.artifacts.verify',
  'pelago.artifacts.remove',
  'pelago.artifacts.linkMemory',
  'pelago.pipelines.upsert',
  'pelago.pipelines.toggle',
  'pelago.pipelines.delete',
  'pelago.pipelines.schedule.set',
  'pelago.pipelines.run',
  'pelago.pipelines.runs.pause',
  'pelago.pipelines.runs.resume',
  'pelago.pipelines.runs.cancel',
  'pelago.pipelines.runs.decideGate',
  'pelago.pipelines.runs.applyChanges',
  'pelago.pipelines.runs.rollbackChanges',
  'pelago.pipelines.runs.discardChanges',
  'pelago.pipelines.eval.compare',
  'pelago.pipelines.drafts.create',
  'pelago.pipelines.drafts.trial',
  'pelago.pipelines.drafts.confirm',
  'pelago.pipelines.drafts.undoConfirm',
  'pelago.pipelines.drafts.discard',
  'events.emit',
  'events.return.set',
  'events.rules.upsert',
  'events.rules.toggle',
  'events.rules.delete',
  'events.replay',
  PELAGO_EMPLOYEE_TOOL_RUN_METHOD,
  'bots.memory.forget',
  'bots.memory.edit',
  'bots.memory.undo',
  'bots.org.assign',
  'bots.org.configureBot',
  'bots.org.subordinate.memoryWrite',
  'bots.org.subordinate.skillWrite',
  'bots.org.departments.upsert',
  'bots.org.departments.delete',
  'bots.org.departments.assign',
  'bots.org.departments.memory.save',
  'bots.org.departments.memory.forget',
  'bots.org.groupMeta.set',
  'bots.delegation.dispatch',
  'bots.delegation.report',
  'bots.delegation.escalate',
  'bots.delegation.action',
  'bots.shared.saveSoul',
  'bots.shared.saveDefaults',
  'bots.shared.memory.add',
  'bots.shared.memory.edit',
  'bots.shared.memory.forget',
  'bots.shared.memory.undo',
  'bots.shared.topic.write',
  'bots.shared.skills.add',
  'bots.shared.skills.remove',
  'bots.cards.upsert',
  'bots.cards.patchPoint',
  'bots.cards.remove'
])

/** An orchestration call from a look-around run may only read: no workers, runs or messages. A
 *  tidy-up run calls nothing: its inputs are all in its prompt. */
export function assertLookAroundMayCall(
  // Runtime test fakes may omit the store.
  runtime: { lookAround?: Partial<Pick<BotLookAroundStore, 'botOfLook' | 'botOfTidyUp'>> },
  request: { method: string; orchestrationCompatibilityEvidence?: { agentSessionId?: string } },
  pairedDeviceId: string | undefined,
  params?: unknown,
  context?: object
): void {
  if (pairedDeviceId !== undefined) {
    return
  }
  const botCliAuth = getContextBotCliAuth(context)
  const isBlockedMethod =
    (request.method.startsWith('orchestration.') &&
      !lookAroundOrchestrationAllowed(request.method)) ||
    LOOK_AROUND_BLOCKED_PELAGO_METHODS.has(request.method)
  if (
    botCliAuth !== null &&
    botCliAuth.kind !== 'session' &&
    (LOOK_AROUND_BLOCKED_PELAGO_METHODS.has(request.method) ||
      (botCliAuth.kind === 'shared-tool-process' && isBlockedMethod))
  ) {
    throw new InvalidArgumentError(
      'Workspace or shared tool processes cannot invoke privileged Pelago or restricted orchestration RPCs.'
    )
  }
  const authSessionId = botCliAuth?.kind === 'session' ? botCliAuth.sessionId : undefined
  const sessionId = request.orchestrationCompatibilityEvidence?.agentSessionId
  const caller =
    typeof params === 'object' && params !== null && 'callerSessionId' in params
      ? params.callerSessionId
      : undefined
  for (const id of [authSessionId, sessionId, caller]) {
    if (typeof id === 'string' && id && runtime.lookAround?.botOfTidyUp?.(id)) {
      throw new InvalidArgumentError(REPLY_ONLY_REFUSAL)
    }
  }
  const lookSession =
    (authSessionId && runtime.lookAround?.botOfLook?.(authSessionId)) ||
    (sessionId && runtime.lookAround?.botOfLook?.(sessionId)) ||
    (typeof caller === 'string' && caller && runtime.lookAround?.botOfLook?.(caller))
  const tool =
    typeof params === 'object' && params !== null && 'tool' in params ? params.tool : undefined
  const isReadOnlyLookAroundTool =
    request.method === PELAGO_EMPLOYEE_TOOL_RUN_METHOD &&
    (tool === 'company_overview' || tool === 'company_checkup' || tool === 'run_history' || tool === 'read_file')
  if (lookSession && isBlockedMethod && !isReadOnlyLookAroundTool) {
    throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
  }
}
