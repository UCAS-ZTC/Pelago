// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Bot } from '../../../../shared/bot-types'
import { templateProposal, type BotCreateOfferRecord } from '../../../../shared/bots/bot-proposal'
import { botTemplate } from '../../../../shared/bots/bot-templates'
import { mergeLocaleCatalogWithOverlay } from '../../../../shared/i18n/pelago-locale-overlay-apply'

const zhLeaves = (() => {
  const read = (rel: string) =>
    JSON.parse(readFileSync(join(process.cwd(), rel), 'utf8')) as Record<string, unknown>
  const merged = mergeLocaleCatalogWithOverlay(
    read('src/renderer/src/i18n/locales/zh.json'),
    read('src/shared/i18n/pelago-zh.json')
  )
  const leaves = new Map<string, string>()
  const walk = (node: unknown, prefix: string): void => {
    if (typeof node === 'string') {
      leaves.set(prefix, node)
    } else if (node && typeof node === 'object' && !Array.isArray(node)) {
      for (const [k, v] of Object.entries(node)) {
        walk(v, prefix ? `${prefix}.${k}` : k)
      }
    }
  }
  walk(merged, '')
  return leaves
})()

const translateZh = (key: string, fallback: string): string => zhLeaves.get(key) ?? fallback

const mocks = vi.hoisted(() => ({
  createBot: vi.fn(),
  openBotHomeTab: vi.fn(),
  openBotHomeTabById: vi.fn()
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => translateZh
}))

vi.mock('@/lib/bot-catalog', () => ({
  createBot: (...args: unknown[]) => mocks.createBot(...args),
  openBotHomeTab: (...args: unknown[]) => mocks.openBotHomeTab(...args),
  openBotHomeTabById: (...args: unknown[]) => mocks.openBotHomeTabById(...args),
  useHostBots: () => [],
  useBots: () => []
}))

vi.mock('./use-bot-agent-choices', () => ({
  useNewBotAgentMenu: () => ({
    model: {
      state: 'settled',
      rows: [],
      detection: { detectedIds: ['pelago-direct'] }
    },
    choices: ['pelago-direct'],
    defaultAgent: 'pelago-direct'
  })
}))

vi.mock('@/lib/bot-host-status', () => ({
  useBotHostHas: () => true,
  botHostHas: () => true
}))

import { NewBotDialog } from './NewBotDialog'
import { useBotOfferCard } from './use-bot-offer-card'

const securityTemplate = botTemplate('security-check')!
const expectedSchedulePrompt = translateZh(
  'bots.templates.security-check.schedules.weekly-review.prompt',
  securityTemplate.schedules[0]!.prompt
)
const expectedEventPrompt = translateZh(
  'bots.templates.security-check.events.pr-merged.prompt',
  securityTemplate.events[0]!.prompt
)

beforeEach(() => {
  mocks.createBot.mockReset()
  mocks.createBot.mockResolvedValue({ id: 'bot-1', name: '安全检查', hostId: 'local' })
  mocks.openBotHomeTab.mockReset()
  mocks.openBotHomeTab.mockResolvedValue(true)
  mocks.openBotHomeTabById.mockReset()
  mocks.openBotHomeTabById.mockResolvedValue(true)
  vi.stubGlobal('api', {})
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('template creation entry points send localized schedule and event prompts', () => {
  it('NewBotDialog sends schedulePrompts and eventPrompts in the owner UI language', async () => {
    render(
      <TooltipProvider>
        <NewBotDialog
          open
          onOpenChange={() => {}}
          proposal={templateProposal(securityTemplate, { name: '安全检查' })}
        />
      </TooltipProvider>
    )

    const createButton = await screen.findByRole('button', {
      name: translateZh('bots.new.create', 'Create')
    })
    fireEvent.click(createButton)

    await waitFor(() => expect(mocks.createBot).toHaveBeenCalledTimes(1))
    const payload = mocks.createBot.mock.calls[0]?.[1]
    expect(payload).toMatchObject({
      botLanguage: 'zh',
      templateNameShown: '安全检查',
      fromTemplate: {
        id: 'security-check',
        scheduleNames: {
          'weekly-review': translateZh('bots.templates.security-check.schedules.weekly-review.what', '')
        },
        schedulePrompts: {
          'weekly-review': expectedSchedulePrompt
        },
        eventPrompts: {
          'pr-merged': expectedEventPrompt
        }
      }
    })
  })

  it('useBotOfferCard direct accept sends localized template prompts and botLanguage', async () => {
    const proposer = {
      id: 'chief-1',
      name: '总管',
      agent: 'pelago-direct',
      hostId: 'local'
    } as Bot
    const offer: BotCreateOfferRecord = {
      botId: proposer.id,
      offerId: 'offer-1',
      offeredAt: 1,
      proposal: templateProposal(securityTemplate, { name: '安全检查' })
    }
    const { result } = renderHook(() =>
      useBotOfferCard({
        offer,
        proposer,
        bots: [proposer],
        legacyState: { kind: 'open' },
        editing: false,
        setEditing: () => {},
        creating: [false, () => {}, () => false]
      })
    )

    await result.current.accept()

    expect(mocks.createBot).toHaveBeenCalledTimes(1)
    const payload = mocks.createBot.mock.calls[0]?.[1]
    expect(payload).toMatchObject({
      botLanguage: 'zh',
      templateNameShown: '安全检查',
      fromOffer: { botId: 'chief-1', offerId: 'offer-1' },
      fromTemplate: {
        id: 'security-check',
        scheduleNames: {
          'weekly-review': translateZh('bots.templates.security-check.schedules.weekly-review.what', '')
        },
        schedulePrompts: {
          'weekly-review': expectedSchedulePrompt
        },
        eventPrompts: {
          'pr-merged': expectedEventPrompt
        }
      }
    })
  })
})
