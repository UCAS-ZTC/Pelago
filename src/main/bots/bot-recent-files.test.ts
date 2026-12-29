import { mkdir, mkdtemp, realpath, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listBotRecentFiles } from './bot-recent-files'

describe('listBotRecentFiles', () => {
  let home: string
  const bot = { id: 'b4', folder: 'bot-4', folderWorkspaceId: 'fw-4' }
  const runtime = () =>
    ({ listFolderWorkspaces: () => [{ id: 'fw-4', folderPath: home }] })

  async function put(path: string, minute: number): Promise<void> {
    const full = join(home, path)
    await mkdir(dirname(full), { recursive: true })
    await writeFile(full, path)
    const at = new Date(Date.UTC(2026, 11, 28, 8, minute))
    await utimes(full, at, at)
  }

  beforeEach(async () => {
    home = await realpath(await mkdtemp(join(tmpdir(), 'pelago-recent-files-')))
  })
  afterEach(() => rm(home, { recursive: true, force: true }))

  it('lists what the employee made, newest first, without what Pelago keeps there', async () => {
    for (const record of ['AGENTS.md', 'CLAUDE.md', 'SOUL.md', 'MEMORY.md', 'bot.json', 'memory/a.md']) {
      await put(record, 50)
    }
    await put('notes/today.md', 1)
    await put('sales.pptx', 30)
    await put('reports/memory.md', 10)
    await put('.env', 40)

    const { files, truncated, folderExists } = await listBotRecentFiles(runtime() as never, bot, {
      includeFullPath: true
    })

    expect(files.map((file) => file.relativePath)).toEqual([
      'sales.pptx',
      'reports/memory.md',
      'notes/today.md'
    ])
    expect(files[0]!.fullPath).toBe(join(home, 'sales.pptx'))
    expect({ truncated, folderExists }).toEqual({ truncated: false, folderExists: true })
  })

  it('has what the employee put into a shared folder too, by who wrote it', async () => {
    const shared = await realpath(await mkdtemp(join(tmpdir(), 'pelago-shared-files-')))
    await put('own.md', 1)
    const change = async (name: string, over: object = {}, write = true) => {
      const path = join(shared, name)
      if (write) {
        await writeFile(path, name)
      }
      const after = { kind: 'exec_file_after', op: 'create', path, zoneKind: 'shared_deliverable' }
      return { afterJson: JSON.stringify({ ...after, ...over }) }
    }
    const changes = [
      await change('offer.docx'),
      await change('offer.docx', { op: 'edit' }),
      await change('deleted.md', {}, false),
      await change('code.ts', { zoneKind: 'worktree' }),
      { afterJson: 'not json' }
    ]
    const asked: unknown[] = []
    const pelagoOrg = {
      listFileAuditsBy: async (...args: unknown[]) => {
        asked.push(args[0])
        return changes
      },
      listDepartments: async () => []
    }
    const { files } = await listBotRecentFiles({ ...runtime(), pelagoOrg } as never, bot, {
      includeFullPath: true
    })
    expect(asked).toEqual(['b4'])
    expect(files.map(({ name, fullPath }) => [name, fullPath])).toEqual([
      ['offer.docx', join(shared, 'offer.docx')],
      ['own.md', join(home, 'own.md')]
    ])
    await rm(shared, { recursive: true, force: true })
  })

  it('says there is more than it shows, and gives no full path to another computer', async () => {
    await put('a.txt', 1)
    await put('b.txt', 2)
    const { files, truncated } = await listBotRecentFiles(runtime() as never, bot, {
      limit: 1,
      includeFullPath: false
    })
    expect(files.map((file) => file.name)).toEqual(['b.txt'])
    expect(files[0]).not.toHaveProperty('fullPath')
    expect(truncated).toBe(true)
  })

  it('is empty when the folder is gone', async () => {
    const gone = { listFolderWorkspaces: () => [{ id: 'fw-4', folderPath: join(home, 'gone') }] }
    expect(
      await listBotRecentFiles(gone as never, bot, { includeFullPath: true })
    ).toEqual({ files: [], truncated: false, folderExists: false })
  })
})
