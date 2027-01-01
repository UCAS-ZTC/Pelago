import { describe, expect, it, vi } from 'vitest'
import { tellCodexThreadNews } from './codex-thread-news'

const thread = { sessionId: 's', threadId: 't', isNew: false }

describe('news for a Codex thread that keeps its old instructions', () => {
  it('goes into the thread once it is there, and is then marked as told', async () => {
    const order: string[] = []
    const request = vi.fn(async (method: string) => void order.push(method))
    const told = vi.fn(async () => void order.push('told'))
    const toolNews = vi.fn(async () => ({ text: 'Call the tool.', told }))
    await tellCodexThreadNews({ request }, { toolNews }, thread)
    expect(toolNews).toHaveBeenCalledWith('s', false)
    expect(request.mock.calls[0]).toMatchObject([
      'thread/inject_items',
      { threadId: 't', items: [{ role: 'user', content: [{ text: 'Call the tool.' }] }] },
      {}
    ])
    expect(order).toEqual(['thread/inject_items', 'told'])
  })

  it('never stops the chat: nothing new, no desk, or a Codex that refuses', async () => {
    const request = vi.fn(async () => {
      throw new Error('unknown method')
    })
    const told = vi.fn(async () => {})
    await tellCodexThreadNews({ request }, undefined, thread)
    await tellCodexThreadNews({ request }, { toolNews: async () => null }, thread)
    expect(request).not.toHaveBeenCalled()
    await tellCodexThreadNews({ request }, { toolNews: async () => ({ text: 'x', told }) }, thread)
    expect(told).not.toHaveBeenCalled()
  })
})
