// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() }
}))
vi.mock('@/components/app-rail/app-rail-navigation', () => ({
  navigateFromRail: (fn: () => void) => fn()
}))
vi.mock('@/components/bots/BotAvatar', () => ({
  BotAvatar: () => null
}))
vi.mock('@/components/bots/lazy-bot-dialogs', () => ({
  LazyBotGroupMembersDialog: () => null
}))
vi.mock('@/lib/bot-catalog', () => ({
  openBotHomeTab: vi.fn(async () => true)
}))
vi.mock('@/lib/bot-host-views', () => ({
  useBotHostOffline: () => false
}))
vi.mock('@/store/index', () => ({
  useAppStore: { getState: () => ({ activeView: 'main', closeSettingsPage: vi.fn() }) }
}))
vi.mock('./PelagoDepartmentSecondaryTabs', () => ({
  PelagoDepartmentMemoryTab: () => null,
  PelagoDepartmentWorkspaceTab: () => null
}))

import { PelagoDepartmentContextDrawer } from './PelagoDepartmentContextDrawer'

afterEach(() => {
  cleanup()
})

function makeBot(id: string, name: string, org: Bot['org']): Bot {
  return {
    id,
    name,
    hostId: 'local',
    agent: 'pelago-direct',
    paused: false,
    org
  } as unknown as Bot
}

function makeDept(overrides: Partial<PelagoDepartmentRecord> = {}): PelagoDepartmentRecord {
  return {
    deptId: 'dept-eng',
    name: '产研中心',
    kind: 'division',
    kindLabel: null,
    parentDeptId: null,
    headBotId: 'lead-1',
    linkedGroupId: 'grp-eng',
    autoSyncChannel: true,
    charter: 'Build products',
    accentToken: 'primary',
    sortOrder: 0,
    modelPolicy: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function makeGroup(memberIds: string[]): BotGroup {
  return {
    id: 'grp-eng',
    name: '产研中心',
    hostId: 'local',
    revision: 1,
    folderWorkspaceId: 'fw-grp-eng',
    members: memberIds.map((botId) => ({ botId, sessionId: `s-${botId}` })),
    replyMode: { kind: 'bot', botId: 'lead-1' },
    createdAt: 1
  } as unknown as BotGroup
}

describe('PelagoDepartmentContextDrawer invited collaborator badge (V22-05)', () => {
  it('renders an Invited badge only for manually invited collaborators outside the department subtree', () => {
    const division = makeDept()
    const feSquad = makeDept({
      deptId: 'dept-fe',
      name: '前端组',
      kind: 'squad',
      parentDeptId: 'dept-eng',
      headBotId: 'bot-fe',
      linkedGroupId: null
    })
    const alice = makeBot('lead-1', 'Alice', { role: 'lead', departmentId: 'dept-eng' })
    const bob = makeBot('bot-fe', 'Bob', { role: 'member', departmentId: 'dept-fe' })
    const chief = makeBot('chief-1', 'Chief', { role: 'chief', departmentId: null })
    const peer = makeBot('peer-1', 'Ops Peer', { role: 'lead', departmentId: 'dept-ops' })
    const group = makeGroup(['lead-1', 'bot-fe', 'chief-1', 'peer-1'])

    render(
      <PelagoDepartmentContextDrawer
        group={group}
        roomGroup={group}
        sameHostBots={[alice, bob, chief, peer]}
        departments={[division, feSquad]}
        groupMetaList={[]}
        hostLabel="Local"
        worktreeId={null}
        onClose={vi.fn()}
      />
    )

    const aliceBtn = screen.getByRole('button', { name: /Alice/i })
    const bobBtn = screen.getByRole('button', { name: /Bob/i })
    const chiefBtn = screen.getByRole('button', { name: /Chief/i })
    const peerBtn = screen.getByRole('button', { name: /Ops Peer/i })

    expect(within(aliceBtn).queryByText('Invited')).toBeNull()
    expect(within(bobBtn).queryByText('Invited')).toBeNull()
    expect(within(chiefBtn).getByText('Invited')).toBeTruthy()
    expect(within(peerBtn).getByText('Invited')).toBeTruthy()
  })

  it('does not show Invited badges when autoSyncChannel is disabled', () => {
    const manualDept = makeDept({ autoSyncChannel: false })
    const alice = makeBot('lead-1', 'Alice', { role: 'lead', departmentId: 'dept-eng' })
    const chief = makeBot('chief-1', 'Chief', { role: 'chief', departmentId: null })
    const group = makeGroup(['lead-1', 'chief-1'])

    render(
      <PelagoDepartmentContextDrawer
        group={group}
        roomGroup={group}
        sameHostBots={[alice, chief]}
        departments={[manualDept]}
        groupMetaList={[]}
        hostLabel="Local"
        worktreeId={null}
        onClose={vi.fn()}
      />
    )

    expect(screen.queryByText('Invited')).toBeNull()
  })
})
