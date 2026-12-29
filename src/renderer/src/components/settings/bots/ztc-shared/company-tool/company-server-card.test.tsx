// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PelagoComputer } from '../../../../../../../shared/ztc-bots/pelago-company-tool'
import { PELAGO_COMPUTER_PROBLEMS } from '../../../../../../../shared/ztc-bots/pelago-computer-words'
import type { PelagoCredentialVaultSummary } from '../../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import { CompanyServerCard } from './CompanyServerCard'

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: mocks.rpc }))

const computer: PelagoComputer = {
  host: '203.0.113.7',
  port: 22022,
  user: 'agent',
  signIn: 'password',
  use: 'ask',
  hostKey: 'SHA256:one'
}
const entry: PelagoCredentialVaultSummary = {
  id: 'v_1',
  label: 'Agent box',
  category: 'dev_service',
  serviceName: 'Agent box',
  loginIdentifier: 'agent',
  url: null,
  notesNonSecret: null,
  tags: [],
  visibility: 'all_bots',
  authorizedDepartmentIds: [],
  authorizedBotIds: [],
  computer,
  hasSecret: true,
  hasSecondarySecret: false,
  hasRecoveryNotes: false,
  createdAt: 1,
  updatedAt: 1
}

function show(use: PelagoComputer['use'] = 'ask') {
  const onDelete = vi.fn(async () => undefined)
  const onEdit = vi.fn()
  const view = render(
    <CompanyServerCard
      entry={entry}
      computer={{ ...computer, use }}
      deptNameById={new Map()}
      botNameById={new Map()}
      onEdit={onEdit}
      onDelete={onDelete}
      onChanged={vi.fn()}
    />
  )
  return { ...view, onDelete, onEdit }
}
const press = (name: string): void => {
  fireEvent.click(screen.getByRole('button', { name }))
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('says where the server is, who may use it and whether it asks', () => {
  const { container } = show()
  expect(container.textContent).toContain('agent@203.0.113.7:22022')
  expect(container.textContent).toContain('All employees')
  expect(container.textContent).toContain('You are asked once before something is changed')
  cleanup()
  expect(show('free').container.textContent).toContain('Employees use it without asking you')
})

it('asks before it deletes, and opens the change', async () => {
  const { onDelete, onEdit } = show()
  press('Change')
  expect(onEdit).toHaveBeenCalledWith(entry)
  press('Delete')
  expect(onDelete).not.toHaveBeenCalled()
  press('Really delete')
  await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1))
})

it('explains another machine at the address, and trusts it only when told so', async () => {
  mocks.rpc.mockResolvedValueOnce({
    tried: { ok: false, words: PELAGO_COMPUTER_PROBLEMS.host_key_changed }
  })
  show()
  press('Try it once')
  expect((await screen.findByRole('alert')).textContent).toContain('Another machine answers')
  expect(mocks.rpc).toHaveBeenCalledTimes(1)
  mocks.rpc.mockResolvedValue({ tried: { ok: true, words: 'Signed in.' } })
  press('I reinstalled it, trust it again')
  await screen.findByText('Signed in.')
  expect(mocks.rpc.mock.calls[1]).toEqual([
    { kind: 'local' },
    'bots.vault.upsert',
    expect.objectContaining({ id: 'v_1', computer: { ...computer, hostKey: null } })
  ])
  expect(screen.queryByRole('alert')).toBeNull()
})
