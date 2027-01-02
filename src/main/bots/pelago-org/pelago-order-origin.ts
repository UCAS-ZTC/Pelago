// Most people do not fill in a task: they tell an employee in a chat what they want. Their words then belong to what is
// handed out in that turn just as the words of a task do, and go down with it.
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { orderContextOf, ordersAbove, type OrderContext } from './pelago-delegation-order'
import type { PelagoDelegationDispatchInput, PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import type { OrderNote } from './pelago-order-note-queries'
import type { PelagoOrgRemote } from './pelago-org-ops'
import type { PelagoDelegationQuestionRecord } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'

async function saidInThisTurn(
  deps: PelagoSupervisorDeps,
  { issuerBot, issuerSessionId }: Pick<PelagoDelegationDispatchInput, 'issuerBot' | 'issuerSessionId'>,
  now: number
): Promise<OrderNote | null> {
  const said =
    issuerBot && issuerSessionId
      ? await deps.ownerWordsOfTurn?.(issuerSessionId).catch(() => null)
      : null
  if (!said || !issuerBot) {
    return null
  }
  const secrets = deps.collectVaultSecrets ? await deps.collectVaultSecrets().catch(() => []) : []
  const ownerWords = scrubDirectToolText(said.words, secrets).trim()
  return ownerWords
    ? { noteId: `said:${said.id}`, kind: 'origin', fromBotId: issuerBot.id, text: '', ownerWords, outside: false, createdAt: now }
    : null
}

/** What a task about to be handed out is part of. One cut from another task has the words of that one. */
export async function orderContextForDispatch(
  deps: PelagoSupervisorDeps,
  input: PelagoDelegationDispatchInput,
  parentDelegationId: string | null,
  now: number
): Promise<OrderContext> {
  const said = parentDelegationId ? null : await saidInThisTurn(deps, input, now)
  return orderContextOf(
    deps.store(),
    {
      delegationId: '',
      parentDelegationId,
      batchId: input.batchId?.trim() || null,
      issuerBotId: input.issuerBot?.id ?? null
    },
    said
  )
}

/** What a task that begins is part of; from here on its employee knows what holds now. */
export async function orderContextToGive(
  store: PelagoOrgRemote,
  record: PelagoDelegationRecord
): Promise<OrderContext> {
  const order = await orderContextOf(store, record)
  await noteGiven(store, record.delegationId, order)
  return order
}

async function noteGiven(store: PelagoOrgRemote, delegationId: string, { agreement }: OrderContext): Promise<void> {
  if (agreement) {
    await store.notePartsGiven([delegationId], agreement.version, 0).catch((error: unknown) => {
      console.warn('[pelago-org] could not note which version a task was given', error)
    })
  }
}

/** Keeps the owner's words with the new first task, for everybody who joins later. */
export async function keepOrigin(
  deps: PelagoSupervisorDeps,
  delegationId: string,
  order: OrderContext
): Promise<void> {
  const { above, origin } = order
  await noteGiven(deps.store(), delegationId, order)
  if (above.length === 0 && origin) {
    await deps.store().saveOrderNote([delegationId], origin).catch((error: unknown) => {
      console.warn('[pelago-org] could not keep what the owner said with a task', error)
    })
  }
}

/** An answer of the owner changes the order like any other word of theirs: "at most 50 people" has to reach whoever
 *  still reads "60 people" in the original. */
export async function keepOwnerAnswer(
  deps: PelagoSupervisorDeps,
  task: PelagoDelegationRecord,
  { questionId, questionText, askerBotId, answeredByBotId, answerText, answeredAt }: PelagoDelegationQuestionRecord
): Promise<void> {
  if (answeredByBotId !== null || !askerBotId || !answerText) {
    return
  }
  try {
    const store = deps.store()
    const top = (await ordersAbove(store, task))[0] ?? task
    await store.saveOrderNote([top.delegationId], {
      noteId: `answer:${questionId}`,
      kind: 'answer',
      fromBotId: askerBotId,
      text: questionText,
      ownerWords: answerText,
      outside: false,
      createdAt: answeredAt ?? task.updatedAt
    })
  } catch (error) {
    console.warn('[pelago-org] could not keep an answer of the owner with the order', error)
  }
}
