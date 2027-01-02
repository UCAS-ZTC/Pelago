// Parts that were handed in before something changed. Each remembers the version it was made from; when the matter moves
// on, its maker is asked once whether the change touches it, and whoever gave out the parts gets all answers together.
//
// Before, those parts were only listed to whoever passed the change on, who had to remember to send each one back.
import { isQuietBotResult } from '../../../shared/bot-quiet-result'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { DELEGATION_UPDATE_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import { markOutsideWords } from '../../../shared/ztc-bots/pelago-outside-words'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { PartVersion } from './pelago-agreement-queries'
import { tellAnswers } from './pelago-change-answers'
import { changeKey, changeMessageId, gatheredChanges, hasReadChange, isBeingAsked } from './pelago-change-message'
import { changeCheckPrompt, type CheckedPart } from './pelago-change-prompts'
import { moveWaitingTasks } from './pelago-delegation-after'
import { chatGoesOn } from './pelago-delegation-chat-turn'
import { onlyAsksOrAnnounces } from './pelago-delegation-last-words'
import { botNames, ordersAbove } from './pelago-delegation-order'
import { sendQuestionMessage } from './pelago-delegation-question-delivery'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { delegationsReadExternalContent } from './pelago-delegation-wake-guard'
import {
  isBatchDelegationPolicy,
  notifyBatchBarrierIfComplete,
  resolveSuperiorTargetForDelegation
} from './pelago-delegation-wake'
import { isHandedIn, sameChat } from './pelago-order-people'
import type { PelagoOrgRemote } from './pelago-org-ops'

/** Only against a pasted book where one sentence was asked for. */
const MAX_ANSWER_CHARS = 4_000

async function isMatterOver(store: PelagoOrgRemote, task: PelagoDelegationRecord): Promise<boolean> {
  const top = (await ordersAbove(store, task))[0]
  return top !== undefined && (top.status === 'canceled' || (top.issuerBotId === null && top.status === 'accepted'))
}

/** A part that was handed in, or even accepted, may be handed in again while it is asked about a change. */
export async function mayAnswerChange(store: PelagoOrgRemote, task: PelagoDelegationRecord): Promise<boolean> {
  if (!isHandedIn(task)) {
    return false
  }
  try {
    const part = await store.readPartVersion(task.delegationId)
    return part !== null && part.check !== null && !part.isCorrected && !(await isMatterOver(store, task))
  } catch (error) {
    console.warn('[pelago-org] could not look whether a part is asked about a change', error)
    return false
  }
}

/** Notes which version a report was made from. True when whoever gave the task out hears of it with the other answers. */
export async function noteHandedIn(
  deps: PelagoSupervisorDeps,
  task: PelagoDelegationRecord,
  now: number
): Promise<boolean> {
  const store = deps.store()
  const part = await store.readPartVersion(task.delegationId)
  if (!part) {
    return false
  }
  const chat = (isBeingAsked(part) ? part.chat : null) ?? task.assigneeSessionId
  const madeFrom = (await hasReadChange(deps, part, chat)) ? part.given : part.before
  const isAwaited = part.check !== null && !part.isTold
  if (madeFrom >= part.version) {
    await store.patchPartVersion(
      task.delegationId,
      { madeFrom, ...(part.check === null ? {} : { check: 'answered', isCorrected: true, answer: null }) },
      now,
      part.version
    )
    return isAwaited
  }
  await store.patchPartVersion(
    task.delegationId,
    {
      madeFrom,
      // It is on its way to the chat already, and opens the next turn there.
      check: part.given === part.version ? 'sent' : 'due',
      chat,
      askedAt: now,
      answer: null,
      isCorrected: false,
      isUnseen: true,
      isTold: false
    },
    now,
    part.version
  )
  return task.issuerBotId !== null
}

/** The end of a turn in a chat that was asked: its closing words are the answer, unless it handed in again. */
export async function noteChangeAnswer(
  deps: PelagoSupervisorDeps,
  now: number,
  input: { sessionId: string; turnId?: string; outcome: string; assistantText?: string }
): Promise<void> {
  const store = deps.store()
  const asked = (await store.listOpenParts()).filter(
    ({ check, chat }) => (check === 'sent' || check === 'silent') && chat === input.sessionId
  )
  for (const part of asked) {
    const hasRead =
      (await hasReadChange(deps, part, input.sessionId, input.turnId)) ||
      // Nothing waits in the chat any more, so it was in this turn.
      !(await chatGoesOn(deps, input.sessionId, input.turnId))
    if (!hasRead || deps.hasActiveWorkersForSession(input.sessionId)) {
      continue
    }
    const secrets = (await deps.collectVaultSecrets?.().catch(() => [])) ?? []
    const said = scrubDirectToolText(input.assistantText ?? '', secrets).trim()
    const words = input.outcome === 'success' && !isQuietBotResult(said) ? said : ''
    await store.patchPartVersion(
      part.delegationId,
      {
        check: words && !onlyAsksOrAnnounces(words) ? 'answered' : 'silent',
        answer: words.length > MAX_ANSWER_CHARS ? `${words.slice(0, MAX_ANSWER_CHARS)}\n(cut here; the rest stands in the chat of this task)` : words || null
      },
      now,
      part.version
    )
  }
  if (asked.length > 0) {
    await moveChangeChecks(deps, now)
  }
}

async function ask(
  deps: PelagoSupervisorDeps,
  { task, part }: CheckedPart,
  inputs: readonly CheckedPart[],
  now: number
): Promise<void> {
  const store = deps.store()
  const bots = deps.listBots()
  const id = task.delegationId
  const bot = bots.find((one) => one.id === task.assigneeBotId)
  const chat = task.assigneeSessionId
  const agreement = await store.readAgreement([((await ordersAbove(store, task))[0] ?? task).delegationId])
  let sent: { sessionId: string | null; delivered: boolean } = { sessionId: chat, delivered: false }
  if (bot && !bot.paused && chat && agreement) {
    const messageId = changeMessageId(changeKey(id), `v${part.version}`, agreement.change?.createdAt ?? now, now)
    // Only the newest version counts: an older question nobody read yet goes.
    await deps.withdrawQueuedDelegationWakes?.(bot, chat, changeKey(id), { keepMessageId: messageId }).catch(() => undefined)
    const isOutside =
      agreement.outside || agreement.change?.outside === true || delegationsReadExternalContent(inputs.map((one) => one.task))
    const prompt = changeCheckPrompt({ task, agent: bot.agent, sessionId: chat, agreement, inputs, nameOf: botNames(bots) })
    sent = await sendQuestionMessage(deps, bot, chat, prompt, {
      taskKind: task.routing?.taskKind ?? 'delegation_general',
      messageId,
      delivery: 'queue',
      ...(isOutside ? { readExternalContent: true, source: markOutsideWords(DELEGATION_UPDATE_SOURCE) } : {})
    }).catch((error: unknown) => {
      console.warn('[pelago-org] could not ask about a change', error)
      return { sessionId: chat, delivered: false }
    })
  }
  const asked = await store.patchPartVersion(
    id,
    sent.delivered
      ? { check: 'sent', chat: sent.sessionId ?? chat, askedAt: now, given: part.version, givenAt: now, before: part.given }
      : { check: 'silent', answer: null },
    now,
    part.version
  )
  if (asked && sent.delivered) {
    deps.armWatchdog?.()
    await holdBackReport(deps, asked, task, now)
    // What was cut from this part and looked at before it stands in the same message.
    for (const { task: below } of inputs) {
      if (below.parentDelegationId === id) {
        await store.patchPartVersion(below.delegationId, { isTold: true, isUnseen: false }, now, part.version)
      }
    }
  }
}

/** The report still waits unread for whoever gave the part out: it comes with the answer instead of before it. */
async function holdBackReport(
  deps: PelagoSupervisorDeps,
  part: PartVersion,
  task: PelagoDelegationRecord,
  now: number
): Promise<void> {
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  const { bot, sessionId } = resolveSuperiorTargetForDelegation(deps.listBots(), task, departments)
  if (!bot || part.isUnseen || task.status !== 'submitted' || !deps.withdrawQueuedDelegationWakes) {
    return
  }
  const store = deps.store()
  // Noted first: shown twice is better than never.
  await store.patchPartVersion(part.delegationId, { isUnseen: true }, now, part.version)
  const held = await deps.withdrawQueuedDelegationWakes(bot, sessionId, part.delegationId).catch(() => 0)
  if (!held) {
    await store.patchPartVersion(part.delegationId, { isUnseen: false }, now, part.version)
  }
}

/** What is open, without parts that are at work again, stopped or of a matter that is over. */
async function openParts(deps: PelagoSupervisorDeps, now: number): Promise<CheckedPart[]> {
  const store = deps.store()
  const open: CheckedPart[] = []
  for (const part of await store.listOpenParts()) {
    const task = await store.getDelegation(part.delegationId)
    if (!task || !isHandedIn(task) || (await isMatterOver(store, task))) {
      await store.patchPartVersion(part.delegationId, { check: null }, now, part.version)
      continue
    }
    const isOverdue =
      part.check === 'sent' && now - part.askedAt > task.timeoutMs && !(part.chat && deps.isTurnRunning?.(part.chat))
    if (isOverdue) {
      await store.patchPartVersion(part.delegationId, { check: 'silent', answer: null }, now, part.version)
    }
    open.push({ task, part: isOverdue ? { ...part, check: 'silent', answer: null } : part })
  }
  return open
}

const groupOf = ({ issuerBotId, issuerSessionId, parentDelegationId }: PelagoDelegationRecord): string =>
  `${issuerBotId}|${issuerSessionId && sameChat(issuerSessionId)}|${parentDelegationId}`

/** One round: asks whose turn it is, and passes on what is complete. True when somebody was asked. */
async function moveOnce(deps: PelagoSupervisorDeps, now: number): Promise<boolean> {
  const store = deps.store()
  const open = await openParts(deps, now)
  if (open.length === 0) {
    return false
  }
  const waiting = new Set(open.filter(({ part }) => isBeingAsked(part)).map(({ part }) => part.delegationId))
  const notYet = new Set([...gatheredChanges(deps).values()].flatMap(({ partIds }) => partIds))
  let hasAsked = false
  for (const one of open.filter(({ part }) => part.check === 'due' && !notYet.has(part.delegationId))) {
    const id = one.task.delegationId
    const before = await store.listTasksBefore(id)
    const isInput = ({ task }: CheckedPart): boolean => task.parentDelegationId === id || before.includes(task.delegationId)
    const inputs = open.filter(isInput)
    // It builds on parts that are being looked at: asked after them, it hears of both at once.
    if (!inputs.some(({ part }) => isBeingAsked(part))) {
      await ask(deps, one, inputs, now)
      hasAsked = true
    }
  }
  if (hasAsked) {
    return true
  }
  const groups = new Map<string, CheckedPart[]>()
  for (const one of open) {
    groups.set(groupOf(one.task), [...(groups.get(groupOf(one.task)) ?? []), one])
  }
  for (const parts of groups.values()) {
    const { parentDelegationId } = parts[0]!.task
    if (parts.some(({ part }) => isBeingAsked(part)) || (parentDelegationId && waiting.has(parentDelegationId))) {
      continue
    }
    // The closing message of a batch is still to come and brings its answers along.
    const rest: CheckedPart[] = []
    for (const one of parts) {
      const { batchId, notifyPolicy, batchNotifiedAt } = one.task
      const isWithBatch =
        batchId !== null &&
        isBatchDelegationPolicy(notifyPolicy) &&
        (batchNotifiedAt ?? null) === null &&
        (await notifyBatchBarrierIfComplete(deps, one.task, now)) !== 'already_notified'
      const isTold = (await store.readPartVersion(one.part.delegationId))?.isTold
      if (!isWithBatch && !isTold) {
        rest.push(one)
      }
    }
    if (rest.length > 0) {
      await tellAnswers(deps, rest, now)
    }
  }
  return false
}

const moving = new WeakSet<PelagoSupervisorDeps>()
const moveAgain = new WeakSet<PelagoSupervisorDeps>()

/** Called when something changes, when a part is handed in or answered, and by the regular sweep, which also covers a
 *  restart in between. */
export async function moveChangeChecks(deps: PelagoSupervisorDeps, now: number): Promise<void> {
  moveAgain.add(deps)
  if (moving.has(deps)) {
    return
  }
  moving.add(deps)
  try {
    while (moveAgain.delete(deps)) {
      if (await moveOnce(deps, now)) {
        moveAgain.add(deps)
      }
    }
    // A task that builds on a part which was looked at again may begin now.
    await moveWaitingTasks(deps, now)
  } catch (error) {
    console.warn('[pelago-org] could not go on with the parts a change may touch', error)
  } finally {
    moving.delete(deps)
  }
}
