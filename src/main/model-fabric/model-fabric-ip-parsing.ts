// RFC 4291 IPv6 byte expansion and embedded IPv4 unwrapping for Model Fabric address checks.
import { isIP } from 'node:net'

export function stripBracketsAndZone(address: string): string {
  return (address.replace(/^\[(.*)\]$/, '$1').split('%')[0] ?? '').trim().toLowerCase()
}

function parseIpv4Bytes(address: string): [number, number, number, number] | null {
  if (isIP(address) !== 4) {
    return null
  }
  const parts = address.split('.').map((part) => Number.parseInt(part, 10))
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null
  }
  return [parts[0]!, parts[1]!, parts[2]!, parts[3]!]
}

/** Expands any valid IPv6 literal (including `::` compression and trailing dotted IPv4) to 16 bytes. */
export function parseIpv6Bytes(address: string): Uint8Array | null {
  const bare = stripBracketsAndZone(address)
  if (isIP(bare) !== 6) {
    return null
  }
  let working = bare
  const lastColon = working.lastIndexOf(':')
  if (lastColon !== -1 && working.includes('.')) {
    const v4 = parseIpv4Bytes(working.slice(lastColon + 1))
    if (!v4) {
      return null
    }
    working = `${working.slice(0, lastColon)}:${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`
  }
  const halves = working.split('::')
  if (halves.length > 2) {
    return null
  }
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) {
    return null
  }
  const groups = [...left, ...Array<string>(missing).fill('0'), ...right]
  if (groups.length !== 8) {
    return null
  }
  const bytes = new Uint8Array(16)
  for (let i = 0; i < 8; i += 1) {
    const val = Number.parseInt(groups[i]!, 16)
    if (!Number.isInteger(val) || val < 0 || val > 0xffff) {
      return null
    }
    bytes[i * 2] = val >> 8
    bytes[i * 2 + 1] = val & 0xff
  }
  return bytes
}

export const bytesToIpv4 = (b: Uint8Array, off: number): string =>
  `${b[off]}.${b[off + 1]}.${b[off + 2]}.${b[off + 3]}`

export function isAllZeroRange(bytes: Uint8Array, start: number, end: number): boolean {
  for (let i = start; i < end; i += 1) {
    if (bytes[i] !== 0) {
      return false
    }
  }
  return true
}

/** True for AWS EC2 IPv6 IMDSv2 (`fd00:ec2::254`). */
export function isAwsImdsIpv6(b: Uint8Array): boolean {
  return (
    b[0] === 0xfd &&
    b[1] === 0x00 &&
    b[2] === 0x0e &&
    b[3] === 0xc2 &&
    isAllZeroRange(b, 4, 14) &&
    b[14] === 0x02 &&
    b[15] === 0x54
  )
}

export function unwrapEmbeddedIpv4(b: Uint8Array): { ip: string; mapped: boolean } | null {
  if (isAllZeroRange(b, 0, 10) && b[10] === 0xff && b[11] === 0xff) {
    return { ip: bytesToIpv4(b, 12), mapped: true }
  }
  // RFC 2765 SIIT IPv4-translated (`::ffff:0:0/96`)
  if (isAllZeroRange(b, 0, 8) && b[8] === 0xff && b[9] === 0xff && b[10] === 0 && b[11] === 0) {
    return { ip: bytesToIpv4(b, 12), mapped: false }
  }
  if (
    b[0] === 0x00 &&
    b[1] === 0x64 &&
    b[2] === 0xff &&
    b[3] === 0x9b &&
    isAllZeroRange(b, 4, 12)
  ) {
    return { ip: bytesToIpv4(b, 12), mapped: false }
  }
  if (b[0] === 0x20 && b[1] === 0x02) {
    return { ip: bytesToIpv4(b, 2), mapped: false }
  }
  return null
}
