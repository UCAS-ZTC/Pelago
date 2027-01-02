// @vitest-environment happy-dom
// "Add a tool" as an owner uses it: paste, look, save, try; or hand it to an employee.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PELAGO_COMPUTER_PROBLEMS } from '../../../../../../../shared/ztc-bots/pelago-computer-words'
import type { PelagoCredentialVaultSummary } from '../../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import { AddCompanyToolDialog } from './AddCompanyToolDialog'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  openHome: vi.fn(async (_bot: unknown, _options: { draft: string }) => true),
  error: vi.fn()
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: mocks.rpc }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: mocks.error } }))
vi.mock('@/components/pelago-org/pelago-org-client', () => ({
  fetchPelagoOrgState: async () => ({ departments: [{ deptId: 'd1', name: 'Web' }] })
}))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [
    { id: 'b1', name: 'Mei', hostId: 'local', paused: false },
    { id: 'b2', name: 'Ada', hostId: 'local', paused: false, org: { role: 'chief' } },
    { id: 'b3', name: 'Far', hostId: 'runtime:office', paused: false }
  ],
  openBotHomeTab: mocks.openHome,
  sendBotChatMessage: vi.fn()
}))

const WORD = ['Tr1al', 'Only', '9931'].join('-')
const KEY = ['0571', 'b196', 'b718', '46f9', '82a4'].join('-')
const onSaved = vi.fn(async () => undefined)
const onClose = vi.fn()
const onChoose = vi.fn()

function open(server: PelagoCredentialVaultSummary | null = null): void {
  render(
    <AddCompanyToolDialog
      open
      server={server}
      onClose={onClose}
      onSaved={onSaved}
      onChoose={onChoose}
    />
  )
}
const paste = (text: string): void => {
  fireEvent.change(screen.getByLabelText('Content from the provider'), {
    target: { value: text }
  })
}
const press = (name: string | RegExp): void => {
  fireEvent.click(screen.getByRole('button', { name }))
}
const fill = (label: string, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
const sent = (method: string) =>
  mocks.rpc.mock.calls.filter((call) => call[1] === method).map((call) => call[2])
const savedDraft = async () => {
  await waitFor(() => expect(sent('bots.companyTool.save')).toHaveLength(1))
  return sent('bots.companyTool.save')[0].draft
}
/** The fields of a recognized tool, behind its line. */
const card = (name: string): HTMLElement => {
  const edit = screen.queryByRole('button', { name: `Edit ${name}` })
  if (edit?.getAttribute('aria-expanded') === 'false') {
    fireEvent.click(edit)
  }
  return screen.getByRole('group', { name })
}

beforeEach(() => {
  let next = 0
  mocks.rpc.mockImplementation(async (_target: unknown, method: string, params: never) => {
    const { secrets, draft } = params as { secrets?: unknown[]; draft?: { name: string; kind: string } }
    return method === 'bots.vault.keepSecrets'
      ? { refs: secrets?.map(() => `k${next++}vault0`) }
      : method === 'bots.companyTool.save'
        ? { tool: { id: 'v_1', kind: draft?.kind, name: draft?.name, tried: { ok: true, words: 'Signed in.' } } }
        : { tried: { ok: true, words: 'Signed in again.' } }
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('what is recognized', () => {
  it('shows a server, saves it for everyone and tries it', async () => {
    open()
    paste(`ssh agent@203.0.113.7 -p 22022\n密码：${WORD}`)
    const text = card('203.0.113.7').textContent ?? ''
    expect(text).toContain('Server')
    expect(text).toContain('203.0.113.7:22022')
    expect(text).toContain('agent')
    expect(text).toContain('Password')
    expect(text).not.toContain(WORD)
    fill('Name', 'Agent box')
    fireEvent.click(screen.getByRole('switch', { name: /only for employees/ }))
    press('Use the suggestion')
    // Nothing is stored before the owner says so.
    expect(mocks.rpc).not.toHaveBeenCalled()
    press('Save and try once')
    expect(await savedDraft()).toEqual({
      kind: 'computer',
      name: 'Agent box',
      forWhom: { who: 'everyone' },
      host: '203.0.113.7',
      port: 22022,
      user: 'agent',
      signIn: 'password',
      use: 'free',
      secretRef: 'k0vault0',
      howToUse: expect.stringContaining('A server for our work')
    })
    expect(sent('bots.vault.keepSecrets')).toEqual([
      { secrets: [{ kind: 'password', value: WORD }], hosts: ['203.0.113.7'] }
    ])
    await screen.findByText('Saved, and it works. Employees can use it from now on.')
    expect(onSaved).toHaveBeenCalledTimes(1)
    press('Try again: Agent box')
    await screen.findByText('Signed in again.')
    expect(sent('bots.companyTool.try')).toEqual([{ id: 'v_1', kind: 'computer' }])
  })

  it('says when the same server is there already, and adds it all the same when the owner insists', async () => {
    const answer = mocks.rpc.getMockImplementation()!
    mocks.rpc.mockImplementation(async (target: unknown, method: string, params: { again?: boolean }) => {
      if (method === 'bots.companyTool.save' && !params.again) {
        throw new Error('"same": this tool exists already: "Office "A" box"')
      }
      return answer(target, method, params)
    })
    open()
    paste(`ssh agent@203.0.113.7 -p 22022\n密码：${WORD}`)
    press('Save and try once')
    expect((await screen.findByRole('alert')).textContent).toContain('“Office "A" box” has the same address')
    expect(onSaved).not.toHaveBeenCalled()
    press('Add this one as well')
    await screen.findByText('Saved, and it works. Employees can use it from now on.')
    expect(sent('bots.companyTool.save').map(({ again }) => again)).toEqual([undefined, true])
    // The code of the refused one is given back.
    expect(sent('bots.vault.dropKeptSecrets')).toEqual([{ refs: ['k0vault0'] }])
  })

  it('shows a web service and where its key goes', async () => {
    open()
    paste(`搜索工具，其密钥是${KEY} POST https://api.exa.ai/search`)
    const text = card('Exa').textContent ?? ''
    expect(text).toContain('Web service')
    expect(text).toContain('POST https://api.exa.ai/search')
    expect(text).toContain('x-api-key')
    expect(text).not.toContain(KEY)
    press('Save and try once')
    expect(await savedDraft()).toMatchObject({
      kind: 'web_service',
      secretRef: 'k0vault0',
      withoutAsking: false,
      keyGoes: { as: 'header', name: 'x-api-key' }
    })
  })

  it('shows a tool server, and puts the code inside its settings', async () => {
    open()
    paste(
      JSON.stringify({
        mcpServers: { box: { command: 'npx', args: ['-y', 'box-mcp'], env: { BOX_API_KEY: KEY } } }
      })
    )
    const text = card('box').textContent ?? ''
    expect(text).toContain('Tool server')
    expect(text).toContain('npx -y box-mcp')
    expect(text).not.toContain(KEY)
    expect(screen.queryByRole('switch')).toBeNull()
    press('Save and try once')
    expect(await savedDraft()).toMatchObject({
      kind: 'tool_server',
      run: { by: 'command', env: { BOX_API_KEY: 'k0vault0' } }
    })
  })

  it('asks for the password alone when only that is missing', async () => {
    open()
    paste('ssh agent@203.0.113.7')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save and try once' }).disabled).toBe(true)
    expect(screen.queryByLabelText('Account')).toBeNull()
    fill('Password, or the whole private key', WORD)
    press('Save and try once')
    expect(await savedDraft()).toMatchObject({ user: 'agent', signIn: 'password', secretRef: 'k0vault0' })
  })
})

describe('what is not recognized', () => {
  it('goes to the assistant of the chief, codes in place of the secret', async () => {
    open()
    paste(`BOXCLOUD_API_KEY=${KEY}`)
    expect(screen.getByText('A key without an address. Add the address it is for.')).toBeTruthy()
    press('Leave it to Ada')
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const [bot, options] = mocks.openHome.mock.calls[0]!
    expect(bot).toMatchObject({ id: 'b2' })
    expect(options.draft).toContain('Please register this as a tool of the company')
    expect(options.draft).toContain('BOXCLOUD_API_KEY=\u3014Key k0vault0\u3015')
    expect(options.draft).not.toContain(KEY)
    expect(sent('bots.companyTool.save')).toEqual([])
  })

  it('says that a link to a project is no tool, and that the assistant can install it', () => {
    open()
    paste('https://github.com/acme/mcp-server')
    expect(screen.getByText(/the page of a project, not a tool. Ada can install the program/)).toBeTruthy()
    expect(screen.queryByText('Recognized as')).toBeNull()
    paste('Our notes about the trip')
    expect(screen.getByText(/Pelago does not recognize this. Ada can look it up/)).toBeTruthy()
  })

  it('lets the owner choose between two keys, without showing them', async () => {
    open()
    paste(`https://api.example.com/v1\nApp key: ${KEY}\nApp secret: ${KEY}x`)
    fireEvent.click(screen.getByRole('radio', { name: 'App secret' }))
    expect(card('Example').textContent).not.toContain(KEY)
    press('Save and try once')
    await savedDraft()
    expect(sent('bots.vault.keepSecrets')).toEqual([
      expect.objectContaining({ secrets: [{ kind: 'key', value: `${KEY}x` }] })
    ])
  })

  it('asks for the address of a key that stands alone, and knows some keys by their beginning', async () => {
    open()
    paste(`api_key: ${KEY}`)
    fireEvent.change(screen.getByLabelText('Address of the service'), { target: { value: 'https://api.exa.ai/search' } })
    press('Continue')
    expect(card('Exa').textContent).toContain('x-api-key')
    const tavily = ['tvly', 'a1b2c3d4e5f6g7h8i9'].join('-')
    paste(tavily)
    press('Save and try once')
    expect(await savedDraft()).toMatchObject({ name: 'Tavily', method: 'POST', address: 'https://api.tavily.com/search' })
  })

  it('takes no bank card and no words of a wallet, and hands them to nobody', async () => {
    open()
    paste(['4111', '1111', '1111', '1111'].join(' '))
    expect(screen.getByText(/^Bank cards, payment PINs/)).toBeTruthy()
    press('Leave it to Ada')
    await waitFor(() => expect(mocks.openHome).toHaveBeenCalled())
    expect(mocks.openHome.mock.calls[0]![1]).not.toHaveProperty('draft')
  })

  it('leaves out what has no tick, and turns an address without a key into a tool service on a click', async () => {
    open()
    paste(JSON.stringify({ mcpServers: { box: { command: 'npx', args: ['box-mcp'] }, map: { command: 'npx', args: ['map-mcp'] } } }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'box' }))
    press('Save and try once')
    expect(await savedDraft()).toMatchObject({ name: 'map' })
    cleanup()
    mocks.rpc.mockClear()
    open()
    paste('https://tools.example.com/orders')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save and try once' }).disabled).toBe(true)
    press('This address is a tool service')
    press('Save and try once')
    expect(await savedDraft()).toMatchObject({ kind: 'tool_server', run: { by: 'url', url: 'https://tools.example.com/orders' } })
  })

  it('never shows a pasted key, and hides a typed one when the box is left', () => {
    open()
    const box = screen.getByLabelText<HTMLTextAreaElement>('Content from the provider')
    paste(`Orders\nhttps://orders.example.com/mcp\nkey: ${KEY}`)
    expect(box.value).toContain('\u3014Key k0000000\u3015')
    expect(document.body.innerHTML).not.toContain(KEY)
    let typed = `${box.value}\ntoken: `
    for (const sign of KEY) {
      typed += sign
      fireEvent.change(box, { target: { value: typed } })
    }
    fireEvent.blur(box)
    expect(box.value).not.toContain(KEY)
  })

  it('stays open with the text when the secret cannot be kept', async () => {
    mocks.rpc.mockRejectedValue(new Error('locked'))
    open()
    paste(`BOXCLOUD_API_KEY=${KEY}`)
    press('Leave it to Ada')
    await waitFor(() => expect(mocks.error).toHaveBeenCalled())
    expect(mocks.openHome).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('leads to the long form and to a server filled in by hand', async () => {
    open()
    press('Web service')
    press('Tool server')
    press('Online service')
    await waitFor(() =>
      expect(onChoose.mock.calls.map(([choice]) => choice.kind)).toEqual(['web_service', 'tool_server', 'online'])
    )
    press('Server')
    fill('Name', 'Box')
    fill('Address', 'box.example.com')
    fill('Password, or the whole private key', WORD)
    press('Save and try once')
    expect(await savedDraft()).toMatchObject({ host: 'box.example.com', port: 22, user: 'root' })
  })
})

it('drops the kept secret when saving is refused, and saves on the second go', async () => {
  const usual = mocks.rpc.getMockImplementation()!
  mocks.rpc.mockImplementation(async (target, method, params) => {
    if (method === 'bots.companyTool.save') {
      throw new Error('"address": must start with https://: a key is not sent over an open connection.')
    }
    return usual(target, method, params)
  })
  open()
  paste(`agent:${WORD}@203.0.113.7:22022`)
  press('Save and try once')
  await screen.findByText(/^Check the address: it has to be complete/)
  expect(sent('bots.vault.dropKeptSecrets')).toEqual([{ refs: ['k0vault0'] }])
  mocks.rpc.mockImplementation(usual)
  press('Save and try once')
  await screen.findByText('Saved, and it works. Employees can use it from now on.')
})

it('says in the language of the app why a try failed, and changes the same tool afterwards', async () => {
  const usual = mocks.rpc.getMockImplementation()!
  mocks.rpc.mockImplementation(async (target, method, params) => {
    const answer = await usual(target, method, params)
    return method === 'bots.companyTool.save'
      ? { tool: { ...answer.tool, tried: { ok: false, words: PELAGO_COMPUTER_PROBLEMS.refused } } }
      : answer
  })
  open()
  paste(`agent:${WORD}@203.0.113.7:22022`)
  press('Save and try once')
  await screen.findByText('Saved, but the try did not work.')
  press('Change')
  card('203.0.113.7')
  fill('Name', 'Box')
  press('Save and try once')
  await waitFor(() => expect(sent('bots.companyTool.save')).toHaveLength(2))
  expect(sent('bots.companyTool.save')[1].draft).toMatchObject({ id: 'v_1', name: 'Box' })
})

it('changes a saved server without its password, unless it goes to another machine', async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the members the dialog reads.
  const server = {
    id: 'v_9',
    label: 'Box',
    visibility: 'departments',
    authorizedDepartmentIds: ['d1'],
    authorizedBotIds: [],
    computer: {
      host: '203.0.113.7',
      port: 22,
      user: 'root',
      signIn: 'password',
      use: 'ask',
      hostKey: 'SHA256:one'
    },
    hasSecret: true
  } as unknown as PelagoCredentialVaultSummary
  open(server)
  fill('Address', '203.0.113.8')
  expect(screen.getByRole('alert').textContent).toContain('Enter the password or key again')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save and try once' }).disabled).toBe(true)
  fill('Address', '203.0.113.7')
  fireEvent.click(screen.getByRole('switch'))
  press('Save and try once')
  const draft = await savedDraft()
  expect(draft).toMatchObject({
    id: 'v_9',
    use: 'free',
    forWhom: { who: 'departments', departmentIds: ['d1'] }
  })
  expect(draft.secretRef).toBeUndefined()
  expect(sent('bots.vault.keepSecrets')).toEqual([])
})
