import { describe, expect, it } from 'vitest'
import { serveInstallRefusalMessage } from './serve-supervisor-install-park'

describe('serveInstallRefusalMessage', () => {
  it('uses Pelago branding for unresponsive, busy, and unregistered refusals', () => {
    expect(
      serveInstallRefusalMessage({ kind: 'refused', reason: 'unresponsive', pids: [101, 202] })
    ).toBe(
      'Background orca serve services (process IDs: 101, 202) did not pause for the update in time. Pelago remains open; retry the update, or stop those services first.'
    )

    expect(serveInstallRefusalMessage({ kind: 'refused', reason: 'busy', pids: [303] })).toBe(
      'Another Pelago window is already installing this update. Pelago remains open; retry in a minute.'
    )

    expect(
      serveInstallRefusalMessage({ kind: 'refused', reason: 'unregistered', pids: [404] })
    ).toBe(
      'Close the other Pelago instances (process IDs: 404) before installing this update. Background orca serve instances also need to stop. Pelago remains open; retry the update after closing them.'
    )
  })
})
