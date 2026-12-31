// What a list or a card shows of a tool: never the key somebody put into its command or address.
import { describe, expect, it } from 'vitest'
import type { BotToolServer } from '../../shared/bot-tools'
import { redactedBotToolDetail } from './bot-tool-redaction'
import { placeOfServer } from './pelago-company-tools/pelago-company-tool-list'

const command = (...args: string[]): BotToolServer => ({ name: 'acme', command: 'npx', args })

describe('a tool as it is listed', () => {
  it.each([
    ['--api-key', 'made-up'],
    ['--token=made-up'],
    ['--header', 'Authorization: ApiKey made-up'],
    ['--header=X-Custom: made-up'],
    ['-HX-Custom: made-up'],
    ['https://acme.test/mcp?token=made-up'],
    ['postgres://user:made-up@db.test/app']
  ])('hides the key in %s %s', (...args) => {
    expect(redactedBotToolDetail(command('acme-mcp', ...args))).not.toContain('made-up')
  })

  it('hides the key in an address', () => {
    const detail = redactedBotToolDetail({
      name: 'acme',
      url: 'https://server.acme.test/mcp?api_key=made-up&profile=prod',
      transport: 'http'
    })
    expect(detail).not.toContain('made-up')
    expect(detail).toContain('server.acme.test')
  })

  it('leaves what is no key', () => {
    const args = ['-y', '@acme/mcp@1.2.0', '--dir', '/srv/data', '--port', '80']
    expect(redactedBotToolDetail(command(...args))).toBe(`npx ${args.join(' ')}`)
  })

  it('hides a header of a company tool as well', () => {
    expect(placeOfServer(command('--header', 'Authorization: ApiKey made-up'))).not.toContain(
      'made-up'
    )
  })
})
