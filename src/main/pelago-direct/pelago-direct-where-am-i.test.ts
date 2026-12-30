import { describe, expect, it } from 'vitest'
import { onlyLooksWhereItIs } from './pelago-direct-where-am-i'

describe('a command that only looks where it is', () => {
  it.each([
    'cd /d "%USERPROFILE%" 2>nul & echo %CD%',
    'cd',
    'pwd',
    'cd .. && pwd',
    'cd "C:\\Users\\me\\My Files" && echo %CD%',
    'Set-Location -LiteralPath "D:\\shop"; Get-Location',
    'cd ~; echo $PWD',
    'cd "$HOME/shop" && echo $(pwd)',
    'cd $env:USERPROFILE; Write-Output $PWD.Path',
    'pushd /tmp > /dev/null 2>&1; pwd; popd'
  ])('runs: %s', (command) => expect(onlyLooksWhereItIs(command)).toBe(true))

  it.each([
    'cd /d "%USERPROFILE%" & dir',
    'cd ~ && ls',
    'cd ~ && cat .ssh/id_rsa',
    'echo %API_KEY%',
    'echo $OPENAI_API_KEY',
    'cd $env:API_KEY',
    'cd "%API_KEY%"',
    'echo $(cat .env)',
    'cd $(cat .env)',
    'cd `cat .env`',
    'cd "$(cat .env)"',
    'cd \\\\evil\\share',
    'cd "\\\\evil\\share"',
    'pushd //evil/share',
    'echo %CD% > notes.txt',
    'pwd > /etc/x',
    'cd a | sh',
    'cd "a" b.exe',
    'cd (Get-Content .env)',
    'echo hello & del a.txt',
    'pwd; npm publish',
    'cd x &',
    ''
  ])('is judged as before: %s', (command) => expect(onlyLooksWhereItIs(command)).toBe(false))
})
