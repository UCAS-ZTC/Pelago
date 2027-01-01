// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { GoogleHostView } from './google/google-connect-client'
import { botConnectorEntries } from '../../../../shared/bots/bot-connector-entries'

const mocks = vi.hoisted(() => ({
  googleHost: {
    status: 'ready',
    google: {
      client: null,
      accounts: []
    }
  } as unknown as GoogleHostView
}))

vi.mock('@/lib/bot-host-status', () => ({ useBotHostHas: () => true }))
vi.mock('@/lib/bot-linear-state', () => ({
  useBotLinear: () => ({ status: 'failed' })
}))
vi.mock('@/lib/bot-github-state', () => ({
  useBotGitHub: () => ({ status: 'failed' })
}))
vi.mock('./webhooks/use-webhooks-connector', () => ({
  useWebhooksConnector: () => null
}))
vi.mock('./google/google-connect-client', () => ({
  useGoogleHost: () => mocks.googleHost
}))

import { BOT_CONNECTORS, useBotConnectorState } from './bot-connectors'

function makeBot(google: Bot['google']): Bot {
  return {
    id: 'bot-default',
    name: 'Nova',
    hostId: 'local',
    google,
    github: null,
    slack: null,
    slackApps: [],
    linear: null,
    linearWorkspaces: [],
    members: []
  } as unknown as Bot
}

function makeFacts(emails: readonly string[]) {
  return {
    slack: () => ({ workspace: null, needsOwner: false, updateNeeded: false }),
    linearNeedsOwner: () => false,
    github: { installations: [], needsOwner: false },
    google: { emails },
    composio: { key: 'none', added: false, unread: false, connections: [] },
    tools: { own: [], problems: {} },
    words: {
      webhooks: 'Webhooks',
      viaComposio: 'via Composio',
      composioApps: 'Composio apps',
      titleSeparator: ' — '
    }
  }
}

function ConnectorCountProbe({ bot }: { bot: Bot }): React.JSX.Element {
  const state = useBotConnectorState(bot)
  const added = state.catalog.filter(state.added).map((c) => c.id)
  const available = BOT_CONNECTORS.filter(state.available).map((c) => c.id)
  return (
    <div>
      <span data-testid="count">{added.length}</span>
      <span data-testid="added">{added.join(',')}</span>
      <span data-testid="available">{available.join(',')}</span>
    </div>
  )
}

beforeEach(() => {
  useAppStore.setState((state) => ({
    settings: state.settings
      ? { ...state.settings, pelagoCloudCompatEnabled: false }
      : ({ pelagoCloudCompatEnabled: false } as unknown as typeof state.settings)
  }))
})

afterEach(() => {
  cleanup()
})

describe('default-on Google connector behavior without false alerts or false counts', () => {
  it('does not raise a needsOwner Google entry when no Google account is signed in on the host', () => {
    const defaultEntries = botConnectorEntries(makeBot(undefined), makeFacts([]))
    expect(defaultEntries.find((entry) => entry.kind === 'google')).toBeUndefined()
    expect(defaultEntries.some((entry) => entry.needsOwner)).toBe(false)

    const explicitEntries = botConnectorEntries(makeBot(true), makeFacts([]))
    expect(explicitEntries.find((entry) => entry.kind === 'google')).toBeUndefined()
    expect(explicitEntries.some((entry) => entry.needsOwner)).toBe(false)
  })

  it('keeps Google automatically active when a Google account is signed in on the host (unless opted out)', () => {
    const defaultEntries = botConnectorEntries(makeBot(undefined), makeFacts(['owner@example.com']))
    const googleRow = defaultEntries.find((entry) => entry.kind === 'google')
    expect(googleRow).toBeDefined()
    expect(googleRow?.needsOwner).toBe(false)

    const optedOutEntries = botConnectorEntries(makeBot(false), makeFacts(['owner@example.com']))
    expect(optedOutEntries.find((entry) => entry.kind === 'google')).toBeUndefined()
  })

  it('reports 0 added connectors (None) when no Google account is signed in, and 1 once signed in', () => {
    mocks.googleHost = {
      status: 'ready',
      google: { client: null, accounts: [] } as unknown as Extract<
        GoogleHostView,
        { status: 'ready' }
      >['google']
    }

    const { rerender } = render(<ConnectorCountProbe bot={makeBot(undefined)} />)
    expect(screen.getByTestId('count').textContent).toBe('0')
    expect(screen.getByTestId('added').textContent).toBe('')
    expect(screen.getByTestId('available').textContent).toBe('google')

    rerender(<ConnectorCountProbe bot={makeBot(true)} />)
    expect(screen.getByTestId('count').textContent).toBe('0')

    mocks.googleHost = {
      status: 'ready',
      google: {
        client: null,
        accounts: [{ email: 'owner@example.com', status: 'connected', services: [] }]
      } as unknown as Extract<GoogleHostView, { status: 'ready' }>['google']
    }
    rerender(<ConnectorCountProbe bot={makeBot(undefined)} />)
    expect(screen.getByTestId('count').textContent).toBe('1')
    expect(screen.getByTestId('added').textContent).toBe('google')

    rerender(<ConnectorCountProbe bot={makeBot(false)} />)
    expect(screen.getByTestId('count').textContent).toBe('0')
  })
})
