import { describe, expect, it } from 'vitest'
import { withRuntimeUnreachableHint } from './runtime-environment-unreachable-hint'

describe('withRuntimeUnreachableHint (WSL)', () => {
  const wslEnv = {
    orcadDeployment: {
      kind: 'wsl' as const,
      distro: 'Ubuntu',
      localPort: 9999,
      remotePort: 9999
    }
  }

  it.each([
    'Could not connect to the remote orca runtime.',
    'Could not connect to the remote pelago runtime.'
  ])('appends a Pelago-branded WSL hint for %s', (message) => {
    const result = withRuntimeUnreachableHint(wslEnv, message, 'ws://127.0.0.1:9999')
    expect(result).toContain('The Pelago server in the WSL distro Ubuntu isn’t answering')
    expect(result).toContain('Settings → Remote Pelago Servers → WSL hosts.')
  })

  it('leaves unrelated errors unchanged', () => {
    expect(withRuntimeUnreachableHint(wslEnv, 'Permission denied', null)).toBe('Permission denied')
  })
})
