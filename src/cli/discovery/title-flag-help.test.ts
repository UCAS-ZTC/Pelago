import { describe, expect, it } from 'vitest'
import { COMMAND_SPECS } from '../specs'
import { formatHelp } from './help'

const TAKES_TITLE = COMMAND_SPECS.filter((spec) => spec.allowedFlags.includes('title'))

function titleLine(path: string[]): string {
  const line = formatHelp(COMMAND_SPECS, path)
    .split('\n')
    .find((entry) => entry.startsWith('  --title '))
  return line?.trim() ?? ''
}

describe('--title help', () => {
  it.each([
    [['bot', 'card', 'upsert'], 'Title of the card'],
    [['bot', 'artifact', 'extract'], 'Title of the result'],
    [['bot', 'artifact', 'verify'], 'Title of the result'],
    [['terminal', 'create'], 'Custom title for the terminal tab']
  ])('%j says %s', (path, words) => {
    expect(titleLine(path)).toContain(words)
  })

  it.each(TAKES_TITLE.map((spec) => [spec.path.join(' '), spec.path] as const))(
    '%s says what its title names',
    (command, path) => {
      const line = titleLine([...path])
      // The bare shared line would mean this command has no description of its own.
      expect(line).not.toMatch(/^--title <text>\s+Title$/)
      expect(line).not.toBe('')
      expect(line.includes('terminal tab')).toBe(/^terminal (?:create|rename)$/.test(command))
    }
  )
})
