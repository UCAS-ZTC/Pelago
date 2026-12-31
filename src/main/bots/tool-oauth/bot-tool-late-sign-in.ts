// A tool that was saved before anybody could ask its server what it needs (added long ago, taken over from another
// program, or saved while the computer was offline) and that now refuses to answer without a sign-in. It gets
// Orca's sign-in, signed out, as an address added today would; from then on every engine reaches it through the relay.
import type { BotToolServer } from '../../../shared/bot-tools'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { isServerWithoutKey } from '../../../shared/ztc-bots/pelago-tool-server-refs'
import { newBotToolCredentialId } from '../bot-tool-credentials'
import { botToolEntries, changeBotToolEntries, readBotToolsSnapshot } from '../bot-tools-file'
import { discoverBotToolAuth } from './bot-tool-oauth-discovery'
import { discoveryOptions, now } from './bot-tool-oauth'

/** `sign-in`: it has Orca's sign-in now. `key`: it wants a key. Null: it answers, or nobody could say. */
export type LateSignIn = 'sign-in' | 'key' | null

type PlainServer = Extract<BotToolServer, { url: string }>

/** An answer that asks for no sign-in is kept, so that a server that wants a key is not asked at every turn. */
const KEEP_MS = 10 * 60_000
const PAGE_WAIT_MS = 4_000
const answers = new BoundedMap<string, { at: number; answer: LateSignIn }>({ maxEntries: 256 })
const running = new Map<string, Promise<LateSignIn>>()

class Gone extends Error {}

async function giveSignIn(folder: string, server: PlainServer): Promise<LateSignIn> {
  const id = newBotToolCredentialId()
  try {
    await changeBotToolEntries(
      folder,
      (entries) => {
        const found = entries.find(
          (entry) =>
            entry.server.name === server.name && isServerWithoutKey(entry.server) && entry.server.url === server.url
        )
        if (!found) {
          throw new Gone()
        }
        return entries.map((entry) =>
          entry === found ? { ...entry, server: { ...entry.server, credential: id } } : entry
        )
      },
      { credentials: new Map([[id, { url: server.url, signIn: true }]]) }
    )
    return 'sign-in'
  } catch (error) {
    if (error instanceof Gone) {
      return null
    }
    throw error
  }
}

async function ask(folder: string, server: PlainServer): Promise<LateSignIn> {
  const known = answers.get(server.url)
  if (known && now() - known.at < KEEP_MS) {
    return known.answer
  }
  const need = await discoverBotToolAuth(server.url, {
    ...discoveryOptions(),
    clientRefusalIsUnsupported: true,
    onlyWhenRefused: true
  })
  if (need.kind === 'oauth') {
    return giveSignIn(folder, server)
  }
  const answer = need.kind === 'unsupported' ? 'key' : null
  if (need.kind !== 'unavailable') {
    answers.set(server.url, { at: now(), answer })
  }
  return answer
}

/** Asks the server in `folder`'s list what it needs, once for all who want to know at the same time. */
export function giveLateSignIn(folder: string, server: BotToolServer): Promise<LateSignIn> {
  if (!isServerWithoutKey(server)) {
    return Promise.resolve(null)
  }
  const key = `${folder}\0${server.name}\0${server.url}`
  const asked = running.get(key)
  if (asked) {
    return asked
  }
  const asking = ask(folder, server)
    .catch((error: unknown): LateSignIn => {
      console.warn('[tool-sign-in] a server saved without a sign-in could not be sorted', error)
      return null
    })
    .finally(() => running.delete(key))
  running.set(key, asking)
  return asking
}

/** The bot's own tool of that name. */
export async function giveLateSignInTo(folder: string, name: string): Promise<LateSignIn> {
  const server = (await readBotToolsSnapshot(folder)).servers.find((entry) => entry.name === name)
  return server ? giveLateSignIn(folder, server) : null
}

/** For a page that shows the whole list: every address in it that refuses strangers gets its sign-in. A slow address
 *  does not hold the page up; its answer reaches the page as any change of a sign-in does. */
export async function giveLateSignIns(folder: string, only?: ReadonlySet<string> | null): Promise<void> {
  const entries = botToolEntries(await readBotToolsSnapshot(folder)).filter(
    ({ server, extras }) => isServerWithoutKey(server) && (!only || only.has(String(extras.id)))
  )
  const asking = Promise.all(entries.map(({ server }) => giveLateSignIn(folder, server)))
  let timer: ReturnType<typeof setTimeout> | undefined
  const enough = new Promise((resolve) => {
    timer = setTimeout(resolve, PAGE_WAIT_MS)
  })
  await Promise.race([asking, enough])
  clearTimeout(timer)
}

/** Test-only. */
export function forgetLateSignInAnswersForTests(): void {
  answers.clear()
}
