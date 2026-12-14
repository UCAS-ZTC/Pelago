import { describe, expect, it } from 'vitest'
import {
  describeTerminalHostCapRefusal,
  readTerminalHostCapRefusal,
  TerminalHostCapError,
  terminalUsageNotice
} from './terminal-host-cap-refusal'

describe('terminal host cap', () => {
  it('reads the counts back from any wrapping of the refusal message', () => {
    const wrapped = `Failed to create the startup terminal for /repo/wt: ${new TerminalHostCapError(250, 256).message}`

    expect(readTerminalHostCapRefusal(new Error(wrapped))).toEqual({
      code: 'terminal_host_cap',
      inUse: 250,
      limit: 256
    })
  })

  it('names terminal usage from 90% of the cap, and not below it', () => {
    expect(terminalUsageNotice({ terminalsInUse: 231, maxTerminals: 256 })).toBe(
      '231 of 256 in use on this computer; release finished workers with `orca orchestration worker-release --dispatch <dispatch_id>` (list them with `orca orchestration worker-list --terminal-state reclaimable`)'
    )
    expect(terminalUsageNotice({ terminalsInUse: 9, maxTerminals: 10 })).toContain('9 of 10')
    expect(terminalUsageNotice({ terminalsInUse: 230, maxTerminals: 256 })).toBeUndefined()
    expect(terminalUsageNotice(null)).toBeUndefined()
    expect(terminalUsageNotice({ terminalsInUse: 3, maxTerminals: 0 })).toBeUndefined()
  })

  it('describes cap refusals with Pelago branding while preserving structured refusal parsing', () => {
    const text = describeTerminalHostCapRefusal({
      code: 'terminal_host_cap',
      inUse: 256,
      limit: 256
    })
    expect(text).toContain('Pelago refused a new terminal')
    expect(text).toContain("your Pelago CLI's")
    expect(text).not.toContain('Orca')
    expect(readTerminalHostCapRefusal(text)).toEqual({
      code: 'terminal_host_cap',
      inUse: 256,
      limit: 256
    })
  })
})
