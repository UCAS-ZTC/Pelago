// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PelagoDataMoveStatus } from '../../../../../shared/ztc-bots/pelago-data-move-contract'
import { PelagoDataFolderCard } from './PelagoDataFolderCard'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: rpc }))
afterEach(cleanup)

const shown = async (status: PelagoDataMoveStatus) => {
  rpc.mockResolvedValue(status)
  const view = render(<PelagoDataFolderCard />)
  await vi.waitFor(() => expect(rpc).toHaveBeenCalled())
  return view
}

it('says why the move was put off and offers it again', async () => {
  const relaunch = vi.fn()
  Object.assign(window, { api: { app: { relaunch } } })
  await shown({ state: 'waiting', putOff: { reason: 'no-space', detail: null, at: '2027-01-02' } })
  expect(await screen.findByText(/does not have enough free space/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Restart and move' }))
  expect(relaunch).toHaveBeenCalledOnce()
})

it('shows both folders and, on demand, the files worth a look', async () => {
  await shown({
    state: 'moved',
    summary: {
      movedAt: '2027-01-02T10:00:00Z',
      employees: 9,
      chats: 40,
      files: 1,
      bytes: 2_000_000_000,
      oldFolders: ['C:\\Users\\mei\\.orca'],
      newFolders: ['C:\\Users\\mei\\.pelago'],
      leftOut: [],
      unopenedToolKeys: 0,
      remarks: {
        damagedDatabases: [],
        unknownTables: [],
        notCopied: [],
        linksNotMade: [],
        separatedFiles: [],
        namesOldFolder: ['bots/lin/report.py'],
        longPaths: [],
        notText: []
      }
    }
  })
  expect(await screen.findByText('C:\\Users\\mei\\.pelago')).toBeTruthy()
  expect(screen.queryByText('bots/lin/report.py')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Report' }))
  expect(screen.getByText('bots/lin/report.py')).toBeTruthy()
})

it('stays away where there is no move', async () => {
  const { container } = await shown({ state: 'not-used' })
  expect(container.childElementCount).toBe(0)
})
