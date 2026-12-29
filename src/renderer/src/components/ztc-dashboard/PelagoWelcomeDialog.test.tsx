// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => ({
  settings: null as Record<string, unknown> | null,
  updateSettings: vi.fn(),
  openModal: vi.fn(),
  repos: [] as Record<string, unknown>[],
  activeModal: 'none'
}))
const hooks = vi.hoisted(() => ({
  detectedIds: [] as string[],
  providers: [] as Record<string, unknown>[],
  routeGroups: [] as Record<string, unknown>[]
}))

vi.mock('@/store/index', () => ({
  useAppStore: Object.assign((selector: (state: typeof store) => unknown) => selector(store), {
    getState: () => store
  })
}))
vi.mock('@/store/plugins/appearance/plugin-themes', () => ({
  usePluginThemes: () => [],
  usePluginTerminalThemes: () => []
}))
vi.mock('@/hooks/theme/use-system-prefers-dark', () => ({ useSystemPrefersDark: () => false }))
vi.mock('@/lib/agent-session/launch/inventory/useDetectedAgents', () => ({
  useDetectedAgents: () => ({
    detectedIds: hooks.detectedIds,
    isLoading: false,
    isRefreshing: false,
    detectionFailed: false,
    refresh: vi.fn()
  })
}))
vi.mock('@/lib/bot-catalog', () => ({ useBots: () => [], createBot: vi.fn() }))
vi.mock('@/components/bots/use-model-fabric-providers', () => ({
  useModelFabricProviders: () => ({
    providers: hooks.providers,
    routeGroups: hooks.routeGroups,
    reload: vi.fn()
  })
}))
vi.mock('@/lib/bot-hosts', () => {
  const own = { hostId: 'local', target: { kind: 'local' } }
  return { ownBotHost: () => own, useLiveBotHosts: () => [own] }
})

import { PelagoWelcomeDialog } from './PelagoWelcomeDialog'

afterEach(() => {
  cleanup()
  store.settings = null
  store.repos = []
  hooks.detectedIds = []
  hooks.providers = []
  hooks.routeGroups = []
})

function clickBeside(): void {
  fireEvent.pointerDown(document.body, { button: 0, pointerType: 'mouse' })
  fireEvent.pointerUp(document.body, { button: 0, pointerType: 'mouse' })
  fireEvent.click(document.body)
}

describe('the setup guide', () => {
  it('stays open after a click beside it, and closes only when asked to', async () => {
    const onOpenChange = vi.fn()
    render(<PelagoWelcomeDialog open step={1} onStepChange={vi.fn()} onOpenChange={onOpenChange} />)
    // Radix starts listening for outside clicks one tick after opening.
    await new Promise((resolve) => setTimeout(resolve, 0))
    clickBeside()
    expect(onOpenChange).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('marks step 2 as not done without a usable model, explains it on step 4 with a connect button, and still lets you start', () => {
    render(<PelagoWelcomeDialog open step={4} onStepChange={vi.fn()} onOpenChange={vi.fn()} />)

    const step2Pill = document.querySelector('[data-pelago-welcome-step="2"]') as HTMLButtonElement
    expect(step2Pill.getAttribute('data-pelago-welcome-step-state')).toBe('not-done')
    expect(step2Pill.textContent).toContain('Not done')
    expect(step2Pill.textContent).not.toContain('Step 2 completed')

    expect(
      screen.getByText('One step left: connect a model, or employees cannot work yet.')
    ).toBeTruthy()
    expect(screen.queryByText(/Everything is ready/)).toBeNull()

    const startBtn = screen.getByRole('button', { name: 'Start using Pelago' }) as HTMLButtonElement
    expect(startBtn.disabled).toBe(false)

    // Clicking "Connect a model" on step 4 opens the same add-model dialog used in step 2.
    fireEvent.click(screen.getByRole('button', { name: 'Connect a model' }))
    expect(screen.getByRole('button', { name: 'Connect' })).toBeTruthy()
  })

  it('marks step 2 done and says everything is ready when a Model Routing Center provider is usable', () => {
    hooks.providers = [
      {
        id: 'openai',
        label: 'OpenAI',
        enabled: true,
        authHeaderMode: 'bearer',
        keys: [{ keyId: 'k1', enabled: true }],
        models: [{ id: 'gpt-5', enabled: true }]
      }
    ]
    render(<PelagoWelcomeDialog open step={4} onStepChange={vi.fn()} onOpenChange={vi.fn()} />)

    const step2Pill = document.querySelector('[data-pelago-welcome-step="2"]') as HTMLButtonElement
    expect(step2Pill.getAttribute('data-pelago-welcome-step-state')).toBe('done')
    expect(step2Pill.textContent).not.toContain('Not done')
    expect(screen.getByText(/Everything is ready/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Connect a model' })).toBeNull()
  })

  it('counts an enabled external CLI (such as Claude) as a usable model via existing visibility rules', () => {
    hooks.detectedIds = ['claude']
    store.settings = { pelagoEnabledExternalAgents: [] }
    const first = render(
      <PelagoWelcomeDialog open step={4} onStepChange={vi.fn()} onOpenChange={vi.fn()} />
    )
    expect(
      document
        .querySelector('[data-pelago-welcome-step="2"]')
        ?.getAttribute('data-pelago-welcome-step-state')
    ).toBe('not-done')
    first.unmount()

    store.settings = { pelagoEnabledExternalAgents: ['claude'] }
    render(<PelagoWelcomeDialog open step={4} onStepChange={vi.fn()} onOpenChange={vi.fn()} />)
    expect(
      document
        .querySelector('[data-pelago-welcome-step="2"]')
        ?.getAttribute('data-pelago-welcome-step-state')
    ).toBe('done')
    expect(screen.getByText(/Everything is ready/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Connect a model' })).toBeNull()
  })

  it('excludes the auto-seeded home folder (~), hidden repos, and retained rows from the step 4 project count', () => {
    store.repos = [
      { id: 'home', path: '/Users/demo', displayName: '~', kind: 'folder', executionHostId: 'local' },
      { id: 'hidden', path: '/Users/demo/old', displayName: 'old', hiddenAt: 100, executionHostId: 'local' },
      { id: 'moved', path: '/Users/demo/wsl', displayName: 'wsl', orcadRetained: { version: 1 }, executionHostId: 'local' }
    ]
    const first = render(
      <PelagoWelcomeDialog open step={4} onStepChange={vi.fn()} onOpenChange={vi.fn()} />
    )
    expect(screen.queryByText(/added/)).toBeNull()
    first.unmount()

    store.repos = [
      ...store.repos,
      { id: 'proj-1', path: '/Users/demo/app', displayName: 'app', kind: 'git', executionHostId: 'local' }
    ]
    render(<PelagoWelcomeDialog open step={4} onStepChange={vi.fn()} onOpenChange={vi.fn()} />)
    expect(screen.getByText('1 added')).toBeTruthy()
  })
})
