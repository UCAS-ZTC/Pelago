// What the servers of this computer's list say when they are asked, for the settings page, the list and the check-up
// after a start. It is found out and kept where the owner's table of company tools reads it, so all of them say the same.
import type { BotToolProblem, BotToolServer } from '../../shared/bot-tools'
import { PrioritySemaphore } from '../../shared/concurrency/priority-semaphore'
import type { PelagoCompanyToolProblem } from '../../shared/ztc-bots/pelago-company-tool'
import { readBotToolOAuth } from '../bots/bot-tool-credentials'
import { companyToolStates } from '../bots/pelago-company-tools/pelago-company-tool-state'
import { tryCompanyTool } from '../bots/pelago-company-tools/pelago-company-tool-try'
import { getHostPelagoCredentialVaultStore } from '../bots/pelago-vault/pelago-credential-vault-store'

/** `answered`: the ids of the servers that really answered. One that stands in neither was not asked. */
export type HostListCheck = { problems: Record<string, BotToolProblem>; answered: string[] }
export type ListedServer = { id: string; server: BotToolServer }

const MAX_AT_ONCE = 6

const problemOf = (why: PelagoCompanyToolProblem | null, detail: string | null): BotToolProblem => ({
  kind: why === 'sign_in_needed' ? 'sign-in' : 'failed',
  why: why ?? 'other',
  ...(detail && why !== 'sign_in_needed' ? { detail } : {})
})

async function kept(id: string): Promise<BotToolProblem | null> {
  const [status] = await companyToolStates().statusOf([{ kind: 'tool_server', id }])
  return status?.state === 'fails' ? problemOf(status.problem, status.detail) : null
}

/** Starts or calls each of them now. */
export async function askToolServers(
  ids: readonly string[],
  at: { listFolder: string; signal: AbortSignal }
): Promise<HostListCheck> {
  const slots = new PrioritySemaphore(MAX_AT_ONCE)
  const context = { ...at, store: getHostPelagoCredentialVaultStore(), locale: 'en' as const, changed: () => {} }
  const answers = await Promise.all(
    ids.map(async (id) => {
      const release = await slots.acquire(0, at.signal)
      try {
        const { ok } = await tryCompanyTool({ id, kind: 'tool_server' }, context)
        at.signal.throwIfAborted()
        return ok ? null : ((await kept(id)) ?? problemOf(null, null))
      } finally {
        release()
      }
    })
  )
  return {
    problems: Object.fromEntries(ids.flatMap((id, index) => (answers[index] ? [[id, answers[index]] as const] : []))),
    answered: ids.filter((_id, index) => answers[index] === null)
  }
}

/** For a page that shows many: addresses are asked, programs are not started. Of those it says what the last try or use
 *  said. One Pelago signs in to has its state from that sign-in. */
export async function lookAtListedServers(
  servers: readonly ListedServer[],
  at: { listFolder: string; signal: AbortSignal }
): Promise<HostListCheck> {
  const addresses = servers.filter(
    ({ server }) => 'url' in server && !(server.credential && readBotToolOAuth(at.listFolder, server.credential))
  )
  const programs = servers.filter(({ server }) => !('url' in server))
  const asked = await askToolServers(addresses.map(({ id }) => id), at)
  const known = await Promise.all(programs.map(async ({ id }) => [id, await kept(id)] as const))
  return {
    problems: { ...Object.fromEntries(known.flatMap(([id, problem]) => (problem ? [[id, problem]] : []))), ...asked.problems },
    answered: asked.answered
  }
}
