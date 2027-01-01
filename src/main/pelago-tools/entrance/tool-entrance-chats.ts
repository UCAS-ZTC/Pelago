// Which chats have Pelago's own tools: decided once, when their engine starts, and true for as long as it runs. What a
// chat is told follows this, not the company's switch, which may have been turned since.
import { AsyncLocalStorage } from 'node:async_hooks'
import { BoundedMap } from '../../../shared/collections/bounded-map'

/** The name its engine knows the entrance by; null: it started without. */
const entrances = new BoundedMap<string, string | null>({ maxEntries: 2_000 })
const starting = new AsyncLocalStorage<string>()

export function noteChatToolEntrance(sessionId: string, name: string | null): void {
  entrances.set(sessionId, name)
}

/** Whether `server`, as the chat's engine names it, is Pelago's own tool entrance and no other server. */
export const isSessionToolEntrance = (sessionId: string, server: string): boolean =>
  entrances.peek(sessionId) === server

/** Undefined: its engine has not started since this app did, so nobody knows. */
export function chatHasToolEntrance(sessionId: string | null | undefined): boolean | undefined {
  const name = sessionId ? entrances.peek(sessionId) : undefined
  return name === undefined ? undefined : name !== null
}

/** Everything `write` puts together is for this chat: its instructions are built by many small functions that know the
 *  engine, not the chat. */
export const writingForChat = <T>(sessionId: string, write: () => Promise<T>): Promise<T> =>
  starting.run(sessionId, write)

export const chatBeingWrittenFor = (): string | undefined => starting.getStore()

export function forgetChatToolEntrances(): void {
  entrances.clear()
}
