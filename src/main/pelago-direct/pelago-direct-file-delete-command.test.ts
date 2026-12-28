import { describe, expect, it } from 'vitest'
import { isOwnFileDeleteCommand } from './pelago-direct-file-delete-command'

const scope = { launchDirectory: 'C:/Users/owner/.orca/bots/writer', actsForOwner: true }

describe('commands sent to delete_file', () => {
  it.each([
    'rm notes.md',
    'rm -f a.md b.md',
    'cd out && del old.txt',
    'cmd /c del old.txt',
    'powershell -Command "Remove-Item old.txt"'
  ])('sends %s there', (command) => {
    expect(isOwnFileDeleteCommand(command, scope)).toBe(true)
  })

  it.each([
    'npm rm left-pad',
    'git rm --cached notes.md',
    'docker image rm app',
    'rm -r out',
    'rm *.log',
    'rm ../other/a.md',
    'rm C:/work/a.md',
    'rm notes.md && git push'
  ])('leaves %s to the owner', (command) => {
    expect(isOwnFileDeleteCommand(command, scope)).toBe(false)
  })
})
