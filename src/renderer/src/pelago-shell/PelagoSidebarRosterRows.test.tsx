// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { groupPelagoRosterBots, PelagoSidebarRosterGroupHeader } from './PelagoSidebarRosterRows'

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
})
