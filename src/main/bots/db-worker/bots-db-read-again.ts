// The records of the company are read in one thread. When a call in it takes too long the thread is ended, and until a new
// one runs every read fails: that says nothing about the records, so a read may be tried again. Never a write: it may have landed.
import { BotItemError } from '../bot-item-error'

/** What the client throws when the thread gave no answer at all; a store's own refusal is another error. */
export class BotsDbNotAnsweredError extends Error {
  override readonly name = 'BotsDbNotAnsweredError'
}

export const isNotAnswered = (error: unknown): boolean =>
  error instanceof BotsDbNotAnsweredError || (error instanceof BotItemError && error.code === 'items_unavailable')

/** Long enough for a thread to end that is still inside one call. */
export const READ_AGAIN_AFTER_MS = [500, 2_000, 5_000]

/** Any other failure stands at once. */
export async function readAgain<T>(read: () => Promise<T>, waits: readonly number[] = READ_AGAIN_AFTER_MS): Promise<T> {
  for (const wait of waits) {
    try {
      return await read()
    } catch (error) {
      if (!isNotAnswered(error)) {
        throw error
      }
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }
  return read()
}
