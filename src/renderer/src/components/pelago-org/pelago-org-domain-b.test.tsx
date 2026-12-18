// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { resolvePelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { buildOrgTreeNodes } from '../../../../shared/ztc-bots/pelago-org-tree'

const orgMocks = vi.hoisted(() => ({
  updateBot: vi.fn(),
  deleteBot: vi.fn(),
  assignPelagoBotOrg: vi.fn(),
  upsertPelagoDepartment: vi.fn()
}))

vi.mock('@/lib/bot-catalog', () => ({
  updateBot: (...args: unknown[]) => orgMocks.updateBot(...args),
  deleteBot: (...args: unknown[]) => orgMocks.deleteBot(...args),
  openBotChat: vi.fn(),
  openBotHomeTab: vi.fn(async () => true),
  readBotAvatarPng: vi.fn(async () => null),
  readHostBots: vi.fn(() => []),
  refreshBotHost: vi.fn(async () => undefined)
}))
vi.mock('@/lib/bot-group-list', () => ({
  useBotGroups: () => []
}))
vi.mock('@/lib/bot-host-views', () => ({
  useBotHostOffline: () => false
}))
vi.mock('@/components/bots/use-bot-agent-choices', () => ({
  useBotAgentMenu: () => ({ choices: [] })
}))
vi.mock('@/components/bots/bot-home-chat-confirm', () => ({
  useConfirmBotAgentSwitch: () => vi.fn(async () => true)
}))
vi.mock('@/components/bots/PelagoBotModelFabricPicker', () => ({
  PelagoBotModelFabricPicker: () => null
}))
vi.mock('./PelagoModelPolicyOverrideSection', () => ({
  PelagoModelPolicyOverrideSection: () => null
}))
vi.mock('./pelago-org-client', () => ({
  assignPelagoBotOrg: (...args: unknown[]) => orgMocks.assignPelagoBotOrg(...args),
  upsertPelagoDepartment: (...args: unknown[]) => orgMocks.upsertPelagoDepartment(...args)
}))
vi.mock('@/store', () => {
  const state = {
    folderWorkspaces: [],
    orcaProfileAuthStatus: null,
    settings: { generatedAvatarDescriptions: {} }
  }
  const useAppStore = Object.assign(
    (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state),
    { getState: () => state }
  )
  return { useAppStore }
})
vi.mock('@/store/index', () => {
  const state = {
    folderWorkspaces: [],
    orcaProfileAuthStatus: null,
    settings: { generatedAvatarDescriptions: {} }
  }
  const useAppStore = Object.assign(
    (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state),
    { getState: () => state }
  )
  return { useAppStore }
})
vi.mock('@/store/folder-workspaces/folder-workspace-record-index', () => ({
  selectFolderWorkspaceOnHost: () => null
}))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
}))

import { TooltipProvider } from '@/components/ui/tooltip'
import { DepartmentAccentSwatches } from './PelagoDepartmentFormControls'
import { PelagoDepartmentEditorDialog } from './PelagoDepartmentEditorDialog'
import { PelagoOrgBotInspector } from './PelagoOrgBotInspector'
import { PelagoOrgChartCanvas } from './PelagoOrgChartCanvas'
import { PyramidEmployeePill } from './PelagoOrgPyramidEmployeePill'
import { PelagoOrgTreeCard } from './PelagoOrgTreeCard'

function makeBot(id: string, name: string, org: Bot['org']): Bot {
  return {
    id,
    name,
    hostId: 'local',
    agent: 'pelago-direct',
    folder: `/tmp/${id}`,
    folderWorkspaceId: `fw-${id}`,
    avatar: null,
    avatarColor: null,
    avatarOutfit: null,
    paused: false,
    org
  } as unknown as Bot
}

function makeDept(overrides: Partial<PelagoDepartmentRecord> = {}): PelagoDepartmentRecord {
  return {
    deptId: 'dept-eng',
    name: 'Engineering',
    kind: 'department',
    kindLabel: null,
    parentDeptId: null,
    headBotId: 'lead-1',
    linkedGroupId: null,
    autoSyncChannel: true,
    charter: null,
    accentToken: 'primary',
    sortOrder: 0,
    modelPolicy: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

describe('Domain B Org Chart, List View, Accent Labels & Employee Inspector fixes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
  })

  it('never labels Chief of Staff as Leader on PyramidEmployeePill (P1 B-03)', () => {
    const terms = resolvePelagoOrgTerminology({ preset: 'corporate' }, 'zh-CN')
    const chief = makeBot('chief-1', terms.chiefLabel, { role: 'chief' })
    render(
      <PyramidEmployeePill
        bot={chief}
        terms={terms}
        isHead
        selected={false}
        highlighted={false}
        onClick={vi.fn()}
        onHover={vi.fn()}
      />
    )
    expect(screen.queryByText(terms.leadLabel)).toBeNull()
  })

  it('shows automatic department reporting instead of Direct to Owner in List View (P1 B-04)', () => {
    const chief = makeBot('chief-1', 'Chief', { role: 'chief' })
    const head = makeBot('lead-1', 'Alice', { role: 'lead', departmentId: 'dept-eng' })
    const member = makeBot('dev-1', 'Bob', { role: 'member', departmentId: 'dept-eng' })
    const depts = [makeDept({ deptId: 'dept-eng', headBotId: 'lead-1' })]
    const bots = [chief, head, member]
    const tree = buildOrgTreeNodes(bots, depts)

    render(
      <PelagoOrgTreeCard
        target={{ kind: 'local' }}
        bots={bots}
        tree={tree}
        departments={depts}
        orgTerminology={{ preset: 'pragmatic' }}
        policy="balanced"
        onChanged={vi.fn(async () => undefined)}
      />
    )
    const memberTrigger = screen.getByRole('combobox', { name: /Reporting manager for Bob/i })
    expect(memberTrigger.textContent).toContain('Auto (→ Alice)')
    const headTrigger = screen.getByRole('combobox', { name: /Reporting manager for Alice/i })
    expect(headTrigger.textContent).toContain('Auto (→ Chief)')
  })

  it('includes unassigned non-Chief employees in Unassigned Pool even when reporting directly to Chief (P1 B-05)', () => {
    const terms = resolvePelagoOrgTerminology({ preset: 'pragmatic' }, 'en')
    const chief = makeBot('chief-1', 'Chief', { role: 'chief' })
    const unassigned = makeBot('free-1', 'Free Agent', {
      role: 'member',
      departmentId: null,
      managerBotId: 'chief-1'
    })
    const bots = [chief, unassigned]
    const tree = buildOrgTreeNodes(bots, [])

    render(
      <PelagoOrgChartCanvas
        hostId="local"
        target={{ kind: 'local' }}
        bots={bots}
        tree={tree}
        departments={[]}
        delegations={[]}
        policy="balanced"
        terms={terms}
        viewMode="pyramid"
        zoom={1}
        autoFit={false}
        collapsedDeptIds={new Set()}
        onZoomChange={vi.fn()}
        onAutoFitChange={vi.fn()}
        onCollapsedDeptIdsChange={vi.fn()}
        onViewModeChange={vi.fn()}
        onChanged={vi.fn(async () => undefined)}
      />
    )
    expect(screen.getByText('Unassigned Pool (1)')).toBeTruthy()
  })

  it('maps department accent swatch labels to Pelago theme tokens (P2 B-09)', () => {
    render(<DepartmentAccentSwatches value="chart-1" onChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Teal' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Indigo' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Amber' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Emerald' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Rose' })).toBeTruthy()
  })

  it('supports inline rename, avatar edit trigger, and 2-step employee delete in PelagoOrgBotInspector (P1 B-02)', async () => {
    const terms = resolvePelagoOrgTerminology({ preset: 'pragmatic' }, 'en')
    const bot = makeBot('dev-1', 'Old Name', { role: 'member' })
    const onChanged = vi.fn(async () => undefined)
    const onClose = vi.fn()
    orgMocks.updateBot.mockResolvedValue({ ...bot, name: 'New Name' })
    orgMocks.deleteBot.mockResolvedValue(undefined)

    render(
      <TooltipProvider>
        <PelagoOrgBotInspector
          bot={bot}
          bots={[bot]}
          departments={[]}
          policy="balanced"
          terms={terms}
          target={{ kind: 'local' }}
          onDispatch={vi.fn()}
          onChanged={onChanged}
          onClose={onClose}
        />
      </TooltipProvider>
    )

    // Avatar picture editor button is accessible.
    expect(screen.getByRole('button', { name: /Edit bot picture/i })).toBeTruthy()

    // Inline name edit saves via updateBot.
    fireEvent.click(screen.getByRole('button', { name: /Rename Old Name/i }))
    const nameInput = screen.getByRole('textbox', { name: /Bot name/i })
    fireEvent.change(nameInput, { target: { value: 'New Name' } })
    fireEvent.keyDown(nameInput, { key: 'Enter' })
    fireEvent.blur(nameInput)
    await waitFor(() => {
      expect(orgMocks.updateBot).toHaveBeenCalledWith(bot, { name: 'New Name' })
    })

    // 2-step Delete Employee calls deleteBot and closes inspector.
    fireEvent.click(screen.getByRole('button', { name: /Delete Employee/i }))
    fireEvent.click(screen.getByRole('button', { name: /Confirm Delete/i }))
    await waitFor(() => {
      expect(orgMocks.deleteBot).toHaveBeenCalledWith(bot)
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  it('excludes Chief of Staff from Department Head options in Create Department dialog (P1 B-06)', () => {
    const terms = resolvePelagoOrgTerminology({ preset: 'pragmatic' }, 'en')
    const chief = makeBot('chief-1', 'Supreme Chief', { role: 'chief' })
    const lead = makeBot('lead-1', 'Alice Lead', { role: 'lead' })
    render(
      <PelagoDepartmentEditorDialog
        open
        hostId="local"
        target={{ kind: 'local' }}
        bots={[chief, lead]}
        departments={[]}
        terms={terms}
        onClose={vi.fn()}
        onSaved={vi.fn(async () => undefined)}
      />
    )
    const headTrigger = screen.getByRole('combobox', { name: /Team Lead \(Head\)/i })
    fireEvent.click(headTrigger)
    expect(screen.queryByRole('option', { name: 'Supreme Chief' })).toBeNull()
    expect(screen.getByRole('option', { name: 'Alice Lead' })).toBeTruthy()
  })
})
