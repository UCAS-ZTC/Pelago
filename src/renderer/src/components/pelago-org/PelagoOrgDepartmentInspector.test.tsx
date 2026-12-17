// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { resolvePelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'

const mocks = vi.hoisted(() => ({
  upsertPelagoDepartment: vi.fn(async (..._args: unknown[]) => ({})),
  deletePelagoDepartment: vi.fn(async (..._args: unknown[]) => ({})),
  syncPelagoDepartmentChannelRpc: vi.fn(async (..._args: unknown[]) => ({
    channelSync: { groupId: null }
  })),
  toastSuccess: vi.fn(),
  toastError: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args)
  }
}))
vi.mock('./pelago-org-client', () => ({
  upsertPelagoDepartment: (...args: unknown[]) => mocks.upsertPelagoDepartment(...args),
  deletePelagoDepartment: (...args: unknown[]) => mocks.deletePelagoDepartment(...args),
  syncPelagoDepartmentChannelRpc: (...args: unknown[]) =>
    mocks.syncPelagoDepartmentChannelRpc(...args)
}))
vi.mock('./PelagoDepartmentChannelLinkField', () => ({
  PelagoDepartmentChannelLinkField: () => <div data-testid="channel-link" />
}))
vi.mock('./PelagoDepartmentCharterField', () => ({
  PelagoDepartmentCharterField: () => <div data-testid="charter-field" />
}))
vi.mock('./PelagoDepartmentMemoryTab', () => ({
  PelagoDepartmentMemoryTab: () => <div data-testid="memory-tab" />
}))
vi.mock('./PelagoModelPolicyOverrideSection', () => ({
  PelagoModelPolicyOverrideSection: () => <div data-testid="model-policy" />
}))
vi.mock('@/components/bots/BotAvatar', () => ({
  BotAvatar: () => <span />
}))

import { PelagoOrgDepartmentInspector } from './PelagoOrgDepartmentInspector'

function makeBot(id: string, name: string, departmentId: string | null): Bot {
  return {
    id,
    name,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `sess-${id}`,
    org: { role: 'member', managerBotId: null, departmentId },
    createdAt: 1,
    updatedAt: 1
  }
}

const DEPT: PelagoDepartmentRecord = {
  deptId: 'dept-eng',
  name: 'Engineering',
  kind: 'department',
  kindLabel: null,
  parentDeptId: null,
  headBotId: null,
  linkedGroupId: null,
  autoSyncChannel: false,
  charter: 'Build things reliably.',
  accentToken: 'primary',
  sortOrder: 0,
  modelPolicy: null,
  createdAt: 1,
  updatedAt: 1
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
})

describe('PelagoOrgDepartmentInspector live member sync (P3-57)', () => {
  it('syncs externally added department members into Save payload instead of kicking them out with stale state', async () => {
    const bot1 = makeBot('bot-1', 'Alice', 'dept-eng')
    const bot2 = makeBot('bot-2', 'Bob', 'dept-eng')
    const bot3 = makeBot('bot-3', 'Cara', null)
    const terms = resolvePelagoOrgTerminology(undefined, 'en')
    const onChanged = vi.fn(async () => {})

    const { rerender } = render(
      <PelagoOrgDepartmentInspector
        department={DEPT}
        bots={[bot1, bot3]}
        departments={[DEPT]}
        terms={terms}
        target={{ kind: 'local' }}
        onOpenChannel={vi.fn()}
        onAddSubDept={vi.fn()}
        onChanged={onChanged}
        onClose={vi.fn()}
      />
    )

    // User manually toggles Cara (bot-3) into the department while inspector is open.
    fireEvent.click(screen.getByRole('button', { name: /Cara/i }))

    // Meanwhile, "+ Add Employee" adds Bob (bot-2) externally into dept-eng.
    rerender(
      <PelagoOrgDepartmentInspector
        department={DEPT}
        bots={[bot1, bot2, bot3]}
        departments={[DEPT]}
        terms={terms}
        target={{ kind: 'local' }}
        onOpenChannel={vi.fn()}
        onAddSubDept={vi.fn()}
        onChanged={onChanged}
        onClose={vi.fn()}
      />
    )

    // Click Save -> must preserve Alice, externally added Bob, AND manually selected Cara!
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))

    await waitFor(() => {
      expect(mocks.upsertPelagoDepartment).toHaveBeenCalledTimes(1)
    })
    const [payload] = mocks.upsertPelagoDepartment.mock.calls[0] as unknown as [
      { memberBotIds: string[] },
      unknown
    ]
    expect(payload.memberBotIds).toEqual(['bot-1', 'bot-2', 'bot-3'])
  })
})
