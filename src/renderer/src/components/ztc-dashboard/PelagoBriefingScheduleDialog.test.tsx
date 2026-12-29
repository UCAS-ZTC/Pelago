// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as OrgClient from '../pelago-org/pelago-org-client'
import type * as ImClient from '../pelago-im-bridge/pelago-im-bridge-client'
import { normalizeOperatingDigestSchedule } from '../../../../shared/ztc-bots/pelago-operating-digest-schedule'

const calls = vi.hoisted(() => ({
  save: vi.fn(),
  status: vi.fn(),
  im: vi.fn(),
  feishu: vi.fn()
}))
vi.mock('../pelago-org/pelago-org-client', async (importOriginal) => ({
  ...(await importOriginal<typeof OrgClient>()),
  savePelagoGovernanceSettings: calls.save,
  fetchPelagoDesktopBriefingStatus: calls.status
}))
vi.mock('../pelago-im-bridge/pelago-im-bridge-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ImClient>()),
  fetchImBridgeSnapshot: calls.im,
  updateFeishuImChannel: calls.feishu
}))

import { switchAutomaticWork, type BriefingSettings } from '../automations/overview/automatic-work-switch'
import { PelagoBriefingScheduleDialog } from './PelagoBriefingScheduleDialog'

const TARGET = { kind: 'local' } as const
const channel = (briefingDigests: boolean, briefingTime: string, linked = true) => ({
  enabled: true,
  pairedOwner: linked ? { ownerUserId: 'u', dmChatId: 'c', pairedAt: 1 } : null,
  briefingTime,
  pushSubscriptions: { briefingDigests }
})

function open(schedule: Parameters<typeof normalizeOperatingDigestSchedule>[0]): void {
  const initialSchedule = normalizeOperatingDigestSchedule(schedule)
  calls.status.mockResolvedValue({ mode: 'ai', schedule: initialSchedule, state: {} })
  render(
    <PelagoBriefingScheduleDialog
      open
      target={TARGET}
      initialMode="ai"
      initialSchedule={initialSchedule}
      offline={false}
      onClose={vi.fn()}
      onSaved={async () => undefined}
    />
  )
}

beforeEach(() => {
  for (const call of Object.values(calls)) {
    call.mockReset().mockResolvedValue({})
  }
  calls.im.mockResolvedValue({
    feishu: channel(false, '07:15'),
    telegram: channel(true, '09:00', false)
  })
})
afterEach(cleanup)

describe('briefing settings', () => {
  it('sends to a linked chat app at the time set here', async () => {
    open({ dailyEnabled: true, dailyTime: '08:30' })
    fireEvent.click(await screen.findByRole('switch', { name: 'Feishu' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(calls.feishu).toHaveBeenCalledWith(
        { briefingTime: '08:30', pushSubscriptions: { briefingDigests: true } },
        TARGET
      )
    )
    // Telegram has no owner linked: nothing could be sent there.
    expect(screen.queryByRole('switch', { name: 'Telegram' })).toBeNull()
  })

  it('moves an app that has its own time to the time set here', async () => {
    calls.im.mockResolvedValue({ feishu: channel(true, '07:15'), telegram: channel(false, '09:00') })
    open({ dailyEnabled: true, dailyTime: '08:30' })
    await screen.findByRole('switch', { name: 'Feishu' })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.feishu).toHaveBeenCalledTimes(1))
    expect(calls.feishu.mock.calls[0]?.[0]).toMatchObject({ briefingTime: '08:30' })
  })

  it('leaves the chat apps alone when nothing about them changes, or they cannot be read', async () => {
    calls.im.mockRejectedValue(new Error('not allowed here'))
    open({ dailyEnabled: true, dailyTime: '08:30' })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.save).toHaveBeenCalledTimes(1))
    expect(calls.feishu).not.toHaveBeenCalled()
  })

  it('offers to connect an app when none is linked', async () => {
    calls.im.mockResolvedValue({
      feishu: channel(false, '09:00', false),
      telegram: channel(false, '09:00', false)
    })
    open({ dailyEnabled: true })
    expect(await screen.findByRole('button', { name: 'Connect' })).toBeTruthy()
  })
})

describe('the daily briefing’s switch on the Automations page', () => {
  const settings: BriefingSettings = {
    schedule: normalizeOperatingDigestSchedule({ dailyEnabled: true, dailyTime: '08:30' }),
    channels: [{ id: 'feishu', on: true, time: '08:30' }]
  }
  const daily = { id: 'daily', kind: 'briefing' } as const

  it('stops it in the chat apps too, and can bring all of it back', async () => {
    const undo = await switchAutomaticWork(daily, false, settings)
    expect(calls.save.mock.calls[0]?.[0].operatingDigestSchedule.dailyEnabled).toBe(false)
    expect(calls.feishu.mock.calls[0]?.[0].pushSubscriptions).toEqual({ briefingDigests: false })
    await undo?.()
    expect(calls.save.mock.calls[1]?.[0].operatingDigestSchedule.dailyEnabled).toBe(true)
    expect(calls.feishu.mock.calls[1]?.[0].pushSubscriptions).toEqual({ briefingDigests: true })
  })

  it('turning on the weekly one touches nothing else', async () => {
    expect(await switchAutomaticWork({ id: 'weekly', kind: 'briefing' }, true, settings)).toBeNull()
    expect(calls.save.mock.calls[0]?.[0].operatingDigestSchedule).toMatchObject({
      dailyEnabled: true,
      weeklyEnabled: true
    })
    expect(calls.feishu).not.toHaveBeenCalled()
  })
})
