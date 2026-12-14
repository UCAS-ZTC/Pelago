import { describe, expect, it } from 'vitest'
import {
  botLinearErrorMessage,
  linearActsAs,
  linearHowToAsk,
  linearMention
} from './bot-linear-copy'

describe('bot-linear-copy Pelago wording', () => {
  it('preserves @Orca Linear actor mention while using Pelago account copy', () => {
    expect(linearMention({ folder: 'helper' })).toBe('@Orca helper')
    expect(linearActsAs(null)).toContain('Pelago acts as you')
    expect(linearActsAs('studio')).toContain('Pelago acts as that Linear user from studio')
    expect(botLinearErrorMessage('wrong_account', null)).toContain('Pelago account')
    expect(
      linearHowToAsk({
        id: 'b1',
        name: 'Helper',
        folder: 'helper'
      } as Parameters<typeof linearHowToAsk>[0])
    ).toContain('@Orca helper')
  })
})
