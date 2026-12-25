// Zero-dependency registry of active internal Pelago loopback control-plane & A2A ports (R2-06 SSRF guard).
export type InternalLoopbackPortCategory = 'control' | 'a2a'

const ACTIVE_INTERNAL_LOOPBACK_PORTS = new Map<number, InternalLoopbackPortCategory>()

export function registerInternalLoopbackControlPort(
  port: number,
  category: InternalLoopbackPortCategory = 'control'
): void {
  if (Number.isInteger(port) && port > 0 && port <= 65535) {
    // Never downgrade a registered 'control' port to 'a2a'.
    if (ACTIVE_INTERNAL_LOOPBACK_PORTS.get(port) === 'control' && category !== 'control') {
      return
    }
    ACTIVE_INTERNAL_LOOPBACK_PORTS.set(port, category)
  }
}

export function unregisterInternalLoopbackControlPort(port: number): void {
  ACTIVE_INTERNAL_LOOPBACK_PORTS.delete(port)
}

export function getRegisteredInternalLoopbackControlPorts(): readonly number[] {
  return [...ACTIVE_INTERNAL_LOOPBACK_PORTS.keys()]
}

export function isInternalLoopbackControlPort(
  port: number,
  options?: { allowA2aPeers?: boolean }
): boolean {
  if (!Number.isInteger(port)) {
    return false
  }
  const category = ACTIVE_INTERNAL_LOOPBACK_PORTS.get(port)
  if (!category) {
    return false
  }
  if (options?.allowA2aPeers === true) {
    return category === 'control'
  }
  return true
}
