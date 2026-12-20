import { expect, it, vi } from 'vitest'
import { BotChangeNotices } from './bot-change-notices'

it('notifies host-wide views on a host without employees, but skips employee-only changes', () => {
  vi.useFakeTimers()
  const emit = vi.fn()
  const notices = new BotChangeNotices({ emit, hasBots: () => false })
  try {
    notices.changed({ kinds: ['chats'] })
    vi.advanceTimersByTime(1)
    expect(emit).not.toHaveBeenCalled()
    for (const kind of ['pipelines', 'artifacts', 'a2a'] as const) {
      notices.changed({ kinds: [kind] })
    }
    vi.advanceTimersByTime(1)
    expect(emit).toHaveBeenCalledOnce()
    expect(emit.mock.calls[0]?.[0].kinds).toEqual(expect.arrayContaining(['pipelines', 'artifacts', 'a2a']))
  } finally {
    notices.dispose()
    vi.useRealTimers()
  }
})
