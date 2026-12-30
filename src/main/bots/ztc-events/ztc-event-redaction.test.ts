import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ZtcEventsStore } from './ztc-events-store'
import { inProcessZtcEvents } from './ztc-events-ops'
import { ZtcEventEngine } from './ztc-event-engine'
import { ZtcCardsStore } from '../ztc-cards/ztc-cards-store'
import { inProcessZtcCards } from '../ztc-cards/ztc-cards-ops'

const synth = (...parts: string[]) => parts.join('')

describe('ZtcEventEngine pre-persistence secret redaction', () => {
  const dirs: string[] = []
  const disposables: { dispose: () => void }[] = []

  function createHarness() {
    const dir = mkdtempSync(join(tmpdir(), 'ztc-event-redact-'))
    dirs.push(dir)
    const eventsStore = ZtcEventsStore.open(join(dir, 'events.sqlite'))
    const cardsStore = ZtcCardsStore.open(join(dir, 'cards.sqlite'))
    disposables.push(eventsStore, cardsStore)
    const woken: { botId: string; prompt: string }[] = []
    const cardsRemote = inProcessZtcCards(() => cardsStore)
    const engine = new ZtcEventEngine({
      store: () => inProcessZtcEvents(() => eventsStore),
      botCards: {
        upsert: (input) => cardsRemote.upsert(input),
        patchPoint: (input) => cardsRemote.patchPoint(input)
      },
      wakeBot: async ({ botId, prompt }) => {
        woken.push({ botId, prompt })
        return `woke ${botId}`
      },
      runAutomation: async (id) => `ran ${id}`,
      runCommand: async () => ({ exitCode: 0, stdout: '{}', stderr: '', timedOut: false }),
      notifyChanged: () => {}
    })
    return { engine, eventsStore, woken }
  }

  afterEach(() => {
    while (disposables.length > 0) {
      disposables.pop()?.dispose()
    }
    while (dirs.length > 0) {
      rmSync(dirs.pop()!, { recursive: true, force: true })
    }
  })

  it('redacts secrets in payload, result, nested objects/arrays, and secret-named keys before storing and rendering templates', async () => {
    const { engine, eventsStore, woken } = createHarness()
    const fakeApiKey = synth('ak_', 'secret9876543210')
    const fakeSk = ['sk', 'proj', 'eventLeakTest9876543210abcdef'].join('-')
    const fakeCnPwd = synth('Pwd', '9988!@')
    const fakeRawPass = synth('my-plain-', 'pass-7788')
    const fakeRawTok = synth('opaque-tok-', '4455')

    await engine.upsertRule({
      id: 'rule-redact-check',
      name: 'Forward note',
      eventTypes: ['custom.deploy'],
      cooldownMs: 0,
      routes: [
        {
          id: 'r1',
          name: 'Wake bot',
          action: {
            kind: 'wake_bot',
            botId: 'bot-a',
            promptTemplate: 'Note: {{payload.note}} / Pwd: {{payload.password}} / Res: {{result.cn}}'
          }
        }
      ]
    })

    const emitted = await engine.emit({
      type: 'custom.deploy',
      source: 'cli',
      payload: {
        note: `failed with api_key=${fakeApiKey}`,
        password: fakeRawPass,
        token: fakeRawTok,
        nested: {
          items: [fakeSk, 42, true, 'plain status text'],
          meta: { ok: true, max_tokens: 4096 }
        },
        count: 7,
        ok: true
      },
      result: {
        cn: `\u5bc6\u7801\uff1a${fakeCnPwd}`,
        score: 98.5,
        passed: true,
        summary: 'normal summary text'
      }
    })

    // Event is NOT rejected or dropped.
    expect(emitted.dispatches).toHaveLength(1)
    const persisted = eventsStore.getEvent(emitted.event.eventId)
    expect(persisted).not.toBeNull()

    const serialized = JSON.stringify(persisted)
    expect(serialized).not.toContain(fakeApiKey)
    expect(serialized).not.toContain(fakeSk)
    expect(serialized).not.toContain(fakeCnPwd)
    expect(serialized).not.toContain(fakeRawPass)
    expect(serialized).not.toContain(fakeRawTok)

    // Numbers, booleans, and ordinary text stay untouched.
    expect(persisted?.payload.count).toBe(7)
    expect(persisted?.payload.ok).toBe(true)
    expect(persisted?.payload.password).toBe('[redacted]')
    expect(persisted?.payload.token).toBe('[redacted]')
    expect(persisted?.payload.nested).toEqual({
      items: ['[redacted-secret]', 42, true, 'plain status text'],
      meta: { ok: true, max_tokens: 4096 }
    })
    expect(persisted?.result.score).toBe(98.5)
    expect(persisted?.result.passed).toBe(true)
    expect(persisted?.result.summary).toBe('normal summary text')

    // Template delivered to wakeBot also sees only redacted values.
    expect(woken).toHaveLength(1)
    expect(woken[0]!.prompt).not.toContain(fakeApiKey)
    expect(woken[0]!.prompt).not.toContain(fakeRawPass)
    expect(woken[0]!.prompt).not.toContain(fakeCnPwd)
    expect(woken[0]!.prompt).toContain('[redacted]')
  })

  it('also redacts secrets arriving through Chinese key names and external local webhook events', async () => {
    const { engine, eventsStore } = createHarness()
    const fakeCnKeyVal = synth('secret', '_9988aa')
    const fakeWebhookKey = synth('wh_', 'tok1234567890')
    const emitted = await engine.emit({
      type: 'local.webhook.deploy',
      source: 'local.webhook',
      payload: {
        '\u5bc6\u7801': fakeCnKeyVal,
        '\u9a8c\u8bc1\u7801': 482910,
        detail: `api_key=${fakeWebhookKey}`,
        version: 3,
        dryRun: false
      },
      result: {
        '\u79d8\u94a5': fakeCnKeyVal,
        ok: true
      }
    })
    const persisted = eventsStore.getEvent(emitted.event.eventId)
    expect(persisted?.payload['\u5bc6\u7801']).toBe('[redacted]')
    expect(persisted?.payload['\u9a8c\u8bc1\u7801']).toBe('[redacted]')
    expect(persisted?.payload.detail).toBe('api_key=[redacted]')
    expect(persisted?.payload.version).toBe(3)
    expect(persisted?.payload.dryRun).toBe(false)
    expect(persisted?.result['\u79d8\u94a5']).toBe('[redacted]')
    expect(persisted?.result.ok).toBe(true)
  })
})
