// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImBridgeSnapshot } from '../../../../shared/im-bridge/im-bridge-schemas'

vi.mock('@/components/status-bar/composition/StatusBarVisibilityMenu', () => ({
  StatusBarVisibilityMenu: () => null
}))

import { PelagoSidebarDockCard } from '@/pelago-shell/PelagoSidebarDockCard'
import { PelagoMobileImBridgeAside, StandaloneMobileIntro } from './PelagoMobileStandaloneCard'

afterEach(() => {
  cleanup()
})

describe('[R1-51] Mobile standalone page single CTA, copyable commands & compact dock label', () => {
  it('shows a single primary Configure IM CTA and live status + copyable 0-token commands in the aside', () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })

    const imSnapshot = {
      statuses: {
        feishu: { state: 'connected' },
        telegram: { state: 'disabled' }
      }
    } as unknown as ImBridgeSnapshot

    const onOpenImChannels = vi.fn()
    render(
      <div>
        <StandaloneMobileIntro
          imSnapshot={imSnapshot}
          onOpenImChannels={onOpenImChannels}
          onOpenAdvancedSettings={vi.fn()}
        />
        <PelagoMobileImBridgeAside imSnapshot={imSnapshot} />
      </div>
    )

    const primaryButtons = screen.getAllByRole('button', {
      name: /Configure Feishu \/ Telegram IM Channels/i
    })
    expect(primaryButtons).toHaveLength(1)
    fireEvent.click(primaryButtons[0]!)
    expect(onOpenImChannels).toHaveBeenCalledTimes(1)

    expect(screen.getByText('Connected')).toBeTruthy()
    expect(screen.getByText('Not configured')).toBeTruthy()

    const briefingBtn = screen.getByRole('button', { name: /\/briefing/i })
    fireEvent.click(briefingBtn)
    expect(writeText).toHaveBeenCalledWith('/briefing')
  })

  it('uses compact "Models" label on PelagoSidebarDockCard with full tooltip title', () => {
    render(
      <PelagoSidebarDockCard
        controller={{
          showFloatingTerminalToggle: false,
          showFloatingWorkspaceAttentionDot: false,
          onToggleFloatingTerminal: vi.fn(),
          isCompact: false,
          menuOpen: false,
          setMenuOpen: vi.fn(),
          menuPoint: { x: 0, y: 0 },
          setStatusBarVisible: vi.fn()
        } as never}
        quietMeta
        onContextMenuCapture={vi.fn()}
      />
    )
    const pill = document.querySelector('[data-pelago-model-fabric-pill]') as HTMLButtonElement
    expect(pill).not.toBeNull()
    expect(pill.textContent?.trim()).toBe('Models')
    expect(pill.title).toContain('Model Routing')
  })
})
