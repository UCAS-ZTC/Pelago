import { describe, expect, it } from 'vitest'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

const ESC = String.fromCharCode(27)

describe('text of a tool result', () => {
  it('drops terminal color codes as a whole', () => {
    const table = `${ESC}[32;1mMode ${ESC}[0m${ESC}[32;1m Name${ESC}[0m\nd---- ${ESC}[44;1mwalk-a${ESC}[0m`
    expect(scrubDirectToolText(table)).toBe('Mode  Name\nd---- walk-a')
  })

  it('finds a secret that a color code splits', () => {
    const secret = ['vault', 'value', '0123456789'].join('-')
    const split = `${secret.slice(0, 8)}${ESC}[1m${secret.slice(8)}`
    expect(scrubDirectToolText(`token: ${split}`, [secret])).not.toContain('0123456789')
  })

  it('keeps ordinary brackets, tabs and line breaks', () => {
    const text = 'a[0m] = [1, 2]\n\tb'
    expect(scrubDirectToolText(text)).toBe(text)
  })
})
