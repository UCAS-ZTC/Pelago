import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HandlerContext } from '../dispatch/dispatch'
import { ZTC_BOT_SHARED_MEMORY_HANDLERS } from './ztc-shared-memory'

function makeFlags(values: Record<string, string | boolean>): Map<string, string | boolean> {
  return new Map(Object.entries(values))
}

describe('ZTC_BOT_SHARED_MEMORY_HANDLERS (I-05, I-07, I-08)', () => {
  let logSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    logSpy.mockRestore()
  })

  it('formats shared topics directory with path.join (no mixed path separators)', async () => {
    const folder = join('C:', 'Users', 'demo', '.orca', 'bots', '_shared')
    const client = {
      call: vi.fn().mockResolvedValue({
        result: {
          folder,
          memory: '- Shared fact',
          topics: ['release.md']
        }
      })
    } as unknown as HandlerContext['client']

    await ZTC_BOT_SHARED_MEMORY_HANDLERS['bot shared-memory list']!({
      flags: makeFlags({}),
      client,
      json: false
    } as never)

    const output = String(logSpy.mock.calls[0]?.[0] ?? '')
    expect(output).toContain(`Shared topics (${join(folder, 'memory')}):`)
    if (process.platform === 'win32') {
      expect(output).not.toContain('\\memory/')
      expect(output).not.toContain('_shared/memory')
    }
  })

  it('throws RuntimeClientError("not_found") when topic-read returns content: null, but allows empty topic files', async () => {
    const missingClient = {
      call: vi.fn().mockResolvedValue({ result: { name: 'missing.md', content: null } })
    } as unknown as HandlerContext['client']

    await expect(
      ZTC_BOT_SHARED_MEMORY_HANDLERS['bot shared-memory topic-read']!({
        flags: makeFlags({ name: 'missing.md' }),
        client: missingClient,
        json: false
      } as never)
    ).rejects.toMatchObject({
      code: 'not_found',
      message: 'Shared memory topic not found: missing.md'
    })

    const emptyClient = {
      call: vi.fn().mockResolvedValue({ result: { name: 'empty.md', content: '' } })
    } as unknown as HandlerContext['client']

    await ZTC_BOT_SHARED_MEMORY_HANDLERS['bot shared-memory topic-read']!({
      flags: makeFlags({ name: 'empty.md' }),
      client: emptyClient,
      json: false
    } as never)
    expect(logSpy).toHaveBeenCalledWith('')
  })

  it('throws RuntimeClientError("invalid_argument") for missing --text-file on add', async () => {
    const client = { call: vi.fn() } as unknown as HandlerContext['client']
    await expect(
      ZTC_BOT_SHARED_MEMORY_HANDLERS['bot shared-memory add']!({
        flags: makeFlags({ 'text-file': join('__no_such_dir__', 'missing.md') }),
        client,
        json: false
      } as never)
    ).rejects.toMatchObject({
      code: 'invalid_argument',
      message: expect.stringContaining('--text-file')
    })
  })
})
