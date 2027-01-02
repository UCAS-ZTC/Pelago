// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PelagoDataMoveStatus } from '../../../../../shared/ztc-bots/pelago-data-move-contract'
import { PelagoDataFolderCard } from './PelagoDataFolderCard'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: rpc }))
afterEach(() => {
  cleanup()
  rpc.mockReset()
})

const MOVED: Extract<PelagoDataMoveStatus, { state: 'moved' }> = {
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
    cutTranscripts: 0,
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
  },
  old: { state: 'kept', changes: [], moreChanges: 0, canDelete: false },
  canPrepareEarlier: true
}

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
  await shown(MOVED)
  expect(await screen.findByText('C:\\Users\\mei\\.pelago')).toBeTruthy()
  expect(screen.queryByText('bots/lin/report.py')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Report' }))
  expect(screen.getByText('bots/lin/report.py')).toBeTruthy()
})

it('stays away where there is no move', async () => {
  const { container } = await shown({ state: 'not-used' })
  expect(container.childElementCount).toBe(0)
})

it('takes a changed file over and says where the second version lies', async () => {
  const path = 'C:\\Users\\mei\\.orca\\bots\\lin\\MEMORY.md'
  await shown({
    ...MOVED,
    old: {
      state: 'kept',
      changes: [
        { path, kind: 'changed', canTake: true },
        { path: 'C:\\gone.txt', kind: 'gone', canTake: false }
      ],
      moreChanges: 3,
      canDelete: false
    }
  })
  expect(await screen.findByText('5 files changed in the backup after the move.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Take over' }))
  expect(rpc).toHaveBeenCalledWith(expect.anything(), 'pelago.dataMove.takeOver', { path })
})

it('deletes the backup only after a question, and for good only after a second one', async () => {
  await shown({ ...MOVED, old: { ...MOVED.old, canDelete: true } as typeof MOVED.old })
  fireEvent.click(await screen.findByRole('button', { name: 'Delete backup' }))
  expect(rpc).not.toHaveBeenCalledWith(
    expect.anything(),
    'pelago.dataMove.deleteOld',
    expect.anything()
  )
  rpc.mockResolvedValueOnce({ result: 'too-big' })
  fireEvent.click(screen.getByRole('button', { name: 'Delete backup' }))
  expect(rpc).toHaveBeenCalledWith(expect.anything(), 'pelago.dataMove.deleteOld', {
    forGood: false
  })
  expect(await screen.findByText(/Delete them for good/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(rpc).not.toHaveBeenCalledWith(expect.anything(), 'pelago.dataMove.deleteOld', {
    forGood: true
  })
})

it('prepares for the earlier version after a question, then restarts', async () => {
  const relaunch = vi.fn()
  Object.assign(window, { api: { app: { relaunch } } })
  await shown(MOVED)
  fireEvent.click(await screen.findByRole('button', { name: 'Prepare for the earlier version' }))
  expect(rpc).not.toHaveBeenCalledWith(expect.anything(), 'pelago.dataMove.prepareEarlier', {})
  fireEvent.click(screen.getByRole('button', { name: 'Restart' }))
  await vi.waitFor(() => expect(relaunch).toHaveBeenCalledOnce())
  expect(rpc).toHaveBeenCalledWith(expect.anything(), 'pelago.dataMove.prepareEarlier', {})
})
