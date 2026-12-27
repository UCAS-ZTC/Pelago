import type { TrustedIpcHandleTarget } from './main-renderer-sender-trust'

/**
 * Stands in for `createTrustedIpcRegistrar` in suites that call handlers with a bare sender because
 * they test what a handler does, not who may call it (main-renderer-sender-trust.test.ts does that).
 */
export function createUncheckedIpcRegistrar(ipc: TrustedIpcHandleTarget) {
  return {
    handle: (channel: string, _tier: string, listener: Parameters<typeof ipc.handle>[1]): void =>
      ipc.handle(channel, listener),
    on: (
      channel: string,
      _tier: string,
      listener: Parameters<NonNullable<typeof ipc.on>>[1]
    ): void => ipc.on?.(channel, listener)
  }
}
