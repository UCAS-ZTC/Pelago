// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { resolvePelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'

const topBarSlotsMock = vi.hoisted(() => ({
  startEl: null as HTMLDivElement | null,
  endEl: null as HTMLDivElement | null
}))

vi.mock('@/pelago-shell/pelago-topbar-context', () => ({
  usePelagoTopBarSlots: () => ({
    startEl: topBarSlotsMock.startEl,
    endEl: topBarSlotsMock.endEl,
    headerInnerWidth: 840,
    availableWidth: 840,
    hasInlineSubNav: false
  })
}))

import { PelagoOrgPyramidStage } from './PelagoOrgPyramidStage'
import { PelagoOrgTopBarControls } from './PelagoOrgTopBarControls'

afterEach(() => {
  cleanup()
})

function makeBot(id: string, name: string): Bot {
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
    createdAt: 1,
    updatedAt: 1
  }
}

describe('[R1-50] Org Chart clickable empty Chief slot & responsive top-bar labels', () => {
  const terms = resolvePelagoOrgTerminology(undefined, 'en')

  function baseStageProps() {
    return {
      hostId: LOCAL_EXECUTION_HOST_ID,
      target: { kind: 'local' as const },
      onChanged: vi.fn(async () => undefined),
      zoom: 1,
      autoFit: false,
      fitSeq: 0,
      onZoomChange: vi.fn(),
      onAutoFitZoom: vi.fn(),
      terms,
      chiefBot: null,
      deptRoots: [],
      directUnderChiefTree: [],
      botById: new Map<string, Bot>(),
      selectedBotId: null,
      selectedDeptId: null,
      focusBotId: null,
      highlightedBotIds: new Set<string>(),
      highlightedDeptIds: new Set<string>(),
      collapsedDeptIds: new Set<string>(),
      taskStatsByBotId: new Map(),
      onSelectBot: vi.fn(),
      onSelectDept: vi.fn(),
      onHoverBot: vi.fn(),
      onToggleCollapse: vi.fn(),
      onOpenChannel: vi.fn(),
      onAddSubDept: vi.fn(),
      onAddEmployee: vi.fn(),
      onAppointChief: vi.fn(),
      onHireChief: vi.fn(),
      onDropBotToChief: vi.fn(),
      onDropBotToDept: vi.fn(),
      onDropDeptToDept: vi.fn()
    }
  }

  it('fires onHireChief when clicking the empty Chief slot with zero employees', () => {
    const props = baseStageProps()
    render(<PelagoOrgPyramidStage {...props} />)
    const slot = document.querySelector('[data-pelago-org-empty-chief-slot]') as HTMLButtonElement
    expect(slot).not.toBeNull()
    fireEvent.click(slot)
    expect(props.onHireChief).toHaveBeenCalledTimes(1)
  })

  it('opens an employee picker popover when clicking the empty Chief slot with existing bots', () => {
    const alice = makeBot('bot-alice', 'Alice')
    const bob = makeBot('bot-bob', 'Bob')
    const props = {
      ...baseStageProps(),
      botById: new Map([
        [alice.id, alice],
        [bob.id, bob]
      ])
    }
    render(<PelagoOrgPyramidStage {...props} />)
    const slot = document.querySelector('[data-pelago-org-empty-chief-slot]') as HTMLButtonElement
    fireEvent.click(slot)

    const aliceOption = screen.getByRole('button', { name: 'Alice' })
    fireEvent.click(aliceOption)
    expect(props.onAppointChief).toHaveBeenCalledWith('bot-alice')
  })

  it('keeps the Terminology and Channel replies labels visible at 840px top-bar width', () => {
    const startEl = document.createElement('div')
    const endEl = document.createElement('div')
    document.body.append(startEl, endEl)
    topBarSlotsMock.startEl = startEl
    topBarSlotsMock.endEl = endEl

    render(
      <PelagoOrgTopBarControls
        enabled
        topBarInnerWidth={840}
        viewMode="pyramid"
        policyBadgeText="Supervised"
        timeoutMinutes={15}
        target={{ kind: 'local' }}
        chiefGroupTriage
        terms={terms}
        loading={false}
        onViewModeChange={vi.fn()}
        onOpenTerms={vi.fn()}
        onSettingSaved={vi.fn(async () => {})}
        onCreateDept={vi.fn()}
        onRefresh={vi.fn()}
      />
    )

    expect(endEl.textContent).toContain('Terminology')
    expect(endEl.textContent).toContain('Channel replies')
    expect(endEl.textContent).not.toContain('Approval')
    // Only a browser, which has no page "Advanced", keeps the backup here.
    expect(endEl.querySelector('[aria-label="Company Snapshot"]')).toBeNull()
    expect(endEl.textContent).toContain('New Department')
    topBarSlotsMock.startEl = null
    topBarSlotsMock.endEl = null
    startEl.remove()
    endEl.remove()
  })
})
