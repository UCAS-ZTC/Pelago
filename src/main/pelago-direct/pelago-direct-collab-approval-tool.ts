// Carries out a manager's `approval_decide` call.
import type { Bot } from '../../shared/bot-types'
import {
  answerApprovalAsManager,
  type ManagerAnswer
} from '../bots/pelago-org/pelago-approval-manager-answer'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

export async function decideCollabApproval(
  runtime: OrcaRuntimeService,
  manager: Bot,
  answer: ManagerAnswer
): Promise<Record<string, unknown>> {
  const secrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  return answerApprovalAsManager(runtime, manager, {
    ...answer,
    ...(answer.note ? { note: scrubDirectToolText(answer.note, secrets) } : {})
  })
}
