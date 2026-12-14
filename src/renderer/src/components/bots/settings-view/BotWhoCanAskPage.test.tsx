// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import { BotWhoCanAskPage } from './BotWhoCanAskPage'

const feature = vi.hoisted(() => ({ on: false }))
const connectorEntries = vi.hoisted(() => ({
  items: [] as { kind: 'slack' | 'linear' | 'github'; key: string; title: string }[]
}))
vi.mock('../paired-server-asks-on', () => ({ pairedServerAsksOn: () => feature.on }))
vi.mock('../bot-connector-entries', () => ({
  useBotConnectorEntries: () => connectorEntries.items
}))
vi.mock('../../settings/bots/BotConnectorsSection', () => ({
  BotNoConnectors: () => <p>No connectors</p>
}))
vi.mock('./BotPairedServersWhoCanAsk', () => ({
  BotPairedServersWhoCanAsk: () => <h3>Paired servers</h3>
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the page reads only the bot's host.
const bot = { id: 'docs', name: 'Docs', hostId: 'local' } as Bot

function setCloudCompat(enabled: boolean): void {
  useAppStore.setState((state) => ({
    settings: state.settings
      ? { ...state.settings, pelagoCloudCompatEnabled: enabled }
      : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial test settings stub.
        ({ pelagoCloudCompatEnabled: enabled } as unknown as typeof state.settings)
  }))
}

beforeEach(() => {
  setCloudCompat(false)
})

afterEach(() => {
  cleanup()
  feature.on = false
  connectorEntries.items = []
  setCloudCompat(false)
})

describe('Who can ask, paired servers & cloud compat gate', () => {
  it('shows standalone note and hides cloud NoConnectors/Slack when pelagoCloudCompatEnabled is false', () => {
    connectorEntries.items = [{ kind: 'slack', key: 'slack:T1', title: 'Slack' }]
    render(<BotWhoCanAskPage bot={bot} />)
    expect(screen.queryByText('Paired servers')).toBeNull()
    expect(screen.queryByText('No connectors')).toBeNull()
    expect(screen.queryByText('Slack')).toBeNull()
    expect(screen.getByText(/Feishu or Telegram/i)).toBeTruthy()
  })

  it('keeps Paired servers visible in standalone mode once this computer takes their asks', () => {
    feature.on = true
    render(<BotWhoCanAskPage bot={bot} />)
    expect(screen.getByText('Paired servers')).toBeTruthy()
    expect(screen.queryByText('No connectors')).toBeNull()
  })

  it('shows cloud NoConnectors along with Paired servers when pelagoCloudCompatEnabled is true', () => {
    setCloudCompat(true)
    feature.on = true
    render(<BotWhoCanAskPage bot={bot} />)
    expect(screen.getByText('Paired servers')).toBeTruthy()
    expect(screen.getByText('No connectors')).toBeTruthy()
  })
})
