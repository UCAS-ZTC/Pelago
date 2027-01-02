// What holds now on the matters of some tasks, for whoever looks them up before writing the next version.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { ordersAbove } from './pelago-delegation-order'
import type { PelagoOrgRemote } from './pelago-org-ops'

export type ListedAgreement = { version: number; text: string; delegationIds: string[] }

type Listed = { agreements: ListedAgreement[]; unconfirmed: Set<string> }

/** Never keeps the list of tasks from being shown. */
export async function agreementsAbout(
  openStore: () => Pick<PelagoOrgRemote, 'getDelegation' | 'readAgreement' | 'readPartVersion'>,
  tasks: readonly PelagoDelegationRecord[]
): Promise<Listed> {
  try {
    return await readAbout(openStore(), tasks)
  } catch (error) {
    console.warn('[pelago-org] could not read what holds now on the listed tasks', error)
    return { agreements: [], unconfirmed: new Set() }
  }
}

async function readAbout(
  store: Pick<PelagoOrgRemote, 'getDelegation' | 'readAgreement' | 'readPartVersion'>,
  tasks: readonly PelagoDelegationRecord[]
): Promise<Listed> {
  const found = new Map<string, ListedAgreement>()
  const unconfirmed = new Set<string>()
  for (const task of tasks) {
    const part = await store.readPartVersion(task.delegationId)
    if (!part) {
      continue
    }
    if (part.check !== null && part.check !== 'answered') {
      unconfirmed.add(task.delegationId)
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
  return { agreements: [...found.values()], unconfirmed }
}
