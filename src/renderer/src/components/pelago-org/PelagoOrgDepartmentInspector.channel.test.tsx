// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { resolvePelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'

const mocks = vi.hoisted(() => ({
  upsertPelagoDepartment: vi.fn(),
  deletePelagoDepartment: vi.fn(),
  syncPelagoDepartmentChannelRpc: vi.fn(),
  groups: [] as BotGroup[]
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() }
}))
vi.mock('@/lib/bot-group-list', () => ({
  useBotGroups: () => mocks.groups
}))
vi.mock('./pelago-org-client', () => ({
  upsertPelagoDepartment: (...args: unknown[]) => mocks.upsertPelagoDepartment(...args),
  deletePelagoDepartment: (...args: unknown[]) => mocks.deletePelagoDepartment(...args),
  syncPelagoDepartmentChannelRpc: (...args: unknown[]) =>
    mocks.syncPelagoDepartmentChannelRpc(...args)
}))
vi.mock('./PelagoDepartmentCharterField', () => ({
  PelagoDepartmentCharterField: () => <div data-testid="charter-field" />
}))
vi.mock('./PelagoDepartmentMemoryTab', () => ({
  PelagoDepartmentMemoryTab: () => <div data-testid="memory-tab" />
}))
vi.mock('./PelagoModelPolicyOverrideSection', () => ({
  PelagoModelPolicyOverrideSection: () => <div data-testid="policy-section" />
}))

import { PelagoOrgDepartmentInspector } from './PelagoOrgDepartmentInspector'

function makeDept(overrides: Partial<PelagoDepartmentRecord> = {}): PelagoDepartmentRecord {
  return {
    deptId: 'dept-eng',
    name: 'Engineering',
    kind: 'department',
    kindLabel: null,
    parentDeptId: null,
    headBotId: null,
    linkedGroupId: 'grp-1',
    autoSyncChannel: true,
    charter: 'Ship fast',
    accentToken: 'primary',
    sortOrder: 0,
    modelPolicy: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.upsertPelagoDepartment.mockResolvedValue({ department: makeDept({ linkedGroupId: null }) })
  mocks.groups = [
    { id: 'grp-1', name: 'Eng Channel', hostId: 'local', members: [] } as unknown as BotGroup,
    { id: 'grp-2', name: 'Platform Channel', hostId: 'local', members: [] } as unknown as BotGroup,
    { id: 'grp-other', name: 'Sales Channel', hostId: 'local', members: [] } as unknown as BotGroup,
    {
      id: 'grp-remote',
      name: 'Remote Group',
      hostId: 'ssh:box',
      members: []
    } as unknown as BotGroup
  ]
})

afterEach(() => {
  cleanup()
})

describe('PelagoOrgDepartmentInspector channel unlink/relink', () => {
  it('unlinks a linked channel, disables autoSyncChannel, and sends linkedGroupId: null on Save', async () => {
    const dept = makeDept({ linkedGroupId: 'grp-1', autoSyncChannel: true })
    const otherDept = makeDept({
      deptId: 'dept-sales',
      name: 'Sales',
      linkedGroupId: 'grp-other'
    })
    const onChanged = vi.fn(async () => {})

    render(
      <PelagoOrgDepartmentInspector
        department={dept}
        bots={[]}
        departments={[dept, otherDept]}
        terms={resolvePelagoOrgTerminology({ preset: 'pragmatic' }, 'en')}
        target={{ kind: 'local' }}
        onOpenChannel={vi.fn()}
        onAddSubDept={vi.fn()}
        onChanged={onChanged}
        onClose={vi.fn()}
      />
    )

    const unlinkBtn = screen.getByRole('button', { name: /Unlink/i })
    fireEvent.click(unlinkBtn)
    expect(screen.getByText(/Channel will be unlinked on Save/i)).toBeTruthy()

    const saveBtn = screen.getByRole('button', { name: /Save/i })
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(mocks.upsertPelagoDepartment).toHaveBeenCalledWith(
        expect.objectContaining({
          deptId: 'dept-eng',
          linkedGroupId: null,
          autoSyncChannel: false
        }),
        { kind: 'local' }
      )
    })
  })

  it('does not unlink a newly synced channel when saving after Sync Channel (BUG-H1)', async () => {
    const initialDept = makeDept({ linkedGroupId: null, autoSyncChannel: true })
    const syncedDept = makeDept({ linkedGroupId: 'grp-2', autoSyncChannel: true })
    mocks.syncPelagoDepartmentChannelRpc.mockResolvedValue({
      channelSync: { status: 'created', groupId: 'grp-2', memberCount: 2 }
    })
    mocks.upsertPelagoDepartment.mockResolvedValue({
      department: { ...syncedDept, name: 'Engineering Core' }
    })

    let rerenderFn: ((ui: React.JSX.Element) => void) | undefined
    const makeUi = (dept: PelagoDepartmentRecord) => (
      <PelagoOrgDepartmentInspector
        department={dept}
        bots={[]}
        departments={[dept]}
        terms={resolvePelagoOrgTerminology({ preset: 'pragmatic' }, 'en')}
        target={{ kind: 'local' }}
        onOpenChannel={vi.fn()}
        onAddSubDept={vi.fn()}
        onChanged={async () => {
          rerenderFn?.(makeUi(syncedDept))
        }}
        onClose={vi.fn()}
      />
    )
    const { rerender } = render(makeUi(initialDept))
    rerenderFn = rerender

    fireEvent.click(screen.getByRole('button', { name: /Activate Channel/i }))
    await waitFor(() => {
      expect(mocks.syncPelagoDepartmentChannelRpc).toHaveBeenCalledWith('dept-eng', {
        kind: 'local'
      })
    })

    fireEvent.change(screen.getByLabelText(/^Name$/i), { target: { value: 'Engineering Core' } })
    fireEvent.click(screen.getByRole('button', { name: /Save/i }))

    await waitFor(() => {
      expect(mocks.upsertPelagoDepartment).toHaveBeenCalledTimes(1)
    })
    const [upsertArg] = mocks.upsertPelagoDepartment.mock.calls[0]!
    expect(upsertArg).toMatchObject({ deptId: 'dept-eng', name: 'Engineering Core' })
    expect(upsertArg).not.toHaveProperty('linkedGroupId')
  })
})
