import { expect, it } from 'vitest'
import { BOT_FAILURE_COPY, botCodedText } from './bot-failure-copy'

const t = (key: string) => `<${key}>`

it('finds the words for a failure saved without its code, also after the product was renamed', () => {
  expect(botCodedText(BOT_FAILURE_COPY.lookAsleep, null, t)).toBe('<bots.failures.lookAsleep>')
  expect(botCodedText('Pelago stopped during the last look.', undefined, t)).toBe(
    '<bots.failures.lookInterrupted>'
  )
})

it('names the product in a failure it does not know', () => {
  expect(botCodedText('Orca could not read the file.', null, t)).toBe('Pelago could not read the file.')
})
