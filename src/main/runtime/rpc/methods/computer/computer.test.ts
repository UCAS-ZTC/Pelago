import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as SidecarClientModule from '../../../../computer/sidecar-transport/sidecar-client'

const mocks = vi.hoisted(() => ({
  callComputerSidecarListApps: vi.fn(),
  callComputerSidecarAction: vi.fn(),
  callComputerSidecarCapabilities: vi.fn()
}))

vi.mock('../../../../computer/sidecar-transport/sidecar-client', async () => {
  const actual = await vi.importActual<typeof SidecarClientModule>(
    '../../../../computer/sidecar-transport/sidecar-client'
  )
  return {
    ...actual,
    callComputerSidecarListApps: mocks.callComputerSidecarListApps,
    callComputerSidecarAction: mocks.callComputerSidecarAction,
    callComputerSidecarCapabilities: mocks.callComputerSidecarCapabilities
  }
})

import {
  readComputerUseEnabled,
  setComputerUseEnabledResolver
} from '../../../../computer/computer-team-policy'
import { computerSidecarMissingMessage } from '../../../../computer/sidecar-transport/sidecar-client'
import { attachBotCliAuthToContext } from '../../server/bot-cli-auth-tokens'
import { COMPUTER_METHODS } from './computer'

function findMethod(name: string) {
  const method = COMPUTER_METHODS.find((m) => m.name === name)
  if (!method) {
    throw new Error(`Missing method ${name}`)
  }
  return method
}

describe('Computer Use RPC isolation, local toggle & Pelago branding', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setComputerUseEnabledResolver(null)
    mocks.callComputerSidecarListApps.mockResolvedValue({ apps: [] })
    mocks.callComputerSidecarAction.mockResolvedValue({ ok: true })
  })

  it('defaults computerUseEnabled to false on win32/linux and true on darwin when unspecified', () => {
    expect(readComputerUseEnabled({}, 'win32')).toBe(false)
    expect(readComputerUseEnabled({}, 'linux')).toBe(false)
    expect(readComputerUseEnabled({}, 'darwin')).toBe(true)
    expect(readComputerUseEnabled({ computerUseEnabled: true }, 'win32')).toBe(true)
    expect(readComputerUseEnabled({ computerUseEnabled: false }, 'darwin')).toBe(false)
  })

  it('blocks bot-cli sessions from invoking desktop-control RPC even when computerUseEnabled is true', async () => {
    const listApps = findMethod('computer.listApps')
    const click = findMethod('computer.click')
    const ctx = {
      runtime: {
        requireStore: () => ({ getSettings: () => ({ computerUseEnabled: true }) })
      }
    }
    attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: 'sess-bot-1' })

    await expect(listApps.handler({} as never, ctx as never)).rejects.toThrow(
      /Bot CLI sessions are not authorized/i
    )
    await expect(click.handler({} as never, ctx as never)).rejects.toThrow(
      /Bot CLI sessions are not authorized/i
    )
    expect(mocks.callComputerSidecarListApps).not.toHaveBeenCalled()
    expect(mocks.callComputerSidecarAction).not.toHaveBeenCalled()
  })

  it('allows kind:workspace desktop-control ONLY when computerUseEnabled is true while keeping shared-tool-process blocked', async () => {
    const listApps = findMethod('computer.listApps')
    const click = findMethod('computer.click')

    const wsDisabledCtx = {
      runtime: {
        requireStore: () => ({ getSettings: () => ({ computerUseEnabled: false }) })
      }
    }
    attachBotCliAuthToContext(wsDisabledCtx, { kind: 'workspace', sessionId: null })
    await expect(listApps.handler({} as never, wsDisabledCtx as never)).rejects.toThrow(
      /Settings > Computer Use/i
    )
    expect(mocks.callComputerSidecarListApps).not.toHaveBeenCalled()

    const wsEnabledCtx = {
      runtime: {
        requireStore: () => ({ getSettings: () => ({ computerUseEnabled: true }) })
      }
    }
    attachBotCliAuthToContext(wsEnabledCtx, { kind: 'workspace', sessionId: null })
    await expect(listApps.handler({} as never, wsEnabledCtx as never)).resolves.toEqual({ apps: [] })
    await expect(click.handler({} as never, wsEnabledCtx as never)).resolves.toEqual({ ok: true })
    expect(mocks.callComputerSidecarListApps).toHaveBeenCalledTimes(1)
    expect(mocks.callComputerSidecarAction).toHaveBeenCalledTimes(1)

    const stpEnabledCtx = {
      runtime: {
        requireStore: () => ({ getSettings: () => ({ computerUseEnabled: true }) })
      }
    }
    attachBotCliAuthToContext(stpEnabledCtx, { kind: 'shared-tool-process', sessionId: null })
    await expect(listApps.handler({} as never, stpEnabledCtx as never)).rejects.toThrow(
      /Bot CLI sessions are not authorized/i
    )
  })

  it('enforces local computerUseEnabled toggle and allows authorized owner callers when enabled', async () => {
    const listApps = findMethod('computer.listApps')
    const disabledCtx = {
      runtime: {
        requireStore: () => ({ getSettings: () => ({ computerUseEnabled: false }) })
      }
    }
    await expect(listApps.handler({} as never, disabledCtx as never)).rejects.toThrow(
      /Settings > Computer Use/i
    )
    expect(mocks.callComputerSidecarListApps).not.toHaveBeenCalled()

    const enabledCtx = {
      runtime: {
        requireStore: () => ({ getSettings: () => ({ computerUseEnabled: true }) })
      }
    }
    await expect(listApps.handler({} as never, enabledCtx as never)).resolves.toEqual({ apps: [] })
    expect(mocks.callComputerSidecarListApps).toHaveBeenCalledTimes(1)
  })

  it('uses Pelago branding in sidecar missing message', () => {
    const msg = computerSidecarMissingMessage('/opt/pelago/sidecar.js')
    expect(msg).toContain('Pelago')
    expect(msg).not.toContain('Orca')
  })
})
