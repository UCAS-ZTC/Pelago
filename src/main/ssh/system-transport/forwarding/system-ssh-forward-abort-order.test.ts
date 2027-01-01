// Regression test for D098:
// startSystemSshPortForwardProcess must resolve the system ssh binary BEFORE reserving the local
// port and honor AbortSignal immediately during ssh resolution, so aborting does not leave a port
// probe running or hang waiting on a slow ssh binary check.
import { describe, expect, it, vi } from 'vitest'
import type * as PortReservation from './system-ssh-forward-port-reservation'

const mocks = vi.hoisted(() => ({
  resolveSystemSsh: vi.fn<() => Promise<string | null>>(),
  reserveLocalForwardPort: vi.fn<() => Promise<number>>()
}))

vi.mock('../system-ssh-binary', () => ({
  findSystemSsh: () => '/usr/bin/ssh',
  resolveSystemSsh: () => mocks.resolveSystemSsh()
}))
vi.mock('./system-ssh-forward-port-reservation', async (importOriginal) => {
  const actual = await importOriginal<typeof PortReservation>()
  return {
    ...actual,
    reserveLocalForwardPort: (...args: unknown[]) => mocks.reserveLocalForwardPort(...(args as []))
  }
})

import { startSystemSshPortForwardProcess } from './system-ssh-forward-process'

describe('startSystemSshPortForwardProcess resolves ssh before reserving port and honors abort (D098)', () => {
  it('does not reserve the port while ssh resolution is pending and rejects immediately on abort', async () => {
    mocks.resolveSystemSsh.mockReset()
    mocks.reserveLocalForwardPort.mockReset()

    let finishResolve!: (path: string | null) => void
    mocks.resolveSystemSsh.mockImplementation(
      () =>
        new Promise<string | null>((resolve) => {
          finishResolve = resolve
        })
    )
    mocks.reserveLocalForwardPort.mockResolvedValue(45_678)

    const controller = new AbortController()
    const target = {
      id: 'ssh-1',
      name: 'box',
      host: 'box.example',
      port: 22,
      username: 'dev'
    } as never

    const started = startSystemSshPortForwardProcess(
      target,
      0,
      '127.0.0.1',
      8080,
      undefined,
      controller.signal
    )

    // Let the initial microtask run: ssh lookup has started, port reservation must NOT have started.
    await Promise.resolve()
    expect(mocks.resolveSystemSsh).toHaveBeenCalledTimes(1)
    expect(mocks.reserveLocalForwardPort).not.toHaveBeenCalled()

    // Aborting while ssh resolution is still pending must reject immediately without hanging.
    controller.abort(new Error('cancelled by user'))
    await expect(started).rejects.toThrow(/cancelled by user|abort/i)
    expect(mocks.reserveLocalForwardPort).not.toHaveBeenCalled()

    finishResolve('/usr/bin/ssh')
  })
})
