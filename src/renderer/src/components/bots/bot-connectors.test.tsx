// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { BOT_CONNECTORS, isCloudOnlyBotConnector, useBotConnectorState } from './bot-connectors'
import { BotShareReceiveFlow } from './sharing/BotShareReceiveFlow'

vi.mock('@/lib/bot-host-status', () => ({ useBotHostHas: () => true }))
vi.mock('@/lib/bot-linear-state', () => ({
  useBotLinear: () => ({ status: 'failed' })
}))
vi.mock('@/lib/bot-github-state', () => ({
  useBotGitHub: () => ({ status: 'failed' })
}))
vi.mock('./webhooks/use-webhooks-connector', () => ({
  useWebhooksConnector: () => 'available'
}))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [],
  openBotHomeTab: vi.fn()
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal bot record for connector state test.
const testBot = {
  id: 'bot-1',
  name: 'Alpha',
  hostId: 'local',
  google: { enabled: true },
  github: { installationId: 1 },
  slack: [{ teamId: 'T1' }],
  linear: [{ workspaceId: 'L1' }]
} as unknown as Bot

function setCloudCompat(enabled: boolean): void {
  useAppStore.setState((state) => ({
    settings: state.settings
      ? { ...state.settings, pelagoCloudCompatEnabled: enabled }
      : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial test settings stub.
        ({ pelagoCloudCompatEnabled: enabled } as unknown as typeof state.settings)
  }))
}

function ConnectorStateProbe(): React.JSX.Element {
  const state = useBotConnectorState(testBot)
  const catalogIds = state.catalog.map((c) => c.id).join(',')
  const availableIds = BOT_CONNECTORS.filter(state.available)
    .map((c) => c.id)
    .join(',')
  const addedIds = BOT_CONNECTORS.filter(state.added)
    .map((c) => c.id)
    .join(',')
  return (
    <div>
      <span data-testid="catalog">{catalogIds}</span>
      <span data-testid="available">{availableIds}</span>
      <span data-testid="added">{addedIds}</span>
    </div>
  )
}

beforeEach(() => {
  setCloudCompat(false)
})

afterEach(() => {
  cleanup()
  setCloudCompat(false)
})

describe('bot-connectors cloud compat gating', () => {
  it('identifies Slack, Linear, GitHub, and Webhooks as cloud-only and keeps Google local', () => {
    expect(isCloudOnlyBotConnector('slack')).toBe(true)
    expect(isCloudOnlyBotConnector('linear')).toBe(true)
    expect(isCloudOnlyBotConnector('github')).toBe(true)
    expect(isCloudOnlyBotConnector('webhooks')).toBe(true)
    expect(isCloudOnlyBotConnector('google')).toBe(false)
    expect(isCloudOnlyBotConnector('composio')).toBe(false)
  })

  it('hides Slack, Linear, GitHub, and Webhooks in standalone Pelago while keeping Google working', () => {
    render(<ConnectorStateProbe />)
    expect(screen.getByTestId('catalog').textContent).toBe('google')
    expect(screen.getByTestId('available').textContent).toBe('google')
    expect(screen.getByTestId('added').textContent).toBe('google')
  })

  it('restores cloud connectors when pelagoCloudCompatEnabled is true', () => {
    setCloudCompat(true)
    render(<ConnectorStateProbe />)
    expect(screen.getByTestId('catalog').textContent).toBe('slack,google,linear,github,webhooks')
    expect(screen.getByTestId('available').textContent).toBe('slack,google,linear,github,webhooks')
  })

  it('renders standalone disabled notice in BotShareReceiveFlow and never shows app.orca.dev', () => {
    render(<BotShareReceiveFlow request={{ shareId: null, key: 1 }} />)
    expect(screen.getByText(/Cloud share links are disabled/i)).toBeTruthy()
    expect(document.body.textContent).not.toContain('app.orca.dev')
  })
})
