import {
  RequestPermissionResponseSchema,
  type RequestPermissionRequest
} from '../generated/acp-protocol.generated'
import type { AcpPermissionHandler } from '../protocol/acp-permission-requests'
import { acpAnswersRequests } from '../launch/acp-launch-permission-modes'
import type { AcpLaunchSpec } from '../launch/acp-launch-contract'
import { acpRunningPermission } from '../options/acp-live-permission-mode'
import * as childState from '../session/children/acp-structured-child'
import type { AcpStructuredPrompts } from './acp-structured-prompts'

/** A chat's permission answers: none while nobody can answer, Orca's own in full access, else the person's. */
export function acpStructuredPermissionHandler(
  session: () => childState.AcpStructuredChild | null,
  spec: AcpLaunchSpec,
  prompts: AcpStructuredPrompts
): AcpPermissionHandler {
  const isQuestion = (request: RequestPermissionRequest, { dialect }: AcpLaunchSpec): boolean =>
    dialect.request?.('session/request_permission', request)?.body.kind === 'question'
  const decide: AcpPermissionHandler = (request, context) => {
    const child = session()
    if (!childState.isAcpReadySession(child) || !child.turns?.acceptsRequests) {
      // Nobody can answer during Stop, a steer or teardown.
      return { outcome: { outcome: 'cancelled' } }
    }
    const running = acpRunningPermission(child)
    const modeValue = child.options.configOptions.find(
      (option) => option.id === child.options.modeConfigId()
    )?.currentValue
    const fullAccessConfirmed =
      (child.permission === 'full-access' && running === 'full-access') ||
      (child.permission === 'own' &&
        child.launchArgsGrantFullAccess &&
        running === 'own' &&
        modeValue !== undefined &&
        modeValue !== 'plan')
    const ownTool =
      child.spec.agent === 'antigravity'
        ? prompts.employeeActions?.answerOwnTool(request, fullAccessConfirmed)
        : null
    if (ownTool) {
      return ownTool
    }
    // Do not auto-approve questions or permissions outside a confirmed full-access mode.
    if (
      fullAccessConfirmed &&
      acpAnswersRequests(child.spec) &&
      !child.spec.dialect.request?.('session/request_permission', request)
    ) {
      const allow = request.options.find((option) => option.kind === 'allow_once')
      if (allow) {
        return { outcome: { outcome: 'selected', optionId: allow.optionId } }
      }
    }
    const ask = () =>
      prompts
        .handle('session/request_permission', request, context)
        .then((reply) => RequestPermissionResponseSchema.parse(reply))
    // Plan mode, an unknown mode and the agent's own questions stay between the agent and the person.
    const byRules =
      modeValue === 'plan' ||
      running === null ||
      isQuestion(request, child.spec)
        ? null
        : (prompts.employeeActions?.answer(request, context, child, running) ?? null)
    return byRules === null ? ask() : byRules.then((reply) => reply ?? ask())
  }
  const { inputHold } = prompts
  return inputHold
    ? (request, context) => inputHold.permission(request, decide(request, context), isQuestion(request, spec))
    : decide
}
