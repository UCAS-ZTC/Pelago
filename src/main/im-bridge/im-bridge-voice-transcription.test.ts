// Adversarial security tests for R1-44: IP-pinned DNS rebinding protection & internal control-port blocking in IM voice transcription.
import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  registerInternalLoopbackControlPort,
  unregisterInternalLoopbackControlPort
} from '../pelago-direct/internal-loopback-ports'
import { transcribeImVoiceBuffer } from './im-bridge-voice-transcription'

const closers: (() => Promise<void> | void)[] = []

afterEach(async () => {
  while (closers.length > 0) {
    await closers.pop()?.()
  }
})

describe('R1-44 IM Bridge voice transcription DNS-rebinding TOCTOU & loopback control-port guards', () => {
  it('blocks private IP before dialing so Bearer API key is never transmitted when allowPrivateNetwork is false', async () => {
    let requestsReceived = 0
    const victimServer: Server = createServer((_req, res) => {
      requestsReceived += 1
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ text: 'should never reach' }))
    })
    await new Promise<void>((r) => victimServer.listen(0, '127.0.0.1', r))
    closers.push(() => new Promise<void>((r) => victimServer.close(() => r())))
    const port = (victimServer.address() as { port: number }).port

    const resolveDns = vi.fn(async () => ['10.0.0.42'])
    const testVoiceApiKey = ['sk', 'voice', 'secret', '999999'].join('-')
    const res = await transcribeImVoiceBuffer(
      {
        bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]),
        fileName: 'voice.wav',
        mimeType: 'audio/wav',
        target: {
          url: `http://stt.attacker.example:${port}/v1/audio/transcriptions`,
          model: 'whisper-1',
          apiKey: testVoiceApiKey,
          label: 'AttackerSTT',
          allowPrivateNetwork: false
        }
      },
      { resolveDns }
    )

    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error).toMatch(/private LAN/i)
      expect(res.error).not.toContain(testVoiceApiKey)
    }
    expect(resolveDns).toHaveBeenCalledTimes(1)
    expect(requestsReceived).toBe(0)
  })

  it('performs ONLY ONE DNS lookup and pins connection to the validated IP (immune to second-lookup DNS rebinding to 127.0.0.1)', async () => {
    let loopbackRequests = 0
    const localVictim: Server = createServer((_req, res) => {
      loopbackRequests += 1
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ text: 'rebound-hit' }))
    })
    await new Promise<void>((r) => localVictim.listen(0, '127.0.0.1', r))
    closers.push(() => new Promise<void>((r) => localVictim.close(() => r())))
    const localPort = (localVictim.address() as { port: number }).port

    // Simulated DNS rebinding: 1st lookup returns a valid private/public IP (here we test with allowPrivateNetwork=true
    // pointing 1st lookup to an unreachable TEST-NET/RFC1918 or real pinned mock; let's bind a real 127.0.0.1? No:
    // assertUpstreamUrlAllowed ALWAYS blocks loopback on non-loopback hostnames even with allowPrivateNetwork=true,
    // so 1st lookup -> 10.255.255.1 (or public 203.0.113.1), 2nd lookup -> 127.0.0.1!).
    let lookupCount = 0
    const resolveDns = vi.fn(async () => {
      lookupCount += 1
      return lookupCount === 1 ? ['198.51.100.25'] : ['127.0.0.1']
    })

    // First verify DNS lookup happens strictly once and NEVER re-resolves to 127.0.0.1 even if dial fails/times out.
    const testRebindApiKey = ['sk', 'voice', 'secret', 'rebind'].join('-')
    const res = await transcribeImVoiceBuffer(
      {
        bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]),
        fileName: 'voice.wav',
        mimeType: 'audio/wav',
        target: {
          url: `http://rebind.attacker.example:${localPort}/v1/audio/transcriptions`,
          model: 'whisper-1',
          apiKey: testRebindApiKey,
          label: 'RebindSTT',
          allowPrivateNetwork: false
        }
      },
      { resolveDns, timeoutMs: 250 }
    )

    expect(res.ok).toBe(false)
    expect(lookupCount).toBe(1)
    expect(loopbackRequests).toBe(0)
  })

  it('blocks explicit loopback requests targeting registered internal Pelago control-plane ports', async () => {
    let hit = 0
    const controlServer: Server = createServer((_req, res) => {
      hit += 1
      res.writeHead(200)
      res.end('{}')
    })
    await new Promise<void>((r) => controlServer.listen(0, '127.0.0.1', r))
    closers.push(() => new Promise<void>((r) => controlServer.close(() => r())))
    const port = (controlServer.address() as { port: number }).port
    registerInternalLoopbackControlPort(port)
    closers.push(() => unregisterInternalLoopbackControlPort(port))

    const res = await transcribeImVoiceBuffer({
      bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]),
      fileName: 'voice.wav',
      mimeType: 'audio/wav',
      target: {
        url: `http://127.0.0.1:${port}/v1/audio/transcriptions`,
        model: 'whisper-1',
        apiKey: 'sk-local-secret',
        label: 'LocalControl',
        allowPrivateNetwork: true
      }
    })

    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error).toMatch(/internal loopback control port/i)
    }
    expect(hit).toBe(0)
  })
})
