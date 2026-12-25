import { describe, expect, it, vi } from 'vitest'
import {
  BOT_CHANGE_KINDS,
  BOT_EMPLOYEE_SCOPED_CHANGE_KINDS,
  ZTC_GLOBAL_BOT_CHANGE_KINDS,
  isZtcGlobalBotChangeKind
} from '../../shared/bots/bot-change-scope'
import { BotChangeNotices } from './bot-change-notices'

describe('BotChangeNotices host-wide vs employee-scoped delivery', () => {
  it('delivers finops and all other ZTC_GLOBAL_BOT_CHANGE_KINDS even when hasBots() === false', () => {
    vi.useFakeTimers()
    const emit = vi.fn()
    const notices = new BotChangeNotices({ emit, hasBots: () => false })
    try {
      notices.changed({ kinds: ['finops'] })
      vi.advanceTimersByTime(1)
      expect(emit).toHaveBeenCalledTimes(1)
      expect(emit.mock.calls[0]?.[0]).toEqual({ kinds: ['finops'] })

      emit.mockClear()
      vi.advanceTimersByTime(1_000)

      for (const kind of ZTC_GLOBAL_BOT_CHANGE_KINDS) {
        notices.changed({ kinds: [kind] })
      }
      vi.advanceTimersByTime(1)
      expect(emit).toHaveBeenCalledTimes(1)
      expect(emit.mock.calls[0]?.[0].kinds).toEqual(
        expect.arrayContaining([...ZTC_GLOBAL_BOT_CHANGE_KINDS])
      )
    } finally {
      notices.dispose()
      vi.useRealTimers()
    }
  })

  it('drops employee-scoped change kinds when hasBots() === false', () => {
    vi.useFakeTimers()
    const emit = vi.fn()
    const notices = new BotChangeNotices({ emit, hasBots: () => false })
    try {
      for (const kind of BOT_EMPLOYEE_SCOPED_CHANGE_KINDS) {
        notices.changed({ kinds: [kind] })
      }
      vi.advanceTimersByTime(1_000)
      expect(emit).not.toHaveBeenCalled()
    } finally {
      notices.dispose()
      vi.useRealTimers()
    }
  })

  it('exhaustively partitions every BOT_CHANGE_KINDS member into global or employee-scoped sets', () => {
    const globalSet = new Set<string>(ZTC_GLOBAL_BOT_CHANGE_KINDS)
    const employeeSet = new Set<string>(BOT_EMPLOYEE_SCOPED_CHANGE_KINDS)

    expect(globalSet.has('finops')).toBe(true)
    for (const kind of ZTC_GLOBAL_BOT_CHANGE_KINDS) {
      expect(isZtcGlobalBotChangeKind(kind)).toBe(true)
      expect(employeeSet.has(kind)).toBe(false)
    }
    for (const kind of BOT_EMPLOYEE_SCOPED_CHANGE_KINDS) {
      expect(isZtcGlobalBotChangeKind(kind)).toBe(false)
    }

    const union = new Set<string>([...ZTC_GLOBAL_BOT_CHANGE_KINDS, ...BOT_EMPLOYEE_SCOPED_CHANGE_KINDS])
    expect(union.size).toBe(BOT_CHANGE_KINDS.length)
    expect([...union].sort()).toEqual([...BOT_CHANGE_KINDS].sort())
  })
})
