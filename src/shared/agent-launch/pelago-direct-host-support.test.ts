import { describe, expect, it } from 'vitest'
import {
  STRUCTURED_AGENT_SESSION_CLIENT_LAUNCH_MODE_CAPABILITY,
  STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY
} from '../agent-session/capabilities/agent-session-runtime-capabilities'
import { STRUCTURED_AGENT_SESSION_REGISTERED_AGENTS_RUNTIME_CAPABILITY } from '../agent-session/capabilities/structured-agent-session-surface-capabilities'
import { resolveStructuredNativeChatSupport } from './choices/structured-native-chat-launch-route'
import { supportsPelagoDirectHost } from './pelago-direct-host-support'

describe('pelago-direct remote host support (R1-27)', () => {
  it('supports local, WSL/remote runtime, and connected SSH execution hosts while rejecting invalid or disconnected targets', () => {
    expect(supportsPelagoDirectHost('local')).toBe(true)
    expect(supportsPelagoDirectHost('runtime:wsl-ubuntu')).toBe(true)
    expect(supportsPelagoDirectHost('ssh:prod-box')).toBe(true)
    expect(supportsPelagoDirectHost('ssh:prod-box', { sshConnected: false })).toBe(false)
    expect(supportsPelagoDirectHost(null)).toBe(false)
    expect(supportsPelagoDirectHost(undefined)).toBe(false)
  })

  it('allows pelago-direct structured native chat launch across local, WSL, runtime, and SSH hosts', () => {
    const caps = [
      STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY,
      STRUCTURED_AGENT_SESSION_REGISTERED_AGENTS_RUNTIME_CAPABILITY,
      STRUCTURED_AGENT_SESSION_CLIENT_LAUNCH_MODE_CAPABILITY
    ]

    expect(
      resolveStructuredNativeChatSupport({
        agent: 'pelago-direct',
        executionHostId: 'local',
        hostCapabilities: caps
      })
    ).toEqual({ supported: true })

    expect(
      resolveStructuredNativeChatSupport({
        agent: 'pelago-direct',
        executionHostId: 'local',
        hostCapabilities: caps,
        projectRuntime: { status: 'ready', runtime: { kind: 'wsl', distro: 'Ubuntu' } } as never
      })
    ).toEqual({ supported: true })

    expect(
      resolveStructuredNativeChatSupport({
        agent: 'pelago-direct',
        executionHostId: 'runtime:wsl-ubuntu',
        hostCapabilities: caps,
        clientCapabilities: caps
      })
    ).toEqual({ supported: true })

    expect(
      resolveStructuredNativeChatSupport({
        agent: 'pelago-direct',
        executionHostId: 'ssh:prod-box',
        projectExecutionKind: 'ssh',
        hostCapabilities: null
      })
    ).toEqual({ supported: true })
  })
})
