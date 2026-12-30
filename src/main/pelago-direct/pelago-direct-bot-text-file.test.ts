import { mkdir, mkdtemp, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { botCommandRewriteReason } from './pelago-direct-bot-command-rewrite'
import { isGovernedBotCommand, textFileRefusal } from './pelago-direct-bot-text-file'

const scope = { actsForOwner: true, launchDirectory: 'D:/data/.orca/bots/bot-2' }

it('asks nobody about an item whose text comes from an own file, as the chief wrote it', () => {
  const add = (file: string) =>
    `pelago bot item add --title "试跑没跑通：员工查不到新闻" --description-file "${file}" --done-means "能真正查到新闻" --status planned --json`
  expect(isGovernedBotCommand(add('D:\\data\\.orca\\bots\\bot-2\\item-desc.md'), scope)).toBe(true)
  expect(isGovernedBotCommand(add('notes/item-desc.md'), scope)).toBe(true)
  for (const file of ['.env', '../bot-3/MEMORY.md', 'D:\\data\\secret.txt', 'keys/server.pem', '-', '~/x.md']) {
    expect(isGovernedBotCommand(add(file), scope), file).toBe(false)
  }
  expect(isGovernedBotCommand(add('notes/item-desc.md'), { ...scope, actsForOwner: false })).toBe(false)
  expect(isGovernedBotCommand(`${add('notes/a.md')}; rm x`, scope)).toBe(false)
  expect(isGovernedBotCommand('pelago bot item add --title x --secret-file a.md', scope)).toBe(false)
})

it('allows doubled backslashes and sends line breaks, curly quotes, or cmd metachars to rewrite instead of asking the owner', () => {
  expect(
    isGovernedBotCommand(
      'pelago bot item add --title "x" --description "D:\\\\Desktop\\\\a.md" --status planned',
      scope
    )
  ).toBe(true)
  expect(
    botCommandRewriteReason(
      'pelago bot item add --title "x" --description "D:\\\\Desktop\\\\a.md" --status planned',
      scope
    )
  ).toBeNull()
  for (const text of ['one\n\ntwo', '他说“好”', 'A & B']) {
    expect(botCommandRewriteReason(`pelago bot item add --title "x" --description "${text}" --status planned`, scope)).toContain('characters that are not allowed')
  }
})

it('does not run when the file leads elsewhere', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'text-file-')))
  const home = join(root, '.orca', 'bots', 'bot-2')
  await mkdir(home, { recursive: true })
  await writeFile(join(root, 'secret.txt'), 'x')
  await writeFile(join(home, 'own.md'), 'x')
  await symlink(join(root, 'secret.txt'), join(home, 'link.md'))
  const run = (file: string) =>
    textFileRefusal(`pelago bot item add --title x --description-file ${file}`, {
      actsForOwner: true,
      launchDirectory: home
    })
  expect(await run('own.md')).toBeNull()
  expect(await run('link.md')).toContain('Nothing was run')
})
