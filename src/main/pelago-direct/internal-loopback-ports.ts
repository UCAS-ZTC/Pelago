// Zero-dependency registry of active internal Pelago loopback control-plane ports (P3-2 SSRF guard).
const ACTIVE_INTERNAL_LOOPBACK_PORTS = new Set<number>()

export function registerInternalLoopbackControlPort(port: number): void {
  if (Number.isInteger(port) && port > 0 && port <= 65535) {
    ACTIVE_INTERNAL_LOOPBACK_PORTS.add(port)
  }
}

export function unregisterInternalLoopbackControlPort(port: number): void {
  ACTIVE_INTERNAL_LOOPBACK_PORTS.delete(port)
}

export function getRegisteredInternalLoopbackControlPorts(): readonly number[] {
  return [...ACTIVE_INTERNAL_LOOPBACK_PORTS]
}
