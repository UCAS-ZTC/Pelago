// The answers of those who were asked about a change, on their way to whoever gave out the parts.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import { changeMessageId, isBeingAsked } from './pelago-change-message'
import { changeAnswersPrompt, type CheckedPart } from './pelago-change-prompts'
import { resolveHasSuperiorForDelegation } from './pelago-delegation-batch-interim-prompt'
import { botNames } from './pelago-delegation-order'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { sendDelegationWakeWithExternalTaint } from './pelago-delegation-wake-guard'
import { resolveSuperiorTargetForDelegation } from './pelago-delegation-wake'
import type { PelagoOrgRemote } from './pelago-org-ops'

/** The answers of parts that come back together, for the message that brings them. */
export async function answersAbout(
  store: PelagoOrgRemote,
  tasks: readonly PelagoDelegationRecord[]
): Promise<CheckedPart[]> {
  const ids = new Map(tasks.map((task) => [task.delegationId, task]))
  try {
    return (await store.listOpenParts()).flatMap((part) => {
      const task = ids.get(part.delegationId)
      return task && !isBeingAsked(part) ? [{ task, part }] : []
    })
  } catch (error) {
    console.warn('[pelago-org] could not read the answers to a change', error)
    return []
  }
}

export async function noteAnswersTold(store: PelagoOrgRemote, parts: readonly CheckedPart[], now: number): Promise<void> {
  for (const { part } of parts) {
    await store.patchPartVersion(part.delegationId, { isTold: true, isUnseen: false }, now, part.version)
  }
}

export async function tellAnswers(deps: PelagoSupervisorDeps, parts: readonly CheckedPart[], now: number): Promise<void> {
  const store = deps.store()
  const bots = deps.listBots()
  const first = parts[0]!.task
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  const { bot, sessionId } = resolveSuperiorTargetForDelegation(bots, first, departments)
  if (bot) {
    const version = Math.max(...parts.map(({ part }) => part.version))
    const ids = parts.map(({ part }) => part.delegationId)
    const askedAt = Math.max(...parts.map(({ part }) => part.askedAt))
    const prompt = changeAnswersPrompt({
      parts,
      version,
      nameOf: botNames(bots),
      usesTools: callsPelagoTools(bot.agent, sessionId ?? bot.chatSessionId),
      hasSuperior: await resolveHasSuperiorForDelegation(deps, bots, bot, departments, first.parentDelegationId)
    })
    const messageId = changeMessageId(`answers:${ids[0]}`, `v${version}:${ids.join(',')}`, askedAt, now)
    await sendDelegationWakeWithExternalTaint(deps, bot, sessionId, prompt, { messageId }, parts.map(({ task }) => task))
  }
  await noteAnswersTold(store, parts, now)
}
