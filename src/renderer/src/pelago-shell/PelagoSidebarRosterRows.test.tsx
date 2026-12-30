// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { resolvePelagoOrgTerminology } from '../../../shared/ztc-bots/pelago-org-terminology'
import {
  buildPelagoSidebarRoleSubtitle,
  groupPelagoRosterBots,
  PelagoSidebarBotRow,
  PelagoSidebarRosterGroupHeader
} from './PelagoSidebarRosterRows'

afterEach(() => {
  cleanup()
})

function makeBot(id: string, name: string, org?: Bot['org']): Bot {
  return {
    id,
    name,
    hostId: 'local',
    agent: 'pelago-direct',
    ...(org ? { org } : {})
  } as unknown as Bot
}

describe('PelagoSidebarRosterRows empty departments', () => {
  it('includes departments with 0 bots from deptNameById alongside existing bots and even when bots is empty', () => {
    const deptNameById = new Map<string, string>([
      ['dept-eng', 'Engineering'],
      ['dept-qa', 'Quality Assurance']
    ])
    const chief = makeBot('b-chief', 'Chief', { role: 'chief' })
    const dev = makeBot('b-dev', 'Dev', { role: 'member', departmentId: 'dept-eng' })

    const groupsWithBots = groupPelagoRosterBots(
      [chief, dev],
      { leadership: 'Leadership', unassigned: 'Unassigned' },
      deptNameById
    )
    expect(groupsWithBots.map((g) => ({ id: g.id, label: g.label, count: g.bots.length }))).toEqual(
      [
        { id: 'leadership', label: 'Leadership', count: 1 },
        { id: 'dept:id:dept-eng', label: 'Engineering', count: 1 },
        { id: 'dept:id:dept-qa', label: 'Quality Assurance', count: 0 }
      ]
    )

    const groupsZeroBots = groupPelagoRosterBots(
      [],
      { leadership: 'Leadership', unassigned: 'Unassigned' },
      deptNameById
    )
    expect(groupsZeroBots.map((g) => ({ id: g.id, count: g.bots.length }))).toEqual([
      { id: 'dept:id:dept-eng', count: 0 },
      { id: 'dept:id:dept-qa', count: 0 }
    ])
  })

  it('renders an inline Create employee action for empty departments targeting that deptId', () => {
    const onAddEmployee = vi.fn()
    render(
      <PelagoSidebarRosterGroupHeader
        groupId="dept:id:dept-qa"
        label="Quality Assurance"
        isEmpty
        onAddEmployee={onAddEmployee}
      />
    )
    const emptyBtn = screen.getByRole('button', { name: /Create employee in Quality Assurance/i })
    expect(emptyBtn.getAttribute('data-pelago-empty-dept-add')).toBe('dept-qa')
    fireEvent.click(emptyBtn)
    expect(onAddEmployee).toHaveBeenCalledWith('dept-qa', 'Quality Assurance')
  })

  it('marks a chat with news also when something waits for the owner there', () => {
    const row = (isActive: boolean) => (
      <PelagoSidebarBotRow
        bot={makeBot('b-chief', 'Chief', { role: 'chief' })}
        terms={resolvePelagoOrgTerminology(undefined)}
        isActive={isActive}
        needsYouCount={2}
        isUnread
        onOpen={vi.fn()}
      />
    )
    const { rerender } = render(row(false))
    expect(screen.getByRole('button', { name: /Chief.*new message.*2.*needs attention/ })).toBeTruthy()
    rerender(row(true))
    expect(screen.queryByRole('button', { name: /new message/ })).toBeNull()
  })

  it('keeps the compact header + action for non-empty departments', () => {
    const onAddEmployee = vi.fn()
    render(
      <PelagoSidebarRosterGroupHeader
        groupId="dept:id:dept-eng"
        label="Engineering"
        isEmpty={false}
        onAddEmployee={onAddEmployee}
      />
    )
    const addBtn = screen.getByRole('button', { name: /Create employee in Engineering/i })
    expect(addBtn.getAttribute('data-pelago-empty-dept-add')).toBeNull()
    fireEvent.click(addBtn)
    expect(onAddEmployee).toHaveBeenCalledWith('dept-eng', 'Engineering')
  })

  it('never substitutes memberLabel when Chief name matches chiefLabel (P1 B-03)', () => {
    const zhTerms = resolvePelagoOrgTerminology({ preset: 'advisory' }, 'zh-CN')
    const chiefSameName = makeBot('b-chief', zhTerms.chiefLabel, {
      role: 'chief',
      title: zhTerms.chiefLabel
    })
    const chiefCustomName = makeBot('b-jarvis', 'Jarvis', { role: 'chief' })

    expect(buildPelagoSidebarRoleSubtitle(chiefSameName, zhTerms)).not.toContain(
      zhTerms.memberLabel
    )
    expect(buildPelagoSidebarRoleSubtitle(chiefSameName, zhTerms)).toBe('')
    expect(buildPelagoSidebarRoleSubtitle(chiefCustomName, zhTerms)).toBe(zhTerms.chiefLabel)
  })

  it('shows the job, and the program only when it is not Pelago itself', () => {
    const zhTerms = resolvePelagoOrgTerminology(undefined, 'zh-CN')
    const writer = makeBot('b-writer', '小李', { role: 'member', title: '运营专员' })
    expect(buildPelagoSidebarRoleSubtitle(writer, zhTerms)).toBe('运营专员')
    expect(buildPelagoSidebarRoleSubtitle({ ...writer, agent: 'codex' }, zhTerms)).toBe(
      '运营专员 · Codex'
    )
    expect(buildPelagoSidebarRoleSubtitle(makeBot('b-new', '小王'), zhTerms)).toBe(zhTerms.memberLabel)
  })

  it('orders parent departments immediately before indented child sub-departments regardless of alphabet (P1 B-07)', () => {
    const departments: PelagoDepartmentRecord[] = [
      {
        deptId: 'dept-child',
        name: '前沿架构组',
        kind: 'squad',
        kindLabel: null,
        parentDeptId: 'dept-parent',
        headBotId: null,
        linkedGroupId: null,
        autoSyncChannel: true,
        charter: null,
        accentToken: 'chart-1',
        sortOrder: 0,
        modelPolicy: null,
        createdAt: 1,
        updatedAt: 1
      },
      {
        deptId: 'dept-parent',
        name: '研发部',
        kind: 'department',
        kindLabel: null,
        parentDeptId: null,
        headBotId: null,
        linkedGroupId: null,
        autoSyncChannel: true,
        charter: null,
        accentToken: 'primary',
        sortOrder: 1,
        modelPolicy: null,
        createdAt: 1,
        updatedAt: 1
      }
    ]
    const groups = groupPelagoRosterBots(
      [
        makeBot('b-1', 'Alice', { role: 'member', departmentId: 'dept-parent' }),
        makeBot('b-2', 'Bob', { role: 'member', departmentId: 'dept-child' })
      ],
      { leadership: 'Leadership', unassigned: 'Unassigned' },
      new Map([
        ['dept-child', '前沿架构组'],
        ['dept-parent', '研发部']
      ]),
      departments
    )
    expect(groups.map((g) => ({ id: g.id, label: g.label, depth: g.depth }))).toEqual([
      { id: 'dept:id:dept-parent', label: '研发部', depth: 0 },
      { id: 'dept:id:dept-child', label: '前沿架构组', depth: 1 }
    ])
  })

  it('renders a manage menu trigger on sidebar employee rows (P1 B-02)', () => {
    const terms = resolvePelagoOrgTerminology({ preset: 'pragmatic' }, 'en')
    const bot = makeBot('b-dev', 'Dev Bot', { role: 'member' })
    const onInspect = vi.fn()
    render(
      <PelagoSidebarBotRow
        bot={bot}
        terms={terms}
        isActive={false}
        needsYouCount={0}
        isUnread={false}
        onOpen={vi.fn()}
        onInspect={onInspect}
        onTogglePause={vi.fn()}
        onDelete={vi.fn()}
      />
    )
    const menuTrigger = screen.getByRole('button', { name: /Manage Dev Bot/i })
    expect(menuTrigger.getAttribute('data-pelago-employee-menu')).toBe('b-dev')
  })
})
