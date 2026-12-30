// Filtering the output of a command is no search through the folder: `pelago bot list | grep x` asked the owner.
import { describe, expect, it } from 'vitest'
import { commandReadings } from './pelago-direct-command-words'
import { isUnsafeShellSearch } from './pelago-direct-shell-search'

const unsafe = (command: string) =>
  commandReadings(command).some(({ commands }) => commands.some(isUnsafeShellSearch))

describe('a search', () => {
  it.each([
    `pelago bot list | grep '^"bot:' | sed 's/^"bot:\\([^"]*\\)".*/\\1/'`,
    'git status --short | grep -v node_modules',
    'cat a.txt | grep -i -A3 shop',
    'cat a.txt | grep -A 3 -B 2 shop',
    'npm ls | grep -E "react|vue"',
    'cat a.txt | grep -c shop',
    'cat a.txt | grep -ie shop -e store',
    'cat a.txt | rg --ignore-case --max-count 3 shop',
    'cat a.txt | grep --color=never shop',
    'cat a.txt | grep shop -',
    'grep shop notes.md'
  ])('may run: %s', (command) => expect(unsafe(command)).toBe(false))

  it.each([
    'grep shop',
    'grep -r shop .',
    'cat a.txt | grep -r shop',
    'cat a.txt | grep -R shop .',
    'cat a.txt | grep -inr shop',
    'cat a.txt | grep --recursive shop',
    'cat a.txt | grep -d recurse shop',
    'cat a.txt | grep -f patterns shop',
    'cat a.txt | grep shop .',
    'cat a.txt | grep shop -- *',
    'cat a.txt | rg --pre cat shop',
    'cat a.txt | rg --hidden shop',
    'cat a.txt | rg -uu shop',
    'cat a.txt && grep shop',
    'cat a.txt; rg shop',
    'cat a.txt || rg shop',
    'cat settings.json | grep password',
    'cat settings.json | grep -e shop -e api_key',
    'rg shop | grep x'
  ])('asks or is refused: %s', (command) => expect(unsafe(command)).toBe(true))
})
