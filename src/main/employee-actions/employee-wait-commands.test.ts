import { describe, expect, it } from 'vitest'
import { isWaitOnlyCommand } from './employee-wait-commands'

describe('commands that only let time pass', () => {
  it.each([
    'timeout /t 5 >nul & echo waited',
    'timeout /t 30 /nobreak',
    'sleep 10',
    'sleep 2m && echo done',
    'Start-Sleep -Seconds 20; Write-Host "still waiting"',
    'ping -n 6 127.0.0.1 >nul'
  ])('%s', (command) => expect(isWaitOnlyCommand(command)).toBe(true))

  it.each([
    'echo waiting',
    'sleep 5; del data.csv',
    'sleep 5 && curl https://example.com',
    'sleep 1; echo $(cat key.txt)',
    'sleep 1; echo x > important.txt',
    'timeout 5 node build.js',
    'ping -n 6 example.com',
    ''
  ])('not: %s', (command) => expect(isWaitOnlyCommand(command)).toBe(false))
})
