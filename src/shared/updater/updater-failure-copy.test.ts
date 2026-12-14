import { describe, expect, it } from 'vitest'
import { UPDATER_FAILURE_COPY, updaterFailureText } from './updater-failure-copy'

describe('UPDATER_FAILURE_COPY Pelago branding', () => {
  it('contains zero residual user-facing Orca references', () => {
    for (const [code, copy] of Object.entries(UPDATER_FAILURE_COPY)) {
      expect(copy, `UPDATER_FAILURE_COPY.${code}`).not.toContain('Orca')
    }
    expect(updaterFailureText('teamUpdatePolicy')).toBe('Your team manages Pelago updates.')
  })
})
