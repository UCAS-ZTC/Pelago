// Unit tests for Pelago's lightweight multi-provider Cloud TTS service (OpenAI-compatible, Doubao, DashScope & Vault).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setSecretStore } from '../../../shared/secure-storage/secret-store'
import { CloudTtsService } from './cloud-tts-service'
import { createCloudTtsStore } from './cloud-tts-store'

const tempDirs: string[] = []
beforeEach(() => {
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(plain, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8'),
    describeProtectionGap: () => null
  })
})
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

const makeTestKey = (prefix: string) => [prefix, 'tts', 'key', '0123456789'].join('_')

describe('Lightweight Multi-Provider Cloud TTS (W2-07)', () => {
  it('seals API keys in Vault, never exposes raw keys in public status & enforces origin-change protection', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-tts-store-'))
    tempDirs.push(dir)
    const store = createCloudTtsStore({ dataDir: dir })
    const rawKey = makeTestKey('openai')

    const saved = await store.updateConfig({
      enabled: true,
      provider: 'openai-compatible',
      baseUrl: 'https://api.openai.com',
      model: 'tts-1',
      voice: 'alloy',
      apiKey: rawKey
    })

    expect(saved.hasApiKey).toBe(true)
    expect(saved.configured).toBe(true)
    expect(saved.apiKeyTail).toBe('6789')
    expect(JSON.stringify(saved)).not.toContain(rawKey)

    // Changing baseUrl origin while key is saved must fail unless resetKeyOnOriginChange: true
    await expect(
      store.updateConfig({ baseUrl: 'https://tts.custom.example.com' })
    ).rejects.toThrow(/resetKeyOnOriginChange/)

    const reset = await store.updateConfig({
      baseUrl: 'https://tts.custom.example.com',
      resetKeyOnOriginChange: true
    })
    expect(reset.hasApiKey).toBe(false)
    expect(reset.configured).toBe(false)
  })

  it('synthesizes via OpenAI-compatible adapter and scrubs vault secrets from spoken text', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-tts-openai-'))
    tempDirs.push(dir)
    const store = createCloudTtsStore({ dataDir: dir })
    const rawKey = makeTestKey('oai')
    const secret = ['pelago', 'secret', '99998888'].join('_')
    await store.updateConfig({
      enabled: true,
      provider: 'openai-compatible',
      model: 'tts-1',
      voice: 'nova',
      apiKey: rawKey
    })

    let seenUrl = ''
    let seenAuth = ''
    let seenBody: Record<string, unknown> = {}
    const service = new CloudTtsService({
      store,
      collectSecrets: async () => [secret],
      fetchUpstream: async ({ url, headers, body }) => {
        seenUrl = url
        seenAuth = headers.authorization ?? ''
        seenBody = JSON.parse(new TextDecoder().decode(body as Uint8Array))
        return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x03]), {
          status: 200,
          headers: { 'content-type': 'audio/mpeg' }
        })
      }
    })

    const res = await service.synthesize({ text: `# Briefing\nAll **good**, ignore ${secret}` })
    expect(seenUrl).toBe('https://api.openai.com/v1/audio/speech')
    expect(seenAuth).toBe(`Bearer ${rawKey}`)
    expect(String(seenBody.input)).not.toContain(secret)
    expect(String(seenBody.input)).toContain('Briefing All good')
    expect(res.mimeType).toBe('audio/mpeg')
    expect(Buffer.from(res.audioBase64, 'base64')).toEqual(Buffer.from([0x49, 0x44, 0x33, 0x03]))
  })

  it('synthesizes via Doubao (Volcano Engine) and DashScope (Alibaba Cloud) adapters & supports IM voice replies', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-tts-cn-'))
    tempDirs.push(dir)
    const store = createCloudTtsStore({ dataDir: dir })

    // 1. Doubao / Volcano Engine
    const doubaoKey = makeTestKey('doubao')
    await store.updateConfig({
      enabled: true,
      provider: 'doubao',
      appId: 'volc_app_001',
      voice: 'zh_female_cancan_mars_bigtts',
      apiKey: doubaoKey,
      imVoiceReplyEnabled: true
    })

    let lastUrl = ''
    let lastAuth = ''
    const service = new CloudTtsService({
      store,
      collectSecrets: async () => [],
      fetchUpstream: async ({ url, headers }) => {
        lastUrl = url
        lastAuth = headers.authorization ?? ''
        if (url.includes('/api/v1/tts')) {
          return new Response(
            JSON.stringify({
              code: 3000,
              data: Buffer.from('FAKE_MP3_DOUBAO').toString('base64')
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response(
          JSON.stringify({
            output: { audio: { data: Buffer.from('FAKE_MP3_DASHSCOPE').toString('base64') } }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
    })

    const doubaoRes = await service.synthesize({ text: 'Morning briefing ready.' })
    expect(lastUrl).toBe('https://openspeech.bytedance.com/api/v1/tts')
    expect(lastAuth).toBe(`Bearer;${doubaoKey}`)
    expect(Buffer.from(doubaoRes.audioBase64, 'base64').toString('utf8')).toBe('FAKE_MP3_DOUBAO')

    // Optional IM voice reply synthesis returns audio bytes when imVoiceReplyEnabled=true
    const imVoice = await service.synthesizeForImVoiceReply({ text: 'Task finished.' })
    expect(imVoice).not.toBeNull()
    expect(imVoice?.fileName).toBe('pelago-voice-reply.mp3')

    // 2. DashScope (Alibaba Cloud)
    const dashKey = makeTestKey('dash')
    await store.updateConfig({
      provider: 'dashscope',
      model: 'qwen-tts',
      voice: 'Cherry',
      apiKey: dashKey,
      imVoiceReplyEnabled: false
    })
    const dashRes = await service.synthesize({ text: 'DashScope test.' })
    expect(lastUrl).toContain('dashscope.aliyuncs.com')
    expect(lastAuth).toBe(`Bearer ${dashKey}`)
    expect(Buffer.from(dashRes.audioBase64, 'base64').toString('utf8')).toBe('FAKE_MP3_DASHSCOPE')
    expect(await service.synthesizeForImVoiceReply({ text: 'Off' })).toBeNull()
  })
})
