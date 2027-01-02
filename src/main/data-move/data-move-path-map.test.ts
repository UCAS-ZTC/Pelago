import { expect, it } from 'vitest'
import { dataMovePathMap } from './data-move-path-map'
import type { DataMovePlan } from './data-move-plan'

const windows = (direction: 'new' | 'old' = 'new', to = 'C:\\Users\\梅 Li'): DataMovePlan => {
  const [home, data] = direction === 'new' ? ['.pelago', 'Pelago'] : ['.orca', 'Orca']
  const [fromHome, fromData] = direction === 'new' ? ['.orca', 'Orca'] : ['.pelago', 'Pelago']
  const named = 'C:\\Users\\梅 Li'
  const root = (name: 'home' | 'data', from: string, target: string) => ({
    name,
    roles: [name],
    from,
    stage: `${target}.moving`,
    to: target
  })
  return {
    direction,
    roots: [
      root('home', `${named}\\${fromHome}`, `${to}\\${home}`),
      root('data', `${named}\\AppData\\Roaming\\${fromData}`, `${to}\\AppData\\Roaming\\${data}`)
    ],
    named: { home: `${named}\\${fromHome}`, data: `${named}\\AppData\\Roaming\\${fromData}` }
  }
}
const OLD = 'C:\\Users\\梅 Li\\.orca\\bots\\lin'
const NEW = 'C:\\Users\\梅 Li\\.pelago\\bots\\lin'

it('paths of Windows in JSON, in JSON inside JSON and in lines of JSON', () => {
  const { text } = dataMovePathMap(windows())
  const inner = JSON.stringify({ cwd: OLD, command: `cd "${OLD}"\nC:\\Users\\梅 Li\\.orca\\x` })
  const before = `{"n": 12345678901234567890,\n  "a":${JSON.stringify(OLD)}, "b": ${JSON.stringify(inner)}}`
  const after = text(before)
  expect(after).toContain('"n": 12345678901234567890,\n  "a":')
  const parsed = JSON.parse(after) as { a: string; b: string }
  expect(parsed.a).toBe(NEW)
  expect(JSON.parse(parsed.b)).toEqual({
    cwd: NEW,
    command: `cd "${NEW}"\nC:\\Users\\梅 Li\\.pelago\\x`
  })
  expect(text(`${JSON.stringify({ p: OLD })}\n${JSON.stringify({ p: 'x' })}\n`)).toBe(
    `${JSON.stringify({ p: NEW })}\n${JSON.stringify({ p: 'x' })}\n`
  )
})

const posix = (to = '/home/mei'): DataMovePlan => ({
  direction: 'new',
  roots: [
    {
      name: 'home',
      roles: ['home'],
      from: '/copy/.orca',
      stage: `${to}/.pelago.moving`,
      to: `${to}/.pelago`
    },
    {
      name: 'data',
      roles: ['data'],
      from: '/copy/Orca',
      stage: `${to}/Pelago.moving`,
      to: `${to}/Pelago`
    }
  ],
  named: { home: '/home/mei/.orca', data: '/home/mei/AppData/Roaming/Orca' }
})

it('a text that only begins like JSON is a text', () => {
  const { text } = dataMovePathMap(posix())
  expect(text('[note] see /home/mei/.orca/bots and "x"')).toBe(
    '[note] see /home/mei/.pelago/bots and "x"'
  )
})

it('only whole names count, and nothing else of the text changes', () => {
  const { text } = dataMovePathMap(posix())
  for (const same of [
    '/home/mei/.orca-remote/x',
    '/home/meier/.orca/x',
    '/mnt/home/mei/.orca/x',
    'orca is a whale',
    '{"a":1.50,"b":"\\u00e9 orca"}'
  ]) {
    expect(text(same)).toBe(same)
  }
})

it('a rehearsal leads the paths of the original company to the folders of the rehearsal', () => {
  const { text, path } = dataMovePathMap(posix('/try out'))
  expect(path('/home/mei/.orca/bots/lin')).toBe('/try out/.pelago/bots/lin')
  expect(text('{"p":"/home/mei/AppData/Roaming/Orca/x","q":"~/.orca/y"}')).toBe(
    '{"p":"/try out/Pelago/x","q":"~/.pelago/y"}'
  )
})

it('tells which whole strings changed', () => {
  const seen: [string, string][] = []
  const { text } = dataMovePathMap(posix(), (before, after) => seen.push([before, after]))
  text('{"repo::/home/mei/.orca/p":{"x":1}}')
  expect(seen).toEqual([['repo::/home/mei/.orca/p', 'repo::/home/mei/.pelago/p']])
})
