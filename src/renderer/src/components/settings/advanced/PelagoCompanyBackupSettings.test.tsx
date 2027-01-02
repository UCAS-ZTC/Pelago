// @vitest-environment happy-dom
// Company backup in Settings also reaches a connected computer, as it did on the Organization page.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const host = vi.hoisted(() => ({
  hosts: [] as unknown[],
  targets: [] as unknown[]
}))
vi.mock('@/lib/bot-hosts', async (original) => ({
  ...(await original<object>()),
  useLiveBotHosts: () => host.hosts
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<object>()),
  callRuntimeRpc: async (target: unknown) => {
    host.targets.push(target)
    throw new Error('Not connected.')
  }
}))

import { PelagoCompanyBackupSettings } from './PelagoCompanyBackupSettings'

const LOCAL = { hostId: 'local', target: { kind: 'local' } }
const SERVER = {
  hostId: 'runtime:office',
  target: { kind: 'environment', environmentId: 'office' }
}

beforeEach(() => {
  host.hosts = [LOCAL]
  host.targets = []
})
afterEach(cleanup)

async function exportNow(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Export / Import' }))
  const dialog = await screen.findByRole('dialog')
  const button = [...dialog.querySelectorAll('button')].find((item) =>
    item.textContent?.startsWith('Export')
  )
  fireEvent.click(button!)
  await waitFor(() => expect(host.targets.length).toBeGreaterThan(0))
}

it('asks for no computer while there is only this one', async () => {
  render(<PelagoCompanyBackupSettings />)
  expect(screen.queryByRole('combobox')).toBeNull()
  await exportNow()
  expect(new Set(host.targets.map((target) => JSON.stringify(target)))).toEqual(
    new Set([JSON.stringify(LOCAL.target)])
  )
})

it('exports the company of the computer that was picked', async () => {
  host.hosts = [LOCAL, SERVER]
  render(<PelagoCompanyBackupSettings />)
  fireEvent.click(screen.getByRole('combobox', { name: 'Select execution host' }))
  const options = await screen.findAllByRole('option')
  fireEvent.click(options[1]!)
  await exportNow()
  expect(new Set(host.targets.map((target) => JSON.stringify(target)))).toEqual(
    new Set([JSON.stringify(SERVER.target)])
  )
})
