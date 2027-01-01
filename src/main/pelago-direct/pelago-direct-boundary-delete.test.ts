// Which files a delete names: what an error setting says is no file, and nothing can hide behind one.
import { describe, expect, it } from 'vitest'
import { parseDeleteCommandTarget } from './pelago-direct-boundary-delete'
import { commandReadings } from './pelago-direct-command-words'

const HOME = 'D:/work/nora'
const filesOf = (command: string): string[] | null => {
  const found = parseDeleteCommandTarget(commandReadings(command)[0]!.commands[0]!, HOME, HOME)
  return found?.requiredDestinations?.map(({ fileName }) => fileName ?? '') ?? null
}

describe('the files a delete names', () => {
  it.each([
    ['Remove-Item -LiteralPath "old.txt" -ErrorAction SilentlyContinue', ['old.txt']],
    ['Remove-Item -ErrorAction Ignore -Path old.txt -Force', ['old.txt']],
    ['Remove-Item old.txt -ea Stop', ['old.txt']],
    ['Remove-Item "a.txt", "b.txt" -WarningAction SilentlyContinue -ErrorAction SilentlyContinue', ['a.txt', 'b.txt']],
    ['Remove-Item old.txt -ErrorAction:SilentlyContinue', ['old.txt']]
  ])('leave out what an error setting says: %s', (command, files) => expect(filesOf(command)).toEqual(files))

  it.each([
    // Something else than a setting stands there, or the word stands without its parameter.
    ['Remove-Item old.txt -ErrorAction all.txt', ['old.txt', 'all.txt']],
    ['Remove-Item old.txt -ErrorAction SilentlyContinue all.txt', ['old.txt', 'all.txt']],
    ['Remove-Item -ErrorAction SilentlyContinue, all.txt old.txt', ['silentlycontinue', 'all.txt', 'old.txt']],
    ['Remove-Item old.txt, Stop', ['old.txt', 'stop']],
    ['Remove-Item -ErrorAction -Path all.txt', ['all.txt']],
    ['rm -f continue', ['continue']]
  ])('hide nothing: %s', (command, files) => expect(filesOf(command)?.map((name) => name.toLowerCase())).toEqual(files))

  it.each(['Remove-Item $x -ErrorAction SilentlyContinue', 'Remove-Item -ErrorAction SilentlyContinue'])('name none that is certain: %s', (command) =>
    expect(parseDeleteCommandTarget(commandReadings(command)[0]!.commands[0]!, HOME, HOME)).toMatchObject({ scopeDest: null, ownerSaidSoAllowed: false })
  )
})
