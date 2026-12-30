// Applies an owner-approved `bot.create` governance proposal with department and model-policy checks.
import type { Bot } from '../../../shared/bot-types'
import { BotCreate } from '../../../shared/rpc-contract/bots-params'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { applyDepartmentMemberAssign } from './pelago-department-mutations'
import { assertBotConfiguredModelAllowed } from './pelago-department-policy-guard'

export async function applyApprovedBotCreateProposal(
  runtime: OrcaRuntimeService,
  payload: Record<string, unknown>
): Promise<{ beforeJson: string; afterJson: string; auditTargetId: string }> {
  const parsed = BotCreate.safeParse(payload)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]?.message ?? 'invalid parameters'
    throw new InvalidArgumentError(`Invalid bot.create proposal payload: ${issue}`)
  }
  if (
    parsed.data.fromShare ||
    parsed.data.fromOffer ||
    parsed.data.fromTemplate ||
    parsed.data.handOff ||
    parsed.data.takingOver ||
    parsed.data.importFrom
  ) {
    throw new InvalidArgumentError(
      'Governance bot.create proposals do not support share, offer, template, hand-off, or import payloads.'
    )
  }
  const { departmentId: rawDepartmentId, ...safeCreateInput } = parsed.data
  const departmentId = rawDepartmentId ?? safeCreateInput.org?.departmentId ?? undefined
  if (departmentId) {
    const departments = await runtime.pelagoOrg.listDepartments()
    if (!departments.some((entry) => entry.deptId === departmentId)) {
      throw new InvalidArgumentError(`Department not found: ${departmentId}`)
    }
  }
  const requestedAgent = safeCreateInput.agent ?? 'pelago-direct'
  const effectiveOrg = departmentId
    ? { ...(safeCreateInput.org ?? { role: 'member' as const }), departmentId }
    : safeCreateInput.org
  await assertBotConfiguredModelAllowed(
    runtime,
    {
      id: '__pending_subordinate__',
      name: safeCreateInput.name,
      agent: requestedAgent,
      org: effectiveOrg
    } as Bot,
    requestedAgent,
    safeCreateInput.launch?.model
  )
  let created = await runtime.bots.create(safeCreateInput)
  if (departmentId) {
    try {
      await applyDepartmentMemberAssign(runtime, departmentId, [created.id], true)
    } catch (assignErr) {
      await runtime.bots.delete({ botId: created.id, deleteFolder: true }).catch(() => {})
      throw assignErr
    }
    created = runtime.bots.list().find((entry) => entry.id === created.id) ?? created
  }
  return {
    auditTargetId: created.id,
    beforeJson: JSON.stringify({ existed: false }),
    afterJson: JSON.stringify({
      botId: created.id,
      name: created.name,
      ...(departmentId ? { departmentId } : {})
    })
  }
}
