import { describe, expect, it } from 'vitest'
import { isOwnFileDeleteCommand } from './pelago-direct-file-delete-command'

const scope = { launchDirectory: 'C:/Users/owner/.orca/bots/writer', actsForOwner: true }

describe('commands sent to delete_file', () => {
  it.each([
    'rm notes.md',
    'rm -f a.md b.md',
    'cd out && del old.txt',
    'cmd /c del old.txt',
    'powershell -Command "Remove-Item old.txt"',
    `python -c "import os; os.remove('draft.md'); print('deleted')"`,
    `python3 -c "import os; os.unlink('a.md'); os.remove('b.md')"`,
    `node -e "const fs = require('fs'); fs.unlinkSync('draft.md')"`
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
    'rm notes.md && git push',
    // WinPS 5.1 drops inner double quotes inside outer single quotes; never allow for deletion.
    `python3 -c 'import os; os.unlink("a.md"); os.remove("b.md")'`,
    `python -c "import os; os.remove('../other/a.md')"`,
    `python -c "import os; os.remove('C:/work/a.md')"`,
    `python -c "import os; os.remove('a.md'); os.system('git push')"`,
    `python -c "import os; os.remove(open('x').read())"`,
    `python -c "import os, shutil; shutil.rmtree('out')"`
  ])('leaves %s to the owner', (command) => {
    expect(isOwnFileDeleteCommand(command, scope)).toBe(false)
  })
})
