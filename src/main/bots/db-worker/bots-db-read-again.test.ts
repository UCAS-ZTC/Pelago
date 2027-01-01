import { describe, expect, it, vi } from 'vitest'
import { BotItemError } from '../bot-item-error'
import { readAgain } from './bots-db-read-again'

const silent = (): BotItemError => new BotItemError('items_unavailable', 'Items did not answer.')

describe('a read the records did not answer', () => {
  it('is tried again and then answers', async () => {
    const read = vi.fn<() => Promise<string[]>>().mockRejectedValueOnce(silent()).mockRejectedValueOnce(silent()).mockResolvedValue(['sales'])
    expect(await readAgain(read, [0, 0])).toEqual(['sales'])
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('fails when they stay silent, and at once for any other failure', async () => {
    const never = vi.fn<() => Promise<string[]>>().mockRejectedValue(silent())
    await expect(readAgain(never, [0, 0])).rejects.toThrow('did not answer')
    expect(never).toHaveBeenCalledTimes(3)
    const broken = vi.fn<() => Promise<string[]>>().mockRejectedValue(new Error('file is not a database'))
    await expect(readAgain(broken, [0, 0])).rejects.toThrow('not a database')
    expect(broken).toHaveBeenCalledTimes(1)
  })
})
