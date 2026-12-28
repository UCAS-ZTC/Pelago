// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => ({
  settings: null,
  updateSettings: vi.fn(),
  openModal: vi.fn(),
  repos: [],
  activeModal: 'none'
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
  useDetectedAgents: () => ({ detectedIds: [] })
}))
vi.mock('@/lib/bot-catalog', () => ({ useBots: () => [], createBot: vi.fn() }))
vi.mock('@/components/bots/use-model-fabric-providers', () => ({
  useModelFabricProviders: () => ({ providers: [], routeGroups: [] })
}))
vi.mock('@/lib/bot-hosts', () => {
  const own = { hostId: 'local', target: { kind: 'local' } }
  return { ownBotHost: () => own, useLiveBotHosts: () => [own] }
})

import { PelagoWelcomeDialog } from './PelagoWelcomeDialog'

afterEach(cleanup)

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
})
