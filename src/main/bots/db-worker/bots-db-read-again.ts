// A read that the records did not answer in time, as at a busy start, is tried again: who gets no list of departments has to
// assume that a spending limit is reached and refuses every model call.
import { BotItemError } from '../bot-item-error'

export const READ_AGAIN_AFTER_MS = [500, 2_000]

/** Any other failure stands at once. Only for reads: a write may have landed. */
export async function readAgain<T>(read: () => Promise<T>, waits: readonly number[] = READ_AGAIN_AFTER_MS): Promise<T> {
  for (const wait of waits) {
    try {
      return await read()
    } catch (error) {
      if (!(error instanceof BotItemError) || error.code !== 'items_unavailable') {
        throw error
      }
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }
  return read()
}
