import { createElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { describe, expect, it, vi } from 'vitest'
import type { BotGroupMessage } from '../../../src/shared/bots/bot-group'
import { BOT_TEMPLATE_CATEGORIES } from '../../../src/shared/bots/bot-templates'
import { MobileBotGroupPeerRequestLine } from './MobileBotGroupPeerRequestLine'
import { useBotTemplateCategoryLabel } from './mobile-bot-template-labels'

vi.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios },
  StyleSheet: { create: (x: unknown) => x, hairlineWidth: 1 },
  useColorScheme: () => 'light',
  Appearance: { getColorScheme: () => 'light', addChangeListener: () => ({ remove() {} }) }
}))
vi.mock(
  'lucide-react-native',
  () => new Proxy({}, { get: (_, name) => String(name), has: () => true })
)
vi.mock('../i18n/use-mobile-translation', () => ({
  useMobileTranslation: () => (_key: string, fallback: string, values?: object) =>
    Object.entries(values ?? {}).reduce(
      (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)),
      fallback
    )
}))
vi.mock('../session/native-chat/transcript/messages/MobileNativeChatEventRow', () => ({
  MobileNativeChatEventRow: 'EventRow',
  MobileNativeChatEventName: 'EventName'
}))

/** The accessible label of the drawn line. */
function labelOf(fields: Partial<BotGroupMessage>): string {
  const message = {
    author: { kind: 'bot', name: 'Writer' },
    turns: [{ botName: 'Writer' }],
    ...fields
  } as unknown as BotGroupMessage
  let renderer!: ReactTestRenderer
  act(() => {
    renderer = create(createElement(MobileBotGroupPeerRequestLine, { message }))
  })
  return renderer.root.findByType('EventRow' as never).props.label
}

describe('MobileBotGroupPeerRequestLine', () => {
  it('draws a clarification wake, naming everyone who asked', () => {
    expect(
      labelOf({
        clarificationWake: true,
        clarificationPendingNames: ['Ada', 'Lin'],
        clarificationRound: 2
      } as Partial<BotGroupMessage>)
    ).toBe('Clarification round 2: Ada, Lin asked Writer to clarify before finalizing')
  })

  it('draws a clarification wake that names nobody', () => {
    expect(labelOf({ clarificationWake: true } as Partial<BotGroupMessage>)).toBe(
      'Clarification round 1: Writer is reviewing open questions'
    )
  })

  it.each([
    ['clarification_limit', 'Clarification limit reached (2 rounds): Writer'],
    ['clarification_scope', 'Clarification checkpoint: Writer mentioned Ada'],
    ['loop_blocked', 'Loop guard active: Writer mentioned Ada']
  ])('gives the %s notice its own words', (reason, words) => {
    expect(
      labelOf({
        handoffNotice: { reason, speakerName: 'Writer', targetNames: ['Ada'] }
      } as unknown as Partial<BotGroupMessage>)
    ).toContain(words)
  })
})

it('names every template category', () => {
  const label = useBotTemplateCategoryLabel()
  expect(BOT_TEMPLATE_CATEGORIES.filter((category) => !label(category))).toEqual([])
})
