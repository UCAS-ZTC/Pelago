import { describe, expect, it } from 'vitest'
import {
  deriveAccountOwnerLabel,
  resolveFounderDisplayName,
  sanitizeFounderLabel
} from './pelago-founder-label'

describe('pelago-founder-label', () => {
  it('resolves priority custom -> account displayName -> email prefix -> preset default', () => {
    expect(
      resolveFounderDisplayName({
        rawOwnerLabel: 'ZTC Chief',
        account: { displayName: 'Alice Chen', email: 'alice@example.com' },
        presetDefaultOwnerLabel: '创始人'
      })
    ).toEqual({ label: 'ZTC Chief', source: 'custom' })

    expect(
      resolveFounderDisplayName({
        rawOwnerLabel: '   ',
        account: { displayName: 'Alice Chen', email: 'alice@example.com' },
        presetDefaultOwnerLabel: '创始人'
      })
    ).toEqual({ label: 'Alice Chen', source: 'account' })

    expect(
      resolveFounderDisplayName({
        rawOwnerLabel: null,
        account: { displayName: '  ', email: 'ztc.founder@example.com' },
        presetDefaultOwnerLabel: '创始人'
      })
    ).toEqual({ label: 'ztc.founder', source: 'account' })

    expect(
      resolveFounderDisplayName({
        rawOwnerLabel: undefined,
        account: null,
        presetDefaultOwnerLabel: '创始人'
      })
    ).toEqual({ label: '创始人', source: 'default' })
  })

  it('strips control characters and truncates without splitting UTF-16 surrogate pairs', () => {
    expect(sanitizeFounderLabel('Alice\r\n\t\u0007Bob')).toBe('Alice Bob')
    expect(deriveAccountOwnerLabel({ email: '@invalid.example' })).toBeNull()

    const prefix = 'a'.repeat(39)
    const truncated = sanitizeFounderLabel(`${prefix}🚀tail`, 40)
    expect(truncated).toBe(prefix)
    expect(truncated!.length).toBeLessThanOrEqual(40)
    expect(Buffer.from(truncated!, 'utf8').toString('utf8')).toBe(truncated)
  })
})
