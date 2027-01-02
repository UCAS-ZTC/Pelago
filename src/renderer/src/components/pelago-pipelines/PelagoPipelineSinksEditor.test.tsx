// @vitest-environment happy-dom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoPipelineStepSink } from '../../../../shared/ztc-bots/pelago-pipeline-contract'

const mocks = vi.hoisted(() => ({
  orgDepartments: [] as PelagoDepartmentRecord[]
}))

vi.mock('@/components/pelago-org/pelago-org-client', () => ({
  usePelagoOrgState: ({ enabled }: { enabled?: boolean }) => ({
    state: enabled ? { departments: mocks.orgDepartments } : null,
    loading: false,
    error: null,
    refresh: vi.fn(async () => {})
  })
}))

import { PelagoPipelineSinksEditor } from './PelagoPipelineSinksEditor'
import { createDefaultPipelineSink } from './pelago-pipeline-sink-helpers'

function makeDepartment(deptId: string, name: string): PelagoDepartmentRecord {
  return {
    deptId,
    name,
    kind: 'department',
    kindLabel: null,
    parentDeptId: null,
    headBotId: null,
    linkedGroupId: null,
    autoSyncChannel: false,
    charter: null,
    accentToken: 'muted',
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1
  }
}

function makeBot(id: string, name: string): Bot {
  return {
    id,
    name,
    agent: 'pelago-direct',
    hostId: LOCAL_EXECUTION_HOST_ID,
    folderWorkspaceId: `fw-${id}`,
    createdAt: 1
  } as Bot
}

function Harness({
  initial,
  bots,
  departments,
  onLatest
}: {
  initial: PelagoPipelineStepSink[]
  bots?: readonly Bot[]
  departments?: readonly PelagoDepartmentRecord[]
  onLatest: (next: PelagoPipelineStepSink[]) => void
}) {
  const [sinks, setSinks] = useState<PelagoPipelineStepSink[]>(initial)
  return (
    <PelagoPipelineSinksEditor
      sinks={sinks}
      bots={bots}
      departments={departments}
      onChange={(next) => {
        setSinks(next)
        onLatest(next)
      }}
    />
  )
}

afterEach(() => {
  cleanup()
  mocks.orgDepartments = []
})

describe('PelagoPipelineSinksEditor append_memory scope selectors', () => {
  it('names a new result after its workflow, asks nothing extra and never shares a card by accident', () => {
    const one = createDefaultPipelineSink('upsert_card')
    const two = createDefaultPipelineSink('upsert_card')
    expect(one).toMatchObject({ kind: 'upsert_card', titleTemplate: '{{pipeline.name}}' })
    expect(one.kind === 'upsert_card' && two.kind === 'upsert_card' && one.cardId !== two.cardId).toBe(true)
    for (const kind of ['upsert_card', 'append_memory', 'notify_im', 'write_file'] as const) {
      // An input here would make the owner fill in a topic that nothing else uses.
      expect(JSON.stringify(createDefaultPipelineSink(kind))).not.toMatch(/input\.|SOP|sop/)
    }
  })

  it('renders live Department selector, shows inline validation when empty, and binds departmentId cleanly', async () => {
    const departments = [
      makeDepartment('dept-eng', 'Engineering'),
      makeDepartment('dept-ops', 'Operations')
    ]
    let latest: PelagoPipelineStepSink[] = [
      { kind: 'append_memory', scope: 'department', factTemplate: '{{prev.summary}}' }
    ]

    render(
      <Harness
        initial={latest}
        departments={departments}
        bots={[]}
        onLatest={(next) => {
          latest = next
        }}
      />
    )

    // Inline validation appears when departmentId is missing
    const validationAlert = screen.getByRole('alert')
    expect(validationAlert.textContent).toContain('Select a target department')

    // Selecting a department binds departmentId and clears inline validation
    const deptTrigger = screen.getByRole('combobox', { name: 'Department' })
    expect(deptTrigger.getAttribute('aria-invalid')).toBe('true')
    fireEvent.click(deptTrigger)
    fireEvent.click(await screen.findByText('Engineering'))

    expect(latest[0]).toMatchObject({
      kind: 'append_memory',
      scope: 'department',
      departmentId: 'dept-eng'
    })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(deptTrigger.getAttribute('aria-invalid')).toBe('false')
  })

  it('renders Bot selector, shows inline validation when empty, and binds botId cleanly', async () => {
    const bots = [makeBot('bot-alpha', 'Alpha Analyst'), makeBot('bot-beta', 'Beta Reviewer')]
    let latest: PelagoPipelineStepSink[] = [
      { kind: 'append_memory', scope: 'bot', factTemplate: '{{prev.summary}}' }
    ]

    render(
      <Harness
        initial={latest}
        bots={bots}
        departments={[]}
        onLatest={(next) => {
          latest = next
        }}
      />
    )

    const validationAlert = screen.getByRole('alert')
    expect(validationAlert.textContent).toContain('Select a target bot')

    const botTrigger = screen.getByRole('combobox', { name: 'Employee' })
    expect(botTrigger.getAttribute('aria-invalid')).toBe('true')
    fireEvent.click(botTrigger)
    fireEvent.click(await screen.findByText('Beta Reviewer'))

    expect(latest[0]).toMatchObject({
      kind: 'append_memory',
      scope: 'bot',
      botId: 'bot-beta'
    })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(botTrigger.getAttribute('aria-invalid')).toBe('false')
  })

  it('loads org departments via usePelagoOrgState when departments prop is omitted and clears stale target IDs on scope switch', async () => {
    mocks.orgDepartments = [makeDepartment('dept-research', 'Research Lab')]
    let latest: PelagoPipelineStepSink[] = [
      { kind: 'append_memory', scope: 'department', factTemplate: '{{prev.summary}}' }
    ]

    render(
      <Harness
        initial={latest}
        bots={[makeBot('bot-1', 'Lead')]}
        onLatest={(next) => {
          latest = next
        }}
      />
    )

    fireEvent.click(screen.getByRole('combobox', { name: 'Department' }))
    fireEvent.click(await screen.findByText('Research Lab'))
    expect(latest[0]).toMatchObject({ scope: 'department', departmentId: 'dept-research' })

    // Switching scope to shared drops stale departmentId
    fireEvent.click(screen.getByRole('combobox', { name: 'Who may remember it' }))
    fireEvent.click(await screen.findByText('Everyone (shared memory)'))
    expect(latest[0]).toEqual({
      kind: 'append_memory',
      scope: 'shared',
      factTemplate: '{{prev.summary}}'
    })
  })
})
