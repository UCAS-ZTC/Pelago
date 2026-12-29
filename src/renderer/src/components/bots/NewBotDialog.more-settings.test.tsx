// @vitest-environment happy-dom

import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { BOT_TEMPLATES } from '../../../../shared/bots/bot-templates'
import { templateProposal } from '../../../../shared/bots/bot-proposal'
import type { BotShareReview } from '../../../../shared/bots/bot-share-received'
import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { NewBotDialog } from './NewBotDialog'
import type { NewBotShareSource } from './sharing/new-bot-from-share'

const mocks = vi.hoisted(() => ({
  createBot: vi.fn(),
  openBotHomeTab: vi.fn(),
  menuState: {
    model: {
      state: 'settled' as 'loading' | 'settled',
      rows: [] as { kind: 'chat'; agent: string }[],
      detection: { detectedIds: ['pelago-direct'] as string[] | null }
    },
    choices: ['pelago-direct'] as string[],
    defaultAgent: 'pelago-direct' as string | undefined
  }
}))

vi.mock('@/lib/bot-catalog', () => ({
  createBot: (...args: unknown[]) => mocks.createBot(...args),
  openBotHomeTab: (...args: unknown[]) => mocks.openBotHomeTab(...args),
  useHostBots: () => [],
  useBots: () => []
}))

vi.mock('./use-bot-agent-choices', () => ({
  useNewBotAgentMenu: () => mocks.menuState
}))

vi.mock('@/lib/bot-host-status', () => ({
  useBotHostHas: () => true
}))

beforeEach(() => {
  mocks.createBot.mockReset()
  mocks.createBot.mockResolvedValue({ id: 'bot-1', name: 'Alice', hostId: 'local' })
  mocks.openBotHomeTab.mockReset()
  mocks.openBotHomeTab.mockResolvedValue(true)
  mocks.menuState = {
    model: { state: 'settled', rows: [], detection: { detectedIds: ['pelago-direct'] } },
    choices: ['pelago-direct'],
    defaultAgent: 'pelago-direct'
  }
  vi.stubGlobal('api', {})
  useAppStore.setState({ runtimeEnvironments: [] })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useAppStore.setState({ runtimeEnvironments: [] })
})

function makeShareSource(): NewBotShareSource {
  const review: BotShareReview = {
    reviewId: 'rev-1',
    shareId: 'share-1',
    versionId: 'v-1',
    publisher: 'Example Studio',
    publishedAt: '2026-12-01T00:00:00.000Z',
    bot: {
      schemaVersion: 1,
      name: 'Shared Helper',
      avatar: { mascot: 'B1' },
      purpose: 'Helps triage incoming questions.',
      agentHint: 'pelago-direct',
      skills: [],
      tools: [],
      connectors: [],
      schedules: [],
      eventSuggestions: [],
      memory: []
    },
    files: [],
    flags: [],
    leftOut: [],
    avatarDataUrl: null
  }
  return {
    review,
    toolIds: [],
    onBack: vi.fn(),
    onMoved: vi.fn()
  }
}

describe('NewBotDialog plain first screen and collapsible More settings', () => {
  it('starts collapsed with accessible toggle, plain summary, and no tabbable controls inside', async () => {
    render(
      <TooltipProvider>
        <NewBotDialog open onOpenChange={() => {}} />
      </TooltipProvider>
    )

    expect(await screen.findByLabelText('Name')).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Identity' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Use a template' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Create' })).toBeTruthy()

    const toggle = screen.getByRole('button', { name: /More settings/i })
    expect(toggle.tagName).toBe('BUTTON')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toContain('Uses company default model and permissions')

    const controlsId = toggle.getAttribute('aria-controls')
    expect(controlsId).toBeTruthy()
    const panel = document.getElementById(controlsId!)
    expect(panel).not.toBeNull()
    expect(
      panel?.querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')
        .length
    ).toBe(0)
    expect(screen.queryByText('Tools this employee can use')).toBeNull()

    // Expanding shows plain-worded technical settings and collapses cleanly again.
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Computer')).toBeTruthy()
    expect(screen.getByText('AI program')).toBeTruthy()
    expect(screen.getByText('Tools this employee can use')).toBeTruthy()
    expect(screen.getAllByText('Same as company default').length).toBeGreaterThan(0)
    expect(screen.getByText('Choose one by one')).toBeTruthy()
    expect(screen.getByText('Edit company defaults')).toBeTruthy()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Tools this employee can use')).toBeNull()
  })

  it('creates directly while collapsed with the exact same createBot payload as when expanded', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.25)

    // 1. Create without opening More settings.
    render(
      <TooltipProvider>
        <NewBotDialog open onOpenChange={() => {}} />
      </TooltipProvider>
    )
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Alice' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Identity' }), {
      target: { value: 'Summarizes weekly operations updates' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(mocks.createBot).toHaveBeenCalledTimes(1))
    const collapsedCall = mocks.createBot.mock.calls[0]

    cleanup()
    mocks.createBot.mockClear()

    // 2. Open More settings without changing anything, then create.
    render(
      <TooltipProvider>
        <NewBotDialog open onOpenChange={() => {}} />
      </TooltipProvider>
    )
    fireEvent.click(await screen.findByRole('button', { name: /More settings/i }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Alice' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Identity' }), {
      target: { value: 'Summarizes weekly operations updates' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(mocks.createBot).toHaveBeenCalledTimes(1))
    const expandedCall = mocks.createBot.mock.calls[0]

    expect(collapsedCall).toEqual(expandedCall)
    expect(collapsedCall?.[0]).toBe('local')
    expect(collapsedCall?.[1]).toMatchObject({
      name: 'Alice',
      agent: 'pelago-direct',
      google: true,
      hostMcpServers: true,
      webAccessEnabled: true
    })
  })

  it('auto-expands More settings and shows the error when the selected computer is offline', async () => {
    const offlineHostId = toRuntimeExecutionHostId('offline-box')
    useAppStore.setState({
      runtimeEnvironments: [
        {
          id: 'offline-box',
          name: 'Remote Box',
          createdAt: 1,
          updatedAt: 1,
          lastUsedAt: null,
          runtimeId: null,
          endpoints: [],
          preferredEndpointId: 'offline-box'
        }
      ]
    })

    render(
      <TooltipProvider>
        <NewBotDialog open onOpenChange={() => {}} offerHostId={offlineHostId} />
      </TooltipProvider>
    )

    const toggle = await screen.findByRole('button', { name: /More settings/i })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Can’t reach Remote Box')).toBeTruthy()

    // Clicking the toggle while blocked must keep the blocking error visible.
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Can’t reach Remote Box')).toBeTruthy()
  })

  it('auto-expands More settings when no AI program is installed on the host', async () => {
    mocks.menuState = {
      model: { state: 'settled', rows: [], detection: { detectedIds: [] } },
      choices: [],
      defaultAgent: undefined
    }

    render(
      <TooltipProvider>
        <NewBotDialog open onOpenChange={() => {}} />
      </TooltipProvider>
    )

    const toggle = await screen.findByRole('button', { name: /More settings/i })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('No AI program installed')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Alice' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByText('No AI program is ready on this computer')).toBeTruthy()
    expect(mocks.createBot).not.toHaveBeenCalled()
  })

  it('auto-expands More settings on submit while AI programs are still loading', async () => {
    mocks.menuState = {
      model: { state: 'loading', rows: [], detection: { detectedIds: null } },
      choices: [],
      defaultAgent: undefined
    }

    render(
      <TooltipProvider>
        <NewBotDialog open onOpenChange={() => {}} />
      </TooltipProvider>
    )

    const toggle = await screen.findByRole('button', { name: /More settings/i })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Alice' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('status').textContent).toBe('Checking available programs…')
    expect(mocks.createBot).not.toHaveBeenCalled()
  })

  it('keeps shared-link security info visible without hiding it behind More settings', async () => {
    render(
      <TooltipProvider>
        <NewBotDialog open onOpenChange={() => {}} fromShare={makeShareSource()} />
      </TooltipProvider>
    )

    expect(await screen.findByText("From Example Studio's link")).toBeTruthy()
    expect(screen.queryByRole('button', { name: /More settings/i })).toBeNull()
    expect(screen.getByText('Computer')).toBeTruthy()
    expect(screen.getByText('AI program')).toBeTruthy()
    expect(screen.getByText(/Automatically gets:/)).toBeTruthy()
    expect(screen.getByText(/Company guidelines & memory/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy()
  })

  it('shows department, template parts, and proposal confirmation fields on first glance', async () => {
    // 1. Target department shown on first glance while More settings stays collapsed.
    render(
      <TooltipProvider>
        <NewBotDialog
          open
          onOpenChange={() => {}}
          targetDepartment={{ deptId: 'dept-ops', name: 'Operations', hostId: 'local' }}
        />
      </TooltipProvider>
    )
    expect(await screen.findByText(/Operations/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /More settings/i }).getAttribute('aria-expanded')).toBe(
      'false'
    )
    cleanup()

    // 2. Proposal from another employee keeps Watches/Does/Reports visible outside More settings.
    render(
      <TooltipProvider>
        <NewBotDialog
          open
          onOpenChange={() => {}}
          origin="Proposed by Chief"
          proposal={{
            name: 'Scout',
            purpose: 'Watches incoming bug reports.',
            watches: 'New crash reports',
            does: 'Summarizes root causes',
            reports: 'Daily digest in #eng'
          }}
        />
      </TooltipProvider>
    )
    expect(await screen.findByText('Proposed by Chief')).toBeTruthy()
    expect(screen.getByLabelText('Watches')).toBeTruthy()
    expect(screen.getByLabelText('Does')).toBeTruthy()
    expect(screen.getByLabelText('Reports')).toBeTruthy()
    expect(screen.getByRole('button', { name: /More settings/i }).getAttribute('aria-expanded')).toBe(
      'false'
    )
    cleanup()

    // 3. Template keeps its bundled skills/apps confirmation chips visible outside More settings.
    const tpl = BOT_TEMPLATES.find((item) => item.skills.length > 0 || item.connectors.length > 0)!
    render(
      <TooltipProvider>
        <NewBotDialog open onOpenChange={() => {}} proposal={templateProposal(tpl)} />
      </TooltipProvider>
    )
    expect(await screen.findByRole('button', { name: /More settings/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /More settings/i }).getAttribute('aria-expanded')).toBe(
      'false'
    )
    expect(screen.getByRole('button', { name: /skill|Needs/i })).toBeTruthy()
  })

  it('auto-expands More settings when a proposing employee asks for an unavailable AI program', async () => {
    mocks.menuState = {
      model: {
        state: 'settled',
        rows: [{ kind: 'chat', agent: 'pelago-direct' }],
        detection: { detectedIds: ['pelago-direct'] }
      },
      choices: ['pelago-direct'],
      defaultAgent: 'pelago-direct'
    }

    render(
      <TooltipProvider>
        <NewBotDialog
          open
          onOpenChange={() => {}}
          initialAgent="claude"
          agentAskedBy="Chief"
          origin="Proposed by Chief"
          proposal={{ name: 'Scout', purpose: 'Reviews pull requests.' }}
        />
      </TooltipProvider>
    )

    const toggle = await screen.findByRole('button', { name: /More settings/i })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(/Chief asked for Claude, which this computer can’t run\./)).toBeTruthy()
  })

  it('updates the collapsed summary after customization and resets collapsed state on reopen', async () => {
    function ToggleableDialog(): React.JSX.Element {
      const [open, setOpen] = useState(true)
      return (
        <TooltipProvider>
          <button type="button" onClick={() => setOpen(true)}>
            Reopen dialog
          </button>
          <NewBotDialog open={open} onOpenChange={(next) => setOpen(next)} />
        </TooltipProvider>
      )
    }

    render(<ToggleableDialog />)
    const toggle = await screen.findByRole('button', { name: /More settings/i })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toContain('Uses company default model and permissions')

    fireEvent.click(toggle)
    fireEvent.click(document.querySelector('[data-pelago-tool-preset-inherit-all]') as HTMLElement)
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toContain('Custom settings')

    // Closing and reopening folds More settings back to default summary.
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: 'Reopen dialog' }))
    const reopenedToggle = await screen.findByRole('button', { name: /More settings/i })
    expect(reopenedToggle.getAttribute('aria-expanded')).toBe('false')
    expect(reopenedToggle.textContent).toContain('Uses company default model and permissions')
  })
})
