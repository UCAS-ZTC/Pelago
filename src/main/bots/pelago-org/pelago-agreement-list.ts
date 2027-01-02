// What holds now on the matters of some tasks, for whoever looks them up before writing the next version.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { isBeingAsked } from './pelago-change-message'
import { ordersAbove } from './pelago-delegation-order'
import type { PelagoOrgRemote } from './pelago-org-ops'

export type ListedAgreement = { version: number; text: string; delegationIds: string[] }

type Listed = { agreements: ListedAgreement[]; sinceChange: Map<string, string> }

/** Never keeps the list of tasks from being shown. */
export async function agreementsAbout(
  openStore: () => Pick<PelagoOrgRemote, 'getDelegation' | 'readAgreement' | 'readPartVersion'>,
  tasks: readonly PelagoDelegationRecord[]
): Promise<Listed> {
  try {
    return await readAbout(openStore(), tasks)
  } catch (error) {
    console.warn('[pelago-org] could not read what holds now on the listed tasks', error)
    return { agreements: [], sinceChange: new Map() }
  }
}

async function readAbout(
  store: Pick<PelagoOrgRemote, 'getDelegation' | 'readAgreement' | 'readPartVersion'>,
  tasks: readonly PelagoDelegationRecord[]
): Promise<Listed> {
  const found = new Map<string, ListedAgreement>()
  const sinceChange = new Map<string, string>()
  for (const task of tasks) {
    const part = await store.readPartVersion(task.delegationId)
    if (!part) {
      continue
    }
    if (part.check !== null && part.check !== 'answered') {
      // A chief saw only that it was old and sent it back, while its maker was putting it right.
      sinceChange.set(
        task.delegationId,
        isBeingAsked(part)
          ? 'made before the last change; its maker looks at it now and puts right what it touches. You hear the answer, so do not send it back.'
          : 'made before the last change; nobody confirmed that it still holds.'
      )
    }
    const agreement = await store.readAgreement([((await ordersAbove(store, task))[0] ?? task).delegationId])
    if (agreement?.text) {
      const { version, text } = agreement
      const key = `${version}|${text}`
      const listed = found.get(key) ?? { version, text, delegationIds: [] }
      listed.delegationIds.push(task.delegationId)
      found.set(key, listed)
    }
  }
  return { agreements: [...found.values()], sinceChange }
}
