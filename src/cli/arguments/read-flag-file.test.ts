import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HandlerContext } from '../dispatch/dispatch'
import { PELAGO_DEPARTMENT_HANDLERS } from '../bots/pelago-departments'
import { PELAGO_GOVERNANCE_HANDLERS } from '../bots/pelago-governance'
import { PELAGO_MODEL_HANDLERS } from '../bots/pelago-model'
import { ZTC_BOT_CARD_HANDLERS } from '../bots/ztc-cards'
import { ZTC_EVENT_HANDLERS } from '../bots/ztc-events'
import { readUtf8FlagFile, readUtf8FlagFileSync } from './read-flag-file'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('readUtf8FlagFile / readUtf8FlagFileSync and CLI missing-file guards (I-07)', () => {
  it('reads existing UTF-8 files and converts ENOENT and EISDIR into invalid_argument', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-flag-file-'))
    tempDirs.push(dir)
    const file = join(dir, 'sample.txt')
    const missing = join(dir, 'nope.txt')
    writeFileSync(file, 'hello pelago', 'utf8')

    expect(readUtf8FlagFileSync(file, '--text-file')).toBe('hello pelago')
    expect(await readUtf8FlagFile(file, '--prompt-file')).toBe('hello pelago')

    expect(() => readUtf8FlagFileSync(missing, '--text-file')).toThrowError(
      expect.objectContaining({
        code: 'invalid_argument',
        message: `Could not read --text-file "${missing}": file not found`
      })
    )
    await expect(readUtf8FlagFile(missing, '--prompt-file')).rejects.toMatchObject({
      code: 'invalid_argument',
      message: `Could not read --prompt-file "${missing}": file not found`
    })
    await expect(readUtf8FlagFile(dir, '--file')).rejects.toMatchObject({
      code: 'invalid_argument',
      message: `Could not read --file "${dir}": path is a directory`
    })
  })

  it('rejects missing file flags across governance, departments, cards, model, and events with invalid_argument', async () => {
    const missing = join(tmpdir(), `pelago-missing-${Date.now()}.txt`)
    const client = {
      call: vi.fn(async (method: string) => {
        if (method === 'bots.list') {
          return { result: { bots: [{ id: 'bot-1', name: 'Alpha' }] } }
        }
        if (method === 'bots.org.state') {
          return { result: { departments: [{ deptId: 'dept-eng', name: 'Engineering' }] } }
        }
        return { result: {} }
      })
    } as unknown as HandlerContext['client']

    const invoke = (
      handler: (ctx: HandlerContext) => Promise<void>,
      flags: Record<string, string | boolean>
    ) =>
      handler({
        flags: new Map(Object.entries(flags)),
        client,
        cwd: '/',
        json: false
      })

    await expect(
      invoke(PELAGO_GOVERNANCE_HANDLERS['bot shared-soul set']!, { 'text-file': missing })
    ).rejects.toMatchObject({ code: 'invalid_argument', message: expect.stringContaining('--text-file') })

    await expect(
      invoke(PELAGO_GOVERNANCE_HANDLERS['bot configure']!, { bot: 'Alpha', 'soul-file': missing })
    ).rejects.toMatchObject({ code: 'invalid_argument', message: expect.stringContaining('--soul-file') })

    await expect(
      invoke(PELAGO_DEPARTMENT_HANDLERS['bot dept memory-set']!, {
        dept: 'dept-eng',
        'text-file': missing
      })
    ).rejects.toMatchObject({ code: 'invalid_argument', message: expect.stringContaining('--text-file') })

    await expect(
      invoke(ZTC_BOT_CARD_HANDLERS['bot card upsert']!, { 'card-id': 'kpi', file: missing })
    ).rejects.toMatchObject({ code: 'invalid_argument', message: expect.stringContaining('--file') })

    await expect(
      invoke(ZTC_BOT_CARD_HANDLERS['bot card patch']!, {
        'card-id': 'kpi',
        series: 's1',
        x: '2026-01',
        y: '42',
        'detail-file': missing
      })
    ).rejects.toMatchObject({
      code: 'invalid_argument',
      message: expect.stringContaining('--detail-file')
    })

    await expect(
      invoke(PELAGO_MODEL_HANDLERS['bot model run']!, { 'prompt-file': missing })
    ).rejects.toMatchObject({
      code: 'invalid_argument',
      message: expect.stringContaining('--prompt-file')
    })

    await expect(
      invoke(ZTC_EVENT_HANDLERS['event emit']!, { type: 'deploy.done', file: missing })
    ).rejects.toMatchObject({ code: 'invalid_argument', message: expect.stringContaining('--file') })
  })
})
