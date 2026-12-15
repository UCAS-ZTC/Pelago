import { describe, expect, it } from 'vitest'
import { PAIRING_OFFER_VERSION, type PairingOffer } from './mobile-relay-pairing-offer'
import { PAIRING_INPUT_MAX_CHARACTERS } from './mobile-pairing-protocol-limits'
import { decodePairingOffer, encodePairingOffer, parsePairingCode } from './pairing'

const SAMPLE_OFFER: PairingOffer = {
  v: PAIRING_OFFER_VERSION,
  endpoint: 'ws://127.0.0.1:41234/runtime',
  deviceToken: 'pairing-token-123456',
  publicKeyB64: Buffer.alloc(32, 7).toString('base64')
}

describe('pairing URL encoding and parsing', () => {
  it('encodes pelago://pair URLs and decodes both pelago:// and legacy orca:// URLs', () => {
    const pelagoUrl = encodePairingOffer(SAMPLE_OFFER)
    expect(pelagoUrl.startsWith('pelago://pair?code=')).toBe(true)

    const code = new URL(pelagoUrl).searchParams.get('code')
    expect(code).toBeTruthy()
    const pelagoUpperUrl = `PELAGO://pair?code=${code}`
    const pelagoFragmentUrl = `pelago://pair/#${code}`
    const legacyOrcaUrl = `orca://pair?code=${code}`
    const legacyOrcaUpperUrl = `ORCA://pair?code=${code}`
    const legacyOrcaFragmentUrl = `orca://pair/#${code}`

    expect(decodePairingOffer(pelagoUrl)).toEqual(SAMPLE_OFFER)
    expect(decodePairingOffer(pelagoUpperUrl)).toEqual(SAMPLE_OFFER)
    expect(decodePairingOffer(pelagoFragmentUrl)).toEqual(SAMPLE_OFFER)
    expect(decodePairingOffer(legacyOrcaUrl)).toEqual(SAMPLE_OFFER)
    expect(decodePairingOffer(legacyOrcaUpperUrl)).toEqual(SAMPLE_OFFER)
    expect(decodePairingOffer(legacyOrcaFragmentUrl)).toEqual(SAMPLE_OFFER)

    expect(parsePairingCode(pelagoUrl)).toEqual(SAMPLE_OFFER)
    expect(parsePairingCode(legacyOrcaUrl)).toEqual(SAMPLE_OFFER)
    expect(parsePairingCode(`  ${pelagoUpperUrl}  `)).toEqual(SAMPLE_OFFER)
    expect(parsePairingCode(`  ${legacyOrcaUpperUrl}  `)).toEqual(SAMPLE_OFFER)
    expect(parsePairingCode(code!)).toEqual(SAMPLE_OFFER)
  })

  it('rejects spoofed hosts, extra paths, unsupported schemes, and oversized inputs', () => {
    const pelagoUrl = encodePairingOffer(SAMPLE_OFFER)
    const code = new URL(pelagoUrl).searchParams.get('code')!

    expect(() => decodePairingOffer(`pelago://pairing?code=${code}`)).toThrow(/Invalid pairing URL/)
    expect(() => decodePairingOffer(`orca://pairing?code=${code}`)).toThrow(/Invalid pairing URL/)
    expect(() => decodePairingOffer(`pelago://pair/extra?code=${code}`)).toThrow(
      /Invalid pairing URL/
    )
    expect(() => decodePairingOffer(`https://pair?code=${code}`)).toThrow(/Invalid pairing URL/)

    expect(parsePairingCode(`pelago://pairing?code=${code}`)).toBeNull()
    expect(parsePairingCode(`pelago://pair/extra?code=${code}`)).toBeNull()
    expect(parsePairingCode(`https://pair?code=${code}`)).toBeNull()
    expect(
      parsePairingCode(`pelago://pair?code=${'a'.repeat(PAIRING_INPUT_MAX_CHARACTERS)}`)
    ).toBeNull()
  })
})
