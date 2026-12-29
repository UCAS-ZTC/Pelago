// @vitest-environment happy-dom
// The vault form as an ordinary owner uses it: pick a service, paste the key, try it, save.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Dialog } from '@/components/ui/dialog'
import { detectForbiddenPaymentCredential } from '../../../../../../shared/ztc-bots/pelago-credential-vault-guard'
import type { PelagoCredentialVaultSummary } from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import en from '../../../../../../shared/i18n/pelago-en.json'
import zhHant from '../../../../../../shared/i18n/pelago-zh-Hant.json'
import zh from '../../../../../../shared/i18n/pelago-zh.json'
import { PELAGO_VAULT_SERVICE_PRESETS } from './pelago-credential-vault-presets'
import { initialVaultProxyFormState } from './pelago-credential-vault-proxy-state'
import {
  buildVaultServicePayload,
  followServiceAddress,
  initialVaultServiceState,
  readServiceAddress
} from './pelago-credential-vault-service-state'
import { explainTryResult } from './pelago-credential-vault-try-result'
import { PelagoCredentialVaultForm } from './PelagoCredentialVaultForm'

const mocks = vi.hoisted(() => ({ test: vi.fn(), upsert: vi.fn(), rpc: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: mocks.error } }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: mocks.rpc }))
vi.mock('./pelago-credential-vault-client', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  testPelagoVaultConnectivity: mocks.test,
  upsertPelagoVaultEntry: mocks.upsert
}))

const SEARCH = 'https://api.exa.ai/search'
const KEY = ['exa', 'fake', '554433'].join('-')
const onForceClose = vi.fn()

function open(editing: PelagoCredentialVaultSummary | null = null): void {
  render(
    <Dialog open onOpenChange={() => {}}>
      <PelagoCredentialVaultForm
        editing={editing} departments={[]} bots={[]} saving={false}
        onSavingChange={vi.fn()} onDirtyChange={vi.fn()} onRequestClose={vi.fn()}
        onForceClose={onForceClose} onSaved={vi.fn(async () => {})}
      />
    </Dialog>
  )
}
const field = (id: string) => document.getElementById(id) as HTMLInputElement
const type = (id: string, value: string) => fireEvent.change(field(id), { target: { value } })
const press = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const saved = async () => {
  await waitFor(() => expect(mocks.upsert).toHaveBeenCalledTimes(1))
  return mocks.upsert.mock.calls[0]![0]
}

const old = (over: Partial<PelagoCredentialVaultSummary> = {}): PelagoCredentialVaultSummary => ({
  id: 'v_old', alias: 'crm', label: 'CRM', category: 'email', serviceName: 'Our CRM',
  loginIdentifier: 'crm-bot', url: 'https://crm.example.com/v2', notesNonSecret: 'private words',
  tags: [], visibility: 'owner_only', authorizedDepartmentIds: [], authorizedBotIds: [],
  proxy: {
    enabled: true, allowedHosts: ['crm.example.com', 'files.example.com'], authScheme: 'header',
    headerName: 'X-Token', headerPrefix: 'Token ', secretSlot: 'secretValue', allowWriteMethods: true,
    allowReadOnlyGraphql: false, allowPrivateNetwork: false
  },
  hasSecret: true, hasSecondarySecret: true, hasRecoveryNotes: true, createdAt: 1, updatedAt: 1, ...over
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.upsert.mockResolvedValue({ entry: {} })
})
afterEach(cleanup)

describe('a new service', () => {
  it('needs only the key after a preset, and saves everything else with it', async () => {
    open()
    press(/^Exa search$/)
    type('vault-secret', KEY)
    expect(field('vault-login')).toBeNull()
    press(/Save Encrypted/)
    expect(await saved()).toMatchObject({
      label: 'Exa web search', alias: 'exa_search', serviceName: 'Exa', loginIdentifier: '',
      url: 'https://api.exa.ai', secretValue: KEY,
      howToUse: expect.stringContaining('numResults'),
      proxy: {
        allowedHosts: ['api.exa.ai'], authScheme: 'header', headerName: 'x-api-key',
        allowWriteMethods: false, mainCall: { method: 'POST', address: SEARCH }
      },
      standingCalls: [{ method: 'POST', address: SEARCH }]
    })
  })

  it('derives website and base address from the one address, and asks for a key in plain words', async () => {
    open()
    press(/^Other web service with a key$/)
    type('vault-label', 'Weather')
    type('vault-address', 'https://api.wea')
    type('vault-address', 'https://api.weather.example/')
    type('vault-address', 'api.weather.example/v1/now?city=x')
    press(/Save Encrypted/)
    expect(mocks.error).toHaveBeenCalledTimes(1)
    expect(mocks.upsert).not.toHaveBeenCalled()
    type('vault-secret', KEY)
    press(/Save Encrypted/)
    expect(await saved()).toMatchObject({
      serviceName: 'Weather', url: 'https://api.weather.example', visibility: 'owner_only',
      proxy: {
        allowedHosts: ['api.weather.example'], authScheme: 'bearer', allowWriteMethods: false,
        mainCall: { method: 'POST', address: 'https://api.weather.example/v1/now' }
      },
      standingCalls: []
    })
  })

  it('is only kept, not used, without an address', async () => {
    open()
    type('vault-label', 'Mail')
    type('vault-secret', KEY)
    press(/Save Encrypted/)
    expect(await saved()).toMatchObject({ label: 'Mail', proxy: null, standingCalls: [] })
  })

  it('takes the key out of the text for employees before anything is sent', () => {
    open()
    press(/^Tavily search$/)
    type('vault-secret', KEY)
    type('vault-how-to-use', `send ${KEY}`)
    expect(field('vault-how-to-use').getAttribute('aria-invalid')).toBe('true')
    press(/Save Encrypted/)
    expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining('text for employees'))
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('offers Exa as the search service of everybody, and moves the key only when asked to', async () => {
    mocks.rpc.mockResolvedValue({})
    open()
    press(/^Exa search$/)
    const offer = screen.getByRole<HTMLButtonElement>('button', { name: /Use it for web search/ })
    expect(offer.disabled).toBe(true)
    type('vault-secret', KEY)
    expect(mocks.rpc).not.toHaveBeenCalled()
    fireEvent.click(offer)
    await waitFor(() => expect(onForceClose).toHaveBeenCalled())
    expect(mocks.rpc).toHaveBeenCalledWith(expect.anything(), 'pelago.webSearch.saveConfig', {
      provider: 'exa', keyProvider: 'exa', apiKey: KEY
    })
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
})

describe('trying it once', () => {
  it('sends the sample the owner sees, and says what to look at', async () => {
    open()
    press(/^Exa search$/)
    type('vault-secret', KEY)
    type('vault-sample', '{"query":"tea"}')
    mocks.test.mockResolvedValueOnce({ ok: false, status: 401, latencyMs: 1, snippet: '{"error":"Invalid API key"}' })
    press(/Try it once/)
    expect(await screen.findByText(/did not accept the key/)).toBeTruthy()
    expect(mocks.test.mock.calls[0]![0]).toMatchObject({
      testUrl: SEARCH, method: 'POST', body: '{"query":"tea"}', secretValue: KEY,
      headers: { 'content-type': 'application/json' },
      proxy: { mainCall: { method: 'POST', address: SEARCH } }
    })
    mocks.test.mockResolvedValueOnce({ ok: true, status: 200, latencyMs: 1, snippet: '{"results":[]}' })
    press(/Try it once/)
    expect(await screen.findByText(/It works/)).toBeTruthy()
    type('vault-secret', `${KEY.slice(0, -1)}9`)
    expect(screen.queryByText(/It works/)).toBeNull()
  })

  it.each([
    [401, 'missing x-api-key header', /did not find a key/],
    [403, 'forbidden', /did not accept the key/],
    [404, '', /nothing at this address/],
    [405, '', /used another way/],
    [400, 'query is required', /did not understand the sample/],
    [429, '', /used too much/],
    [503, '', /problem of its own/],
    [null, '', /could not be reached/]
  ])('explains %s', (status, snippet, words) => {
    const t = ((_key: string, fallback: string) => fallback) as never
    const shown = explainTryResult(
      { ok: false, status, latencyMs: 1, snippet },
      { scheme: 'header', keyName: 'x-api-key' },
      t
    )
    expect(shown.title).toMatch(words)
    expect(shown.advice).toBeTruthy()
  })
})

describe('an entry saved before', () => {
  it('loses nothing when only its name changes', async () => {
    open(old())
    type('vault-label', 'CRM 2')
    press(/^Save$/)
    const input = await saved()
    expect(input).toMatchObject({
      id: 'v_old', label: 'CRM 2', alias: 'crm', category: 'email', serviceName: 'Our CRM',
      loginIdentifier: 'crm-bot', url: 'https://crm.example.com/v2', notesNonSecret: 'private words',
      howToUse: null, visibility: 'owner_only', standingCalls: [],
      proxy: {
        allowedHosts: ['crm.example.com', 'files.example.com'], headerName: 'X-Token',
        headerPrefix: 'Token ', allowWriteMethods: true
      }
    })
    expect(input.proxy).not.toHaveProperty('mainCall')
    for (const secret of ['secretValue', 'secondarySecret', 'recoveryNotes']) {
      expect(input[secret]).toBeUndefined()
    }
  })

  it('shows the addresses that do not ask, and each can be taken back', async () => {
    const other = { method: 'POST' as const, address: 'https://crm.example.com/notes' }
    const main = { method: 'POST' as const, address: 'https://crm.example.com/find' }
    open(old({ proxy: { ...old().proxy!, mainCall: main }, standingCalls: [main, other] }))
    expect(field('vault-no-ask').getAttribute('aria-checked')).toBe('true')
    press(/Ask again about https:\/\/crm\.example\.com\/notes/)
    fireEvent.click(field('vault-no-ask'))
    press(/Another address that should not ask/)
    const add = screen.getByLabelText('Address that should not ask')
    fireEvent.change(add, { target: { value: 'https://evil.example/x' } })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /^Add$/ }).disabled).toBe(true)
    fireEvent.change(add, { target: { value: 'https://files.example.com/put?x=1' } })
    press(/^Add$/)
    press(/^Save$/)
    expect((await saved()).standingCalls).toEqual([
      { method: 'POST', address: 'https://files.example.com/put' }
    ])
  })

  it('that only keeps a password opens with all its fields', () => {
    open(old({ proxy: null }))
    expect(field('vault-login').value).toBe('crm-bot')
    expect(field('vault-address').value).toBe('')
  })
})

describe('the address', () => {
  const proxy = { ...initialVaultProxyFormState(null), allowedHostsText: 'files.example.com' }

  it('never leaves the key bound to a website that was only typed on the way', () => {
    let state = { address: '', url: '', proxy }
    for (const next of ['https://api.old.example/a', 'https://', 'https://api.new', 'https://api.new.example/b']) {
      const followed = followServiceAddress({ before: state.address, next, url: state.url, proxy: state.proxy })
      state = { address: next, url: followed.url, proxy: { ...state.proxy, ...followed.proxy } }
    }
    expect(state.proxy.allowedHostsText).toBe('files.example.com, api.new.example')
    expect(state.url).toBe('https://api.new.example')
  })

  it('must be https, and an address at home needs its own switch', () => {
    expect(readServiceAddress('http://api.example.com/x', false)?.problem).toBe('http')
    expect(readServiceAddress('http://192.168.1.5:8080/x', false)?.problem).toBe('private')
    expect(readServiceAddress('http://192.168.1.5:8080/x', true)?.problem).toBeNull()
    expect(readServiceAddress('not an address', false)).toBeNull()
  })

  it('drops its "no need to ask" when it becomes another address or only reads', () => {
    const service = {
      ...initialVaultServiceState(null), address: SEARCH, method: 'POST' as const, isAllowedForGood: true
    }
    expect(buildVaultServicePayload(service, false).standingCalls).toEqual([{ method: 'POST', address: SEARCH }])
    expect(buildVaultServicePayload({ ...service, method: 'GET' }, false).standingCalls).toEqual([])
  })
})

it('has presets whose text for employees fits, in every language', () => {
  const texts = PELAGO_VAULT_SERVICE_PRESETS.flatMap((preset) => {
    const name = preset.howToUseKey?.split('.').at(-1)
    return name
      ? [en, zh, zhHant].map((catalog) => (catalog.pelago.vault.howTo as Record<string, string>)[name]!)
      : []
  })
  expect(texts).toHaveLength(18)
  for (const howToUse of texts) {
    expect(howToUse.length).toBeLessThanOrEqual(1000)
    expect(detectForbiddenPaymentCredential({ howToUse }).blocked).toBe(false)
  }
})
